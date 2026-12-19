import type { Action, Command, Event as Message, Stats, MapView } from '../browser/messages.ts';
import { hero } from './sprites.ts';
import { Scene } from './scene.ts';
import { sfx, soundOn, tone, toggle } from './sound.ts';
import * as art from './art.ts';
import { Lobby, type Step } from './lobby.ts';

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const dialog = document.querySelector('dialog')!,
  content = el('content'),
  message = el<HTMLInputElement>('message');
const game = el('game'),
  home = el('home'),
  scene = new Scene(el('world'));
const lobby = new Lobby(el<HTMLCanvasElement>('lobby'), el('stage'));
/** Set once the client's login field has loaded; the login screens then use it. */
let classic = false;
let chosenChannel = false,
  selected = 0;
const play = el<HTMLButtonElement>('play'),
  signin = el<HTMLButtonElement>('signin');
let hello: Extract<Message, { type: 'hello' }> | undefined;
let roster: Extract<Message, { type: 'roster' }> | undefined;
let field: MapView | undefined,
  stats: Stats | undefined,
  channel = 0,
  guest = false,
  pendingCreate = false;
let modal = '',
  toastTimer = 0;
const keys = new Set<string>();
let dead = false;
let direction = 0,
  vertical = 0;
function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = '') {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = cls;
  return element;
}
function button(label: string, click: () => void, cls = '') {
  const b = node('button', label, cls);
  b.type = 'button';
  b.onclick = click;
  return b;
}
function say(text: string) {
  if (dialog.open) {
    content.querySelector('.error')?.remove();
    content.prepend(node('p', text, 'error'));
    return;
  }
  el('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el('toast').textContent = ''), 3300);
}
function log(text: string) {
  const box = el('log');
  box.append(node('div', text));
  while (box.childElementCount > 5) box.firstChild?.remove();
}
function send(msg: Command) {
  if (socket.readyState !== WebSocket.OPEN) return say('Disconnected. Reload to connect.');
  socket.send(JSON.stringify(msg));
}
function action(key: Action) {
  send({ type: 'action', key });
  if (key === 'jump') tone(530, 0.13);
  if (key === 'attack') tone(160, 0.08);
}
function reset() {
  keys.clear();
  if (direction) {
    direction = 0;
    send({ type: 'walk', dir: 0 });
  }
  if (vertical) {
    vertical = 0;
    send({ type: 'climb', dir: 0 });
  }
}
function close() {
  if (modal === 'dialogue' || modal === 'shop') action('cancel');
  dialog.close();
  modal = '';
}
// Inventory, stats and skills float over the field like the client's windows:
// the game keeps its keys while they are open. Other panels are modal.
const floating = new Set(['bag', 'stats', 'skills']);
const isFloating = () => dialog.open && floating.has(modal);
const focusables = () => [
  ...dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input, [tabindex="0"]'),
];
function panel(title: string, kind = 'menu', canClose = true) {
  const float = floating.has(kind);
  if (!float) reset();
  // A refresh of the same window keeps keyboard focus on the same control.
  const keep =
    dialog.open && modal === kind ? focusables().indexOf(document.activeElement as HTMLElement) : -1;
  if (dialog.open && dialog.matches(':modal') === float) dialog.close();
  modal = kind;
  const own = float || kind === 'dialogue';
  dialog.className =
    (classic ? 'win win-' + kind + (own ? '' : ' plain') : '') + (float ? ' floating' : '');
  el('close').hidden = !canClose;
  dialog.querySelector('h1')!.textContent = title;
  content.replaceChildren();
  if (!dialog.open) {
    if (float) dialog.show();
    else dialog.showModal();
    dialog.scrollTop = 0;
  }
  queueMicrotask(() => {
    if (keep >= 0) focusables()[keep]?.focus({ preventScroll: true });
    // Opening a floating window leaves the keys with the game.
    else if (float && dialog.contains(document.activeElement))
      (document.activeElement as HTMLElement).blur();
    // Modal panels start on their first action rather than the close button.
    else if (
      !float &&
      (document.activeElement === el('close') || !dialog.contains(document.activeElement))
    )
      content.querySelector<HTMLElement>('button:not(:disabled), input')?.focus({ preventScroll: true });
  });
}
/** Open a floating window, or close it when it is already showing. */
function toggleWindow(kind: string, open: () => void) {
  if (dialog.open && modal === kind) close();
  else open();
}
// Draw the client's composed character when available, retrying while its
// parts load. Fall back to the pixel hero otherwise.
function drawAvatar(canvas: HTMLCanvasElement, style: number, look?: string, attempt = 0) {
  const c = canvas.getContext('2d')!;
  const l = look ? art.look(look) : undefined;
  if (l) {
    c.save();
    c.clearRect(0, 0, canvas.width, canvas.height);
    c.imageSmoothingEnabled = false;
    c.translate(42, 78);
    c.scale(1.25, 1.25);
    const done = art.drawLook(c, l, l.stand, 0, 0, 0, true);
    c.restore();
    if (done) return;
  }
  if (look && art.available && attempt < 40) {
    if (!attempt) drawAvatar(canvas, style);
    setTimeout(() => canvas.isConnected && drawAvatar(canvas, style, look, attempt + 1), 100);
    return;
  }
  c.clearRect(0, 0, canvas.width, canvas.height);
  c.save();
  c.translate(39, 75);
  c.scale(2.6, 2.6);
  hero(c, style, false, 0, 0);
  c.restore();
}
function input(label: string, min: number, max: number) {
  const i = node('input');
  i.placeholder = label;
  i.setAttribute('aria-label', label);
  i.minLength = min;
  i.maxLength = max;
  i.required = true;
  i.autocapitalize = 'none';
  i.spellcheck = false;
  return i;
}
function account(register = false) {
  panel(register ? 'Create account' : 'Sign in', 'account');
  const form = node('form'),
    name = input('Account name', 3, 16),
    pass = input('Password', 1, 64);
  name.pattern = '[A-Za-z0-9_]{3,16}';
  name.title = '3–16 letters, numbers or underscores';
  name.autocomplete = 'username';
  pass.type = 'password';
  pass.autocomplete = register ? 'new-password' : 'current-password';
  const submit = node('button', register ? 'Create account' : 'Sign in', 'gold');
  form.append(name, pass, submit);
  form.onsubmit = (e) => {
    e.preventDefault();
    guest = false;
    send({ type: 'login', name: name.value, password: pass.value, register });
  };
  content.append(form);
  if (hello?.register)
    content.append(
      button(register ? 'Use an existing account' : 'Create account', () => account(!register), 'link'),
    );
  name.focus();
}
function quickPlay() {
  try {
    const key = 'razzle.guest.v1';
    let code = localStorage.getItem(key);
    if (!code) {
      if (!hello?.register) return account();
      code = crypto.randomUUID().replaceAll('-', '');
      localStorage.setItem(key, code);
    }
    guest = true;
    send({ type: 'login', name: 'g_' + code.slice(0, 14), password: code.slice(14), register: true });
  } catch {
    account();
  }
}
function choose() {
  if (!roster || !hello) return;
  panel('Choose a character', 'roster', false);
  const channels = node('select');
  channels.setAttribute('aria-label', 'Channel');
  for (let i = 0; i < hello.channels; i++)
    channels.add(new Option(hello.world + ' · Channel ' + (i + 1), String(i)));
  channels.value = String(channel);
  channels.onchange = () => {
    channel = Number(channels.value);
  };
  content.append(channels);
  for (const c of roster.characters) {
    const b = button(
      c.name + '  ·  Lv. ' + c.level,
      () => send({ type: 'enter', channel, id: c.id }),
      'gold',
    );
    const view = node('canvas');
    view.width = 84;
    view.height = 84;
    view.style.width = '50px';
    drawAvatar(view, c.style, c.look);
    b.prepend(view);
    content.append(b);
  }
  if (roster.create) content.append(button('New character', create));
  content.append(button('Sign out', () => location.reload(), 'link'));
  if (guest) content.append(node('p', 'Guest access is saved in this browser.'));
}
function create() {
  panel('New character', 'create', false);
  const form = node('form'),
    name = input('Character name', 4, 12);
  name.pattern = '[A-Za-z0-9]{4,12}';
  name.autocomplete = 'off';
  name.title = '4–12 letters or numbers';
  const styles = node('div', '', 'choices');
  let style = 0;
  for (let i = 0; i < 3; i++) {
    const canvas = node('canvas');
    canvas.width = 84;
    canvas.height = 84;
    drawAvatar(canvas, i, roster?.styles[i]);
    const pick = button('', () => {
      style = i;
      Array.from(styles.children).forEach((b, j) => b.setAttribute('aria-pressed', String(j === i)));
    });
    pick.setAttribute('aria-label', 'Look ' + (i + 1));
    pick.setAttribute('aria-pressed', String(!i));
    pick.append(canvas);
    styles.append(pick);
  }
  form.append(styles, name, node('p', '4–12 letters or numbers'), node('button', 'Enter world', 'gold'));
  form.onsubmit = (e) => {
    e.preventDefault();
    pendingCreate = true;
    send({ type: 'create', name: name.value, style });
  };
  content.append(form, button('Back', choose, 'link'));
  if (guest) content.append(node('p', 'Guest access is saved in this browser.'));
}
function bag() {
  if (!stats) return;
  panel('Inventory', 'bag');
  if (classic) return itemWindow(stats);
  content.append(node('p', stats.meso.toLocaleString() + ' mesos'));
  stats.items.forEach((item, index) => {
    const row = node('div', '', 'row');
    const icon = art.available ? art.icon(item.id)?.[0] : undefined;
    if (icon) {
      const img = node('img');
      img.src = '/wz/png/' + icon.src.split('/').map(encodeURIComponent).join('/');
      img.alt = '';
      img.width = icon.w;
      img.height = icon.h;
      row.append(img);
    }
    row.append(node('span', item.name + (item.quantity > 1 ? ' × ' + item.quantity : '')));
    if (item.usable)
      row.append(
        button(item.slot < 0 ? 'Remove' : item.id < 2000000 ? 'Equip' : 'Use', () =>
          send({ type: 'item', index }),
        ),
      );
    content.append(row);
  });
}
let equippedSkill = 0;
function skills() {
  if (!stats) return;
  panel('Skills · ' + stats.sp + ' SP', 'skills');
  if (classic) return skillWindow(stats);
  if (!stats.skills.length)
    content.append(
      node('p', 'Visit a job instructor after reaching level 8 for Magician or 10 for other paths.'),
    );
  for (const skill of stats.skills) {
    const { id, name, level, active, max } = skill;
    const row = node('div', '', 'row');
    row.append(node('span', name + ' ' + level + '/' + max));
    if (level && active)
      row.append(
        button(
          id === equippedSkill ? 'On V' : 'Bind V',
          () => {
            equippedSkill = id;
            skills();
          },
          id === equippedSkill ? 'gold' : '',
        ),
      );
    const plus = button('+', () => send({ type: 'learn', id }));
    plus.disabled = !stats.sp || level >= max;
    row.append(plus);
    content.append(row);
  }
  if (equippedSkill)
    content.append(
      button(
        'Use bound skill',
        () => {
          close();
          cast();
        },
        'gold',
      ),
    );
  content.append(button('Back', attributes, 'link'));
}
function cast() {
  if (equippedSkill) send({ type: 'cast', id: equippedSkill });
  else skills();
}
function attributes() {
  if (!stats) return;
  panel('Character', 'stats');
  if (classic) return statWindow(stats);
  content.append(
    node('p', stats.name + '  ·  Level ' + stats.level + '  ·  ' + stats.kills + ' kills'),
    node('p', stats.ap + ' ability points  ·  ' + stats.sp + ' skill points'),
    button('Skills', skills),
  );
  for (const key of ['str', 'dex', 'int', 'luk', 'maxHp', 'maxMp'] as const) {
    const row = node('div', '', 'row');
    row.append(node('span', key.toUpperCase() + '   ' + stats[key]));
    const increase = button('+ 1 AP', () => send({ type: 'stat', key }));
    increase.disabled = !stats.ap;
    row.append(increase);
    content.append(row);
  }
}
function menu() {
  panel('Adventure menu');
  content.append(
    button('Resume', close, 'gold'),
    button('Controls', help),
    button('Return to town', () => {
      close();
      action('town');
    }),
    button('Switch character', () => send({ type: 'roster' })),
    button('Sign out', () => location.reload(), 'link'),
  );
}
function help() {
  panel('How to play');
  for (const [key, text] of [
    ['← → / A D', 'Move'],
    ['Space / ↓ Space', 'Jump / drop down'],
    ['E', 'Talk to nearest NPC'],
    ['↑ / W', 'Use portal'],
    ['X / Ctrl', 'Attack'],
    ['Z', 'Collect loot'],
    ['H', 'Red Potion'],
    ['I / C', 'Inventory / stats'],
    ['K / V', 'Skills / use bound skill'],
    ['Enter', 'Chat'],
    ['Esc', 'Menu / close'],
  ] as const) {
    const row = node('div', '', 'row');
    row.append(node('kbd', key), node('span', text));
    content.append(row);
  }
  content.append(
    node('p', 'Start with KIN on the right. Choose Travel, then Training grounds to hunt snails.'),
    button('Got it', close, 'gold'),
  );
}
function dialogue(d: Extract<Message, { type: 'dialogue' }>) {
  panel(d.name, 'dialogue');
  if (classic) return npcWindow(d);
  content.append(node('p', d.text));
  function reply(answer: number) {
    modal = '';
    close();
    send({ type: 'reply', answer });
  }
  if (d.range) {
    const n = node('input');
    n.type = 'number';
    n.min = String(d.range[0]);
    n.max = String(d.range[1]);
    n.value = n.min;
    content.append(
      n,
      button('Confirm', () => {
        if (n.value && n.reportValidity()) reply(Number(n.value));
      }),
    );
  } else
    d.options.forEach((option, i) =>
      content.append(
        button(
          option,
          () => reply(i),
          i === d.options.length - 1 && d.options.length <= 2 ? 'gold' : '',
        ),
      ),
    );
}
function meter(id: string, value: number, max: number) {
  const m = el<HTMLMeterElement>(id);
  m.max = Math.max(1, max);
  m.value = value;
  m.nextElementSibling!.textContent = id.toUpperCase() + '  ' + value + ' / ' + max;
}
function update(s: Stats) {
  if (stats) {
    if (s.level > stats.level) {
      scene.pop('LEVEL UP!');
      sfx('Game/LevelUp');
      tone(659, 0.3);
      tone(880, 0.4, 0.1);
      tone(1318, 0.5, 0.2);
    } else if (s.exp > stats.exp) scene.pop('+' + (s.exp - stats.exp) + ' XP', '#beff8c');
    if (s.hp < stats.hp) scene.pop('−' + (stats.hp - s.hp), '#ff9999');
    if (s.meso > stats.meso) {
      log('+' + (s.meso - stats.meso) + ' mesos');
      tone(1150, 0.18);
    }
  }
  stats = s;
  if (classic) statusBar(s);
  el('player').textContent = s.name;
  el('level').textContent = 'Lv. ' + s.level;
  el('cash').textContent = s.meso.toLocaleString() + ' mesos';
  meter('hp', s.hp, s.maxHp);
  meter('mp', s.mp, s.maxMp);
  meter('xp', s.exp, s.next);
  if (s.ap) el('stats').classList.add('gold');
  else el('stats').classList.remove('gold');
  if (!s.hp) {
    panel('Knocked out', 'dead', false);
    content.append(button('Revive in town', () => action('revive'), 'gold'));
  } else if (modal === 'bag') bag();
  else if (modal === 'stats') attributes();
  else if (modal === 'skills') skills();
}
// ---- Login screens drawn from the client archive -------------------------

const jobs: Record<number, string> = {
  0: 'Beginner',
  100: 'Warrior',
  110: 'Fighter',
  111: 'Crusader',
  120: 'Page',
  121: 'White Knight',
  130: 'Spearman',
  131: 'Dragon Knight',
  200: 'Magician',
  210: 'Wizard (F/P)',
  211: 'Mage (F/P)',
  220: 'Wizard (I/L)',
  221: 'Mage (I/L)',
  230: 'Cleric',
  231: 'Priest',
  300: 'Bowman',
  310: 'Hunter',
  311: 'Ranger',
  320: 'Crossbowman',
  321: 'Sniper',
  400: 'Thief',
  410: 'Assassin',
  411: 'Hermit',
  420: 'Bandit',
  421: 'Chief Bandit',
  500: 'GM',
  900: 'GM',
};
const pngPath = (src: string) => '/wz/png/' + src.split('/').map(encodeURIComponent).join('/');
const stepLabels: Partial<Record<Step, [number, string]>> = {
  world: [1, 'Choose a world'],
  roster: [2, 'Choose a character'],
  create: [3, 'Create a character'],
};
function go(step: Step) {
  lobby.go(step);
  home.dataset.step = step;
  const n = stepLabels[step],
    label = el('step-label');
  label.hidden = !n;
  if (n) label.replaceChildren(node('b', 'Step ' + n[0]), n[1]);
  lobby.standees = step === 'roster' ? standees() : step === 'create' ? [preview()] : [];
  if (step === 'world') worlds();
  if (step === 'roster') pick(selected);
  if (step === 'create') {
    roll();
    avatarRows();
    queueMicrotask(() => el('char-name').focus({ preventScroll: true }));
  }
  if (step === 'title' && !el<HTMLInputElement>('login-id').value)
    queueMicrotask(() => el('login-id').focus({ preventScroll: true }));
}
function worlds() {
  if (!hello) return;
  el('world-tag').textContent = hello.world;
  const box = el('channels');
  box.replaceChildren();
  for (let i = 0; i < hello.channels; i++) {
    const b = button('Ch. ' + (i + 1), () => {
      channel = i;
      for (const x of box.children) x.setAttribute('aria-pressed', String(x === b));
    });
    b.setAttribute('aria-label', 'Channel ' + (i + 1));
    b.setAttribute('aria-pressed', String(i === channel));
    b.ondblclick = enterWorld;
    box.append(b);
  }
}
function enterWorld() {
  chosenChannel = true;
  sfx('UI/WorldSelect');
  go(roster && !roster.characters.length && roster.create ? 'create' : 'roster');
}
// Characters stand on the roster bridge, spaced like the original three slots.
const slots = [-150, -20, 110];
function standees() {
  return (roster?.characters ?? []).slice(0, 3).map((c, i) => ({
    name: c.name,
    look: c.look,
    x: slots[i]!,
    y: -1130,
    selected: i === selected,
  }));
}
function pick(i: number) {
  const list = roster?.characters ?? [];
  selected = Math.max(0, Math.min(i, list.length - 1));
  lobby.standees = standees();
  const box = el('standees');
  box.replaceChildren(
    ...list.slice(0, 3).map((c, j) => {
      const b = button('', () => {
        if (j !== selected) sfx('UI/CharSelect');
        pick(j);
      });
      b.setAttribute('aria-label', `${c.name}, level ${c.level}`);
      b.setAttribute('aria-pressed', String(j === selected));
      b.style.left = slots[j] + 'px';
      b.style.top = '-1130px';
      b.ondblclick = enter;
      return b;
    }),
  );
  const c = list[selected],
    info = el('char-info');
  info.hidden = !c;
  if (c) {
    const value = (k: string, v: string | number) =>
      (info.querySelector(`[data-k="${k}"]`)!.textContent = String(v));
    value('job', jobs[c.job] ?? 'Job ' + c.job);
    value('level', c.level);
    value('fame', c.fame);
    ['str', 'dex', 'int', 'luk'].forEach((k, n) => value(k, c.stats[n]!));
    value('world', hello?.world ?? '');
  }
  el<HTMLButtonElement>('bt-select').disabled = !c;
  el<HTMLButtonElement>('bt-new').disabled = !roster?.create;
}
function enter() {
  const c = roster?.characters[selected];
  if (c) send({ type: 'enter', channel, id: c.id });
}
// Creation follows the client's eight rows, each cycling through the server's options.
const rows = ['Faces', 'Hairs', 'HairColors', 'Skins', 'Tops', 'Bottoms', 'Shoes', 'Weapons'] as const;
const rowNames = ['Face', 'Hair', 'Color', 'Skin', 'Top', 'Bottom', 'Shoes', 'Weapon'];
const hairColors = ['Black', 'Red', 'Orange', 'Blonde', 'Green', 'Blue', 'Violet', 'Brown'];
const skins = ['Light', 'Tanned', 'Dark', 'Pale'];
let choice = [0, 0, 0, 0, 0, 0, 0, 0],
  rolled: [number, number, number, number] = [7, 6, 6, 6];
function option(i: number) {
  const list = roster?.options[rows[i]!] ?? [];
  return list[choice[i]! % Math.max(1, list.length)];
}
function previewLook() {
  const [face, hair, color, skin, ...gear] = rows.map((_, i) => option(i));
  if (face === undefined || hair === undefined) return undefined;
  const ids = gear.filter((x): x is number => x !== undefined).sort((a, b) => a - b);
  return [skin ?? 0, face, hair + (color ?? 0), ...ids].join('.');
}
function preview() {
  return { name: el<HTMLInputElement>('char-name').value || ' ', look: previewLook(), x: 30, y: -1762 };
}
function label(i: number) {
  const id = option(i);
  if (id === undefined) return '—';
  if (rows[i] === 'HairColors') return hairColors[id] ?? 'Color ' + id;
  if (rows[i] === 'Skins') return skins[id] ?? 'Skin ' + id;
  return 'No. ' + (choice[i]! + 1);
}
function avatarRows() {
  const box = el('avatar-sel');
  box.replaceChildren(
    ...rows.map((_, i) => {
      const row = node('div');
      const out = node('output', label(i));
      const step = (d: number) => () => {
        const n = roster?.options[rows[i]!]?.length ?? 1;
        choice[i] = (choice[i]! + d + n) % n;
        out.textContent = label(i);
        lobby.standees = [preview()];
      };
      const left = button('', step(-1)),
        right = button('', step(1));
      left.setAttribute('aria-label', 'Previous ' + rowNames[i]!.toLowerCase());
      right.setAttribute('aria-label', 'Next ' + rowNames[i]!.toLowerCase());
      row.append(node('b', rowNames[i]), left, out, right);
      return row;
    }),
  );
}
// Roll 25 points with at least 4 in each stat, as the client's dice did.
function roll() {
  const s = [4, 4, 4, 4];
  for (let left = 9; left > 0;) {
    const k = Math.floor(Math.random() * 4);
    if (s[k]! < 13) {
      s[k]!++;
      left--;
    }
  }
  rolled = s as typeof rolled;
  el('roll')
    .querySelectorAll('span')
    .forEach((x, i) => (x.textContent = String(rolled[i])));
}
function login(register: boolean) {
  const id = el<HTMLInputElement>('login-id'),
    pw = el<HTMLInputElement>('login-pw');
  if (!id.reportValidity() || !pw.reportValidity()) return;
  try {
    if (el<HTMLInputElement>('save-id-box').checked) localStorage.setItem('razzle.login.v1', id.value);
    else localStorage.removeItem('razzle.login.v1');
  } catch {
    // Storage is optional.
  }
  guest = false;
  send({ type: 'login', name: id.value, password: pw.value, register });
}
function lobbyRoster() {
  if (!chosenChannel) return go('world');
  if (pendingCreate) return;
  if (!roster?.characters.length && roster?.create) return go('create');
  selected = Math.min(selected, Math.max(0, (roster?.characters.length ?? 1) - 1));
  go('roster');
}
async function setupLobby() {
  if (!(await art.probe())) return;
  if (!(await art.ready('/wz/login.json'))) return;
  classic = true;
  document.body.classList.add('client');
  try {
    const saved = localStorage.getItem('razzle.login.v1');
    if (saved) {
      el<HTMLInputElement>('login-id').value = saved;
      el<HTMLInputElement>('save-id-box').checked = true;
    }
  } catch {
    // Storage is optional.
  }
  if (hello) el('bt-register').hidden = !hello.register;
  setupGameUI();
  lobby.start();
  if (roster) lobbyRoster();
  else go('title');
}
el('board').onsubmit = (e) => {
  e.preventDefault();
  login(false);
};
el('bt-register').onclick = () => login(true);
el('bt-guest').onclick = quickPlay;
el('bt-goworld').onclick = enterWorld;
el('bt-select').onclick = enter;
el('bt-new').onclick = () => roster?.create && go('create');
el('bt-start').onclick = () => location.reload();
el('bt-wselect').onclick = () => go('world');
el('bt-no').onclick = () => (roster?.characters.length ? go('roster') : go('world'));
el('bt-dice').onclick = roll;
el('char-name').oninput = () => (lobby.standees = [preview()]);
el('newchar').onsubmit = (e) => {
  e.preventDefault();
  const name = el<HTMLInputElement>('char-name');
  if (!name.reportValidity()) return;
  pendingCreate = true;
  send({
    type: 'create',
    name: name.value,
    style: 0,
    choice: choice.map((c, i) => c % Math.max(1, roster?.options[rows[i]!]?.length ?? 1)),
    stats: rolled,
  });
};
document.addEventListener('keydown', (e) => {
  if (!classic || home.hidden || (e.target as HTMLElement).closest('input')) return;
  if (lobby.step === 'roster') {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      pick(selected + (e.key === 'ArrowLeft' ? -1 : 1));
      sfx('UI/CharSelect');
    } else if (e.key === 'Enter') enter();
  } else if (lobby.step === 'world' && e.key === 'Enter') enterWorld();
});

// ---- In-game interface: status bar and quick slots, drawn in CSS -----------

let quickWeapon = '';
const quick: { key: string; label: string; run: () => void; icon?: number }[] = [
  { key: 'X', label: 'Attack', run: () => action('attack') },
  { key: 'Z', label: 'Loot', run: () => action('loot'), icon: 0 },
  { key: 'E', label: 'Talk', run: () => action('talk') },
  { key: 'H', label: 'Potion', run: () => action('potion'), icon: 2000000 },
  { key: 'I', label: 'Item', run: () => bag() },
  { key: 'C', label: 'Stat', run: () => attributes() },
  { key: 'K', label: 'Skill', run: () => skills() },
  { key: 'V', label: 'Cast', run: () => cast() },
];
function slotIcon(key: string, id: number) {
  void art.ready<art.Sprite[]>(`/wz/icon/${id}.json`).then((frames) => {
    const slot = el('quickslot').querySelector<HTMLElement>(`[data-key="${key}"]`);
    if (!frames?.[0] || !slot) return;
    const img = node('img');
    img.alt = '';
    img.src = pngPath(frames[0].src);
    slot.querySelector('img, em')?.replaceWith(img);
  });
}
function uiScale() {
  const ui = Math.max(
    0.5,
    Math.min(innerWidth / 800, Math.max(1, Math.round((innerHeight / 600) * 2) / 2)),
  );
  document.documentElement.style.setProperty('--ui', String(ui));
}
function statusBar(s: Stats) {
  el('sb-level').replaceChildren(node('b', String(s.level)));
  el('sb-name').querySelector('b')!.textContent = s.name;
  el('sb-name').querySelector('small')!.textContent = jobs[s.job] ?? '';
  const gauge = (k: string, value: number, max: number, text: string) => {
    const g = el('sb-gauges').querySelector<HTMLElement>(`[data-k="${k}"]`)!;
    const ratio = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
    g.style.setProperty('--fill', ratio * 100 + '%');
    g.querySelector('span')!.textContent = text;
  };
  gauge('hp', s.hp, s.maxHp, `${s.hp} / ${s.maxHp}`);
  gauge('mp', s.mp, s.maxMp, `${s.mp} / ${s.maxMp}`);
  const pct = s.next > 0 ? ((s.exp / s.next) * 100).toFixed(2) : '0.00';
  gauge('exp', s.exp, s.next, `${s.exp} [${pct}%]`);
}
// ---- Windows: HTML recreations of the v40 client's windows ------------------
// Frames, headers, slots, labels and buttons are CSS so they stay sharp at any
// size. Only item and skill icons and NPC portraits come from the client art.

function picture(src: string) {
  const img = node('img');
  img.alt = '';
  img.src = pngPath(src);
  return img;
}
function iconOf(id: number, into: HTMLElement) {
  void art.ready<art.Sprite[]>(`/wz/icon/${id}.json`).then((f) => {
    if (f?.[0]) into.prepend(picture(f[0].src));
  });
}
function frame(cls: string, title: string) {
  const w = node('section', '', 'w ' + cls);
  w.append(node('header', title));
  return w;
}
function clientButton(label: string, click: () => void, tone = 'orange') {
  return button(label, click, 'cb ' + tone);
}
type Item = Stats['items'][number];
const tabNames = ['Equip', 'Use', 'Setup', 'Etc', 'Cash'];
const tabOf = (item: Item) => Math.floor(item.id / 1000000);
// The info bar under the item grid names the slot under the pointer or focus.
let info: HTMLElement | undefined;
function describe(item: Item | undefined, label = '') {
  if (!info) return;
  if (!item) {
    info.replaceChildren(
      node('span', label ? label + ' · empty' : 'Hover over an item to see it here.', 'hint'),
    );
    return;
  }
  const icon = node('span', '', 'icon');
  iconOf(item.id, icon);
  const text = node('div');
  text.append(node('b', item.name));
  const how =
    item.slot < 0
      ? 'Equipped'
      : item.usable
        ? tabOf(item) === 1
          ? 'Double-click to equip'
          : 'Double-click to use'
        : '';
  text.append(
    node('small', [item.quantity > 1 ? '× ' + item.quantity : '', how].filter(Boolean).join(' · ')),
  );
  info.replaceChildren(icon, text);
}
// One inventory slot: double-click or Enter uses or equips, like the client.
function cell(item: Item | undefined, index: number, label = '') {
  const b = button('', () => b.focus());
  b.className = 'slot';
  b.onpointerenter = b.onfocus = () => describe(item, label);
  if (!item) {
    if (label) b.append(node('span', label, 'hint'));
    b.setAttribute('aria-label', label ? label + ', empty' : 'Empty slot');
    b.classList.add('empty');
    b.tabIndex = -1;
    return b;
  }
  b.title = item.name + (item.quantity > 1 ? ' × ' + item.quantity : '');
  b.setAttribute('aria-label', b.title);
  iconOf(item.id, b);
  if (item.quantity > 1) b.append(node('span', String(item.quantity), 'qty'));
  const use = () => item.usable && send({ type: 'item', index });
  b.ondblclick = use;
  b.onkeydown = (e) => {
    if (e.key === 'Enter') use();
  };
  return b;
}
// Equipment around the character: a column each side, weapon, rings and pet
// accessory along the bottom. [slot, column, row, label]
const equipSlots: [number, number, number, string][] = [
  [-1, 1, 1, 'Cap'],
  [-2, 1, 2, 'Face'],
  [-3, 1, 3, 'Eye'],
  [-4, 1, 4, 'Ear'],
  [-9, 1, 5, 'Mantle'],
  [-5, 6, 1, 'Top'],
  [-6, 6, 2, 'Bottom'],
  [-7, 6, 3, 'Shoes'],
  [-8, 6, 4, 'Gloves'],
  [-10, 6, 5, 'Shield'],
  [-11, 1, 6, 'Weapon'],
  [-12, 2, 6, 'Ring'],
  [-13, 3, 6, 'Ring'],
  [-15, 4, 6, 'Ring'],
  [-16, 5, 6, 'Ring'],
  [-14, 6, 6, 'Pet'],
];
let bagTab = 1;
function itemWindow(s: Stats) {
  const equip = frame('w-equip', 'Equipment');
  const doll = node('div', '', 'doll');
  const face = node('canvas', '', 'portrait');
  face.width = 288;
  face.height = 360;
  const look = el('avatar').dataset.look;
  if (look) drawPortrait(face, look);
  doll.append(face);
  for (const [slot, col, row, label] of equipSlots) {
    const i = s.items.findIndex((it) => it.slot === slot);
    const c = cell(s.items[i], i, label);
    c.style.gridArea = `${row} / ${col}`;
    doll.append(c);
  }
  const worn = equipSlots.filter(([slot]) => s.items.some((it) => it.slot === slot)).length;
  const summary = node('footer');
  summary.append(node('b', 'Equipped'), node('output', `${worn} / ${equipSlots.length}`, 'box'));
  equip.append(doll, summary);

  const inv = frame('w-item', 'Inventory');
  const tabs = node('div', '', 'tabs');
  tabs.setAttribute('role', 'tablist');
  tabNames.forEach((name, t) => {
    const count = s.items.filter((it) => it.slot > 0 && tabOf(it) === t + 1).length;
    const tab = button('', () => {
      bagTab = t + 1;
      bag();
    });
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(bagTab === t + 1));
    tab.append(name);
    if (count) tab.append(node('small', String(count)));
    tabs.append(tab);
  });
  const mine = s.items.filter((it) => it.slot > 0 && tabOf(it) === bagTab);
  const size = Math.max(24, Math.ceil(Math.max(0, ...mine.map((it) => it.slot)) / 6) * 6);
  const slots = node('div', '', 'slots');
  for (let n = 1; n <= size; n++) {
    const i = s.items.findIndex((it) => it.slot === n && tabOf(it) === bagTab);
    slots.append(cell(s.items[i], i));
  }
  info = node('div', '', 'info');
  describe(undefined);
  const foot = node('footer');
  foot.append(
    node('i', '', 'coin'),
    node('output', s.meso.toLocaleString(), 'box wide'),
    node('b', 'Mesos'),
  );
  inv.append(tabs, slots, info, foot);
  content.append(equip, inv);
}
const statKeys = ['str', 'dex', 'int', 'luk', 'maxHp', 'maxMp'] as const;
// The character stat window: a portrait card, gauges and ability tiles. It
// follows the client's pink and green labels at twice the client's size.
function statWindow(s: Stats) {
  const w = frame('w-stat', 'Character Stat');
  const raise = (key: (typeof statKeys)[number], name: string) => {
    const up = button('', () => send({ type: 'stat', key }), 'up');
    up.setAttribute('aria-label', 'Raise ' + name);
    up.title = s.ap ? 'Spend 1 AP on ' + name : 'No ability points';
    up.disabled = !s.ap;
    return up;
  };
  const card = node('div', '', 'card');
  const face = node('canvas');
  face.width = 240;
  face.height = 240;
  const look = el('avatar').dataset.look;
  if (look) drawPortrait(face, look);
  const who = node('div', '', 'who');
  const level = node('span', '', 'lv');
  level.append(node('small', 'Lv.'), String(s.level));
  who.append(node('b', s.name, 'name'), node('span', jobs[s.job] ?? 'Job ' + s.job, 'job'), level);
  const facts = node('dl');
  for (const [k, v] of [
    ['Guild', '-'],
    ['Fame', String(s.fame)],
  ])
    facts.append(node('dt', k), node('dd', v));
  who.append(facts);
  card.append(face, who);
  const gauges = node('div', '', 'gauges');
  const gauge = (
    k: string,
    label: string,
    value: number,
    max: number,
    text: string,
    key?: 'maxHp' | 'maxMp',
  ) => {
    const g = node('div', '', 'meter ' + k);
    const bar = node('i');
    bar.style.setProperty('--fill', (max > 0 ? Math.min(1, value / max) * 100 : 0) + '%');
    bar.append(node('span', text));
    g.append(node('b', label), bar);
    if (key) g.append(raise(key, label));
    gauges.append(g);
  };
  gauge('hp', 'HP', s.hp, s.maxHp, `${s.hp} / ${s.maxHp}`, 'maxHp');
  gauge('mp', 'MP', s.mp, s.maxMp, `${s.mp} / ${s.maxMp}`, 'maxMp');
  const pct = s.next > 0 ? ((s.exp / s.next) * 100).toFixed(2) : '0.00';
  gauge('exp', 'EXP', s.exp, s.next, `${s.exp} / ${s.next} (${pct}%)`);
  const tiles = node('div', '', 'abilities');
  for (const [key, name, value] of [
    ['str', 'STR', s.str],
    ['dex', 'DEX', s.dex],
    ['int', 'INT', s.int],
    ['luk', 'LUK', s.luk],
  ] as const) {
    const t = node('div', '', 'tile');
    t.append(node('b', name), node('output', String(value)), raise(key, name));
    tiles.append(t);
  }
  const foot = node('footer');
  foot.append(node('b', 'Ability Point'), node('output', String(s.ap), 'box' + (s.ap ? ' lit' : '')));
  w.append(card, gauges, node('h3', 'Abilities'), tiles, foot);
  content.append(w);
}
// Draw the player's standing look at twice the field size into a square canvas.
function drawPortrait(canvas: HTMLCanvasElement, look: string, attempt = 0) {
  const l = art.look(look);
  const c = canvas.getContext('2d')!;
  if (l) {
    // 80 field units across, feet near the bottom whatever the aspect.
    const k = canvas.width / 80,
      h = canvas.height / k;
    c.setTransform(k, 0, 0, k, 0, 0);
    c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, 80, h);
    if (art.drawLook(c, l, l.stand, 0, 40, h - 6, true)) return;
  }
  if (attempt < 40) setTimeout(() => canvas.isConnected && drawPortrait(canvas, look, attempt + 1), 100);
}
const skillIcon = (id: number) =>
  `Skill/${String(Math.floor(id / 10000)).padStart(3, '0')}.img/skill/${String(id).padStart(7, '0')}/icon`;
function skillWindow(s: Stats) {
  const w = frame('w-skill', 'Skills');
  const card = node('div', '', 'well job');
  const job = jobs[s.job] ?? 'Job ' + s.job;
  card.append(node('span', job.slice(0, 1), 'crest'));
  const who = node('div');
  who.append(
    node('b', job),
    node('small', s.skills.length ? s.skills.length + ' skills' : 'No skills yet'),
  );
  card.append(who);
  const list = node('div', '', 'well skills');
  if (!s.skills.length) {
    const empty = node('div', '', 'empty');
    empty.append(
      node('b', 'Your skill book is empty'),
      node(
        'p',
        'Reach level 10, or level 8 to become a Magician, then visit a job instructor in Victoria Island.',
      ),
    );
    list.append(empty);
  }
  for (const k of s.skills) {
    const r = node('div', '', 'skill');
    const bound = k.id === equippedSkill;
    r.classList.toggle('bound', bound);
    r.classList.toggle('passive', !k.active);
    const icon = node('span', '', 'icon');
    icon.append(picture(skillIcon(k.id)));
    if (bound) icon.append(node('kbd', 'V'));
    const text = node('div', '', 'text');
    const bar = node('i', '', 'bar');
    bar.style.setProperty('--fill', (k.max ? (k.level / k.max) * 100 : 0) + '%');
    text.append(
      node('b', k.name),
      bar,
      node('small', `Level ${k.level} / ${k.max}${k.active ? '' : ' · passive'}`),
    );
    r.append(icon, text);
    if (k.active && k.level) {
      const bind = () => {
        equippedSkill = k.id;
        slotSkill();
        skills();
      };
      const set = button(bound ? 'On V' : 'Set V', bind, 'bind');
      set.setAttribute('aria-label', bound ? k.name + ' is bound to V' : 'Bind ' + k.name + ' to V');
      set.disabled = bound;
      r.append(set);
      r.ondblclick = bind;
    }
    const up = button('', () => send({ type: 'learn', id: k.id }), 'up');
    up.setAttribute('aria-label', 'Raise ' + k.name);
    up.title = k.level >= k.max ? 'Mastered' : s.sp ? 'Spend 1 SP' : 'No skill points';
    up.disabled = !s.sp || k.level >= k.max;
    r.append(up);
    list.append(r);
  }
  const foot = node('footer');
  foot.append(node('b', 'Skill points'), node('output', String(s.sp), 'box' + (s.sp ? ' lit' : '')));
  w.append(card, list, foot);
  content.append(w);
}
function slotSkill() {
  const slot = el('quickslot').querySelector<HTMLElement>('[data-key="V"]');
  if (!slot || !equippedSkill) return;
  slot.querySelector('img, em')?.replaceWith(picture(skillIcon(equippedSkill)));
}
// The NPC chat box: portrait and name on the left, text and choices on the right.
function npcWindow(d: Extract<Message, { type: 'dialogue' }>) {
  const w = node('section', '', 'w w-npc');
  const side = node('div', '', 'portrait');
  const face = node('canvas');
  face.width = 240;
  face.height = 240;
  const npc = field?.npcs.find((n) => n.name === d.name);
  if (npc) drawNpc(face, npc.template);
  side.append(face, node('span', d.name, 'tag'));
  const text = node('div', '', 'text');
  text.append(node('p', d.text));
  function reply(answer: number) {
    modal = '';
    close();
    send({ type: 'reply', answer });
  }
  const foot = node('footer');
  foot.append(clientButton('End chat', () => close(), 'green'));
  const right = node('div', '', 'right');
  const tones: Record<string, string> = {
    next: 'blue',
    continue: 'blue',
    back: 'blue',
    previous: 'blue',
  };
  const plain = /^(ok|next|continue|yes|no|back|previous|accept|decline|close)$/i;
  if (d.range) {
    const n = node('input');
    n.type = 'number';
    n.min = String(d.range[0]);
    n.max = String(d.range[1]);
    n.value = n.min;
    text.append(n);
    right.append(clientButton('OK', () => n.value && n.reportValidity() && reply(Number(n.value))));
  } else if (d.options.length <= 3 && d.options.every((o) => plain.test(o))) {
    d.options.forEach((o, i) =>
      right.append(clientButton(o, () => reply(i), tones[o.toLowerCase()] ?? 'orange')),
    );
  } else {
    const list = node('ul', '', 'choices');
    d.options.forEach((o, i) => {
      const li = node('li');
      const b = button('', () => reply(i));
      if (i < 9) b.append(node('kbd', String(i + 1)));
      b.append(node('span', o));
      li.append(b);
      list.append(li);
    });
    text.append(list);
  }
  foot.append(right);
  w.append(side, text, foot);
  content.append(w);
  (right.querySelector('button') ?? text.querySelector('li button'))?.focus({ preventScroll: true });
}
// Draw an NPC's standing frame at twice its size, feet on the portrait floor.
function drawNpc(canvas: HTMLCanvasElement, template: number, attempt = 0) {
  const frames = art.life('npc', template);
  const f = frames?.stand?.[0] ?? (frames && Object.values(frames)[0]?.[0]);
  const c = canvas.getContext('2d')!;
  c.imageSmoothingEnabled = false;
  if (f) {
    c.setTransform(2, 0, 0, 2, 0, 0);
    const scale = Math.min(1, 110 / f.h, 110 / f.w);
    c.scale(scale, scale);
    if (art.draw(c, f, 60 / scale, 114 / scale)) return;
  }
  if (attempt < 30) setTimeout(() => canvas.isConnected && drawNpc(canvas, template, attempt + 1), 100);
}

function setupGameUI() {
  el('sb-chatline').append(el('chat'));
  message.placeholder = 'Press Enter to chat';
  const box = el('quickslot');
  box.replaceChildren(
    ...quick.map((q) => {
      const b = button('', q.run);
      b.dataset.key = q.key;
      b.title = `${q.label} (${q.key})`;
      b.setAttribute('aria-label', q.label);
      b.append(node('em', q.label), node('kbd', q.key));
      return b;
    }),
  );
  for (const q of quick) if (q.icon !== undefined) slotIcon(q.key, q.icon);
  el('sb-quick').onclick = () => {
    box.hidden = !box.hidden;
    el('sb-quick').setAttribute('aria-pressed', String(!box.hidden));
  };
  el('sb-menu').onclick = menu;
  el('sb-short').onclick = help;
  el('sb-key').onclick = help;
  uiScale();
  addEventListener('resize', uiScale);
  if (stats) statusBar(stats);
}

function receive(msg: Message) {
  switch (msg.type) {
    case 'hello':
      hello = msg;
      el('status').classList.add('online');
      el('server').textContent = msg.world + '  ·  Online';
      play.disabled = signin.disabled = false;
      el('register').hidden = !msg.register;
      el('bt-register').hidden = !msg.register;
      break;
    case 'error':
      pendingCreate = false;
      say(msg.text);
      break;
    case 'roster':
      home.hidden = false;
      game.hidden = true;
      scene.stop();
      field = undefined;
      equippedSkill = 0;
      reset();
      stats = undefined;
      roster = msg;
      el('log').replaceChildren();
      if (pendingCreate && msg.characters.length) {
        pendingCreate = false;
        send({ type: 'enter', id: msg.characters.at(-1)!.id, channel });
      } else if (classic) {
        close();
        lobby.start();
        lobbyRoster();
      } else if (!msg.characters.length && msg.create) create();
      else choose();
      break;
    case 'field':
      modal = '';
      close();
      home.hidden = true;
      game.hidden = false;
      lobby.stop();
      reset();
      el('toast').textContent = '';
      // Entering from the roster plays the client's game-in chime.
      if (!field) sfx('Game/GameIn');
      field = msg;
      scene.open(msg);
      el('place').textContent = msg.name;
      el('channel').textContent = hello!.world + ' · Channel ' + msg.channel;
      const touch = matchMedia('(pointer:coarse)').matches;
      if (msg.id === 180000000) say(touch ? 'Tap Talk to meet KIN.' : 'Talk to KIN on the right · E');
      if (msg.id === 40000)
        say(touch ? 'Move right and hold Attack.' : 'Move right · X to attack · Z to loot');
      break;
    case 'frame': {
      scene.update(msg);
      const me = msg.players.find((p) => p.id === field?.self);
      if (me && (me.act === 'dead') !== dead) {
        dead = me.act === 'dead';
        if (dead) sfx('Game/Tombstone');
      }
      if (me && classic && quickWeapon !== me.look) {
        quickWeapon = me.look;
        const weapon = me.look
          .split('.')
          .map(Number)
          .find((id) => id >= 1300000 && id < 1500000);
        if (weapon) slotIcon('X', weapon);
      }
      if (me && el('avatar').dataset.look !== me.look) {
        drawAvatar(el<HTMLCanvasElement>('avatar'), me.style, me.look);
        el('avatar').dataset.look = me.look;
      }
      break;
    }
    case 'stats':
      update(msg);
      break;
    case 'pickup':
      scene.pickup(msg.id, msg.by);
      if (msg.by === field?.self) sfx('Game/PickUpItem');
      break;
    case 'sound':
      sfx(msg.name);
      break;
    case 'strike':
      scene.strike(msg.id, msg.skill);
      if (msg.at) scene.pop(msg.damage ? String(msg.damage) : 'Miss', '#ffce49', msg.at);
      break;
    case 'notice':
      log(msg.text);
      if (dialog.open) say(msg.text);
      break;
    case 'chat':
      log(msg.name + '  ›  ' + msg.text);
      break;
    case 'dialogue':
      dialogue(msg);
      break;
    case 'shop':
      panel('Shop', 'shop');
      for (const offer of msg.offers)
        content.append(
          button(offer.name + ' · ' + offer.price + ' mesos', () =>
            send({ type: 'buy', index: offer.index }),
          ),
        );
      break;
  }
}
// Use the original client's art when the server has its archive.
void setupLobby();
const socket = new WebSocket('ws://' + location.host + '/play');
socket.onmessage = (e) => receive(JSON.parse(e.data));
socket.onclose = () => {
  reset();
  scene.stop();
  panel('Disconnected', 'offline', false);
  content.append(
    node('p', 'Reconnect to return to your adventure.'),
    button('Reconnect', () => location.reload(), 'gold'),
  );
};
function movement() {
  const next =
    keys.has('ArrowLeft') || keys.has('KeyA') ? -1 : keys.has('ArrowRight') || keys.has('KeyD') ? 1 : 0;
  if (next !== direction) {
    direction = next;
    send({ type: 'walk', dir: next });
  }
  // Up and down climb ladders and ropes from the client data.
  const climb =
    keys.has('ArrowUp') || keys.has('KeyW') ? -1 : keys.has('ArrowDown') || keys.has('KeyS') ? 1 : 0;
  if (climb !== vertical) {
    vertical = climb;
    send({ type: 'climb', dir: climb });
  }
}
const controlKeys = new Set([
  'Enter',
  'NumpadEnter',
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);
function keyDown(e: KeyboardEvent) {
  if (!field || e.altKey || e.metaKey) return;
  if (document.activeElement === message) {
    if (e.key === 'Escape') message.blur();
    return;
  }
  // Modal panels such as NPC chat and the menu handle their own keys.
  if (dialog.open && !isFloating()) return;
  if (e.code === 'Tab') return;
  // After tabbing into a floating window, its focused control takes Enter,
  // Space and the arrows, and Escape returns the keys to the game.
  const target = e.target as HTMLElement;
  if (
    isFloating() &&
    dialog.contains(target) &&
    target !== dialog &&
    (controlKeys.has(e.code) || target.tagName === 'INPUT')
  ) {
    if (e.code === 'Escape') close();
    return;
  }
  e.preventDefault();
  if (e.repeat) return;
  keys.add(e.code);
  movement();
  switch (e.code) {
    case 'Enter':
      reset();
      message.focus();
      break;
    case 'KeyI':
      toggleWindow('bag', bag);
      break;
    case 'KeyK':
      toggleWindow('skills', skills);
      break;
    case 'KeyV':
      cast();
      break;
    case 'KeyC':
      toggleWindow('stats', attributes);
      break;
    case 'Escape':
      if (isFloating()) close();
      else menu();
      break;
    case 'Space':
      action(keys.has('ArrowDown') || keys.has('KeyS') ? 'drop' : 'jump');
      break;
    case 'KeyE':
      action('talk');
      break;
    case 'KeyW':
    case 'ArrowUp':
      action('portal');
      break;
    case 'KeyX':
    case 'ControlLeft':
    case 'ControlRight':
      action('attack');
      break;
    case 'KeyH':
      action('potion');
      break;
    case 'KeyZ':
      action('loot');
      break;
  }
}
window.addEventListener('keydown', keyDown);
window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  movement();
});
window.addEventListener('blur', reset);
setInterval(() => {
  if (keys.has('KeyX') || keys.has('ControlLeft') || keys.has('ControlRight')) action('attack');
  if (keys.has('KeyZ')) action('loot');
}, 190);
el('chat').onsubmit = (e) => {
  e.preventDefault();
  if (message.value.trim()) send({ type: 'chat', text: message.value.trim() });
  message.value = '';
  message.blur();
};
message.onfocus = reset;
el('world').addEventListener('pointerup', (e) => {
  const npc = scene.npcAt(e.clientX, e.clientY);
  if (npc) send({ type: 'npc', id: npc });
});

el('close').onclick = close;
// A click inside a floating window hands the keys back to the game, so Space
// jumps instead of pressing the button again.
dialog.addEventListener('pointerup', () => {
  if (isFloating())
    queueMicrotask(() => {
      const a = document.activeElement as HTMLElement | null;
      if (a && dialog.contains(a) && a.tagName !== 'INPUT') a.blur();
    });
});
// In modal panels the arrows move between buttons, and 1 to 9 pick an NPC's options.
dialog.addEventListener('keydown', (e) => {
  if (isFloating() || (e.target as HTMLElement).tagName === 'INPUT') return;
  const n = /^(Digit|Numpad)([1-9])$/.exec(e.code);
  if (n) {
    const choice = content.querySelectorAll<HTMLButtonElement>('.choices button, #content > button')[
      Number(n[2]) - 1
    ];
    if (choice) {
      e.preventDefault();
      choice.click();
    }
    return;
  }
  const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.code];
  const items = focusables().filter((b) => b.id !== 'close' && b.offsetParent);
  if (!d || !items.length) return;
  e.preventDefault();
  const i = items.indexOf(document.activeElement as HTMLElement);
  const next = i < 0 ? (d > 0 ? 0 : items.length - 1) : (i + d + items.length) % items.length;
  items[next]!.focus();
});
dialog.oncancel = (e) => {
  e.preventDefault();
  if (!el('close').hidden) close();
};
el('bag').onclick = bag;
el('stats').onclick = attributes;
el('options').onclick = menu;
play.onclick = quickPlay;
signin.onclick = () => account();
el('register').onclick = () => account(true);
el('audio').setAttribute('aria-pressed', String(soundOn()));
el('audio').onclick = () => el('audio').setAttribute('aria-pressed', String(toggle()));
el('fullscreen').onclick = () => {
  void (
    document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
  ).catch(() => say('Fullscreen is unavailable.'));
};
if (!document.fullscreenEnabled) el('fullscreen').hidden = true;
el('help').onclick = help;
document.addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('button')) {
    sfx('UI/BtMouseClick');
    tone(740);
  }
});
for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-action]')) {
  const key = btn.dataset.action as Action;
  if (key === 'attack' || key === 'loot') {
    const code = key === 'attack' ? 'KeyX' : 'KeyZ';
    btn.onpointerdown = (e) => {
      btn.setPointerCapture(e.pointerId);
      keys.add(code);
      action(key);
    };
    btn.onlostpointercapture = () => keys.delete(code);
    btn.onclick = (e) => {
      if (e.detail === 0) action(key);
    };
  } else btn.onclick = () => action(key);
}
for (const id of ['left', 'right']) {
  const b = el(id),
    key = id === 'left' ? 'ArrowLeft' : 'ArrowRight';
  b.onpointerdown = (e) => {
    b.setPointerCapture(e.pointerId);
    keys.add(key);
    movement();
  };
  b.onlostpointercapture = () => {
    keys.delete(key);
    movement();
  };
}
for (let i = 0; i < 18; i++) {
  const leaf = node('i');
  leaf.style.left = Math.random() * 120 + '%';
  leaf.style.animationDuration = 8 + Math.random() * 10 + 's';
  leaf.style.animationDelay = -Math.random() * 16 + 's';
  el('leaves').append(leaf);
}
