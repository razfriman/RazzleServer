import type {
  GameView,
  Action,
  ChatTarget,
  Command,
  Community,
  EmblemView,
  Event as Message,
  Stats,
  MapView,
} from '../browser/messages.ts';
import type { CarnivalView } from '../game/carnival.ts';
import type { CoconutView, QuizView, SnowballView } from '../game/gmevents.ts';
import { hero } from './sprites.ts';
import { Scene } from './scene.ts';
import { music, setVolume, sfx, soundOn, tone, toggle, volume } from './sound.ts';
import * as art from './art.ts';
import { standIn } from './icons.ts';
import { Lobby, type Step } from './lobby.ts';
import { Desk, type Spec } from './desk.ts';
import { attachSkillTip, attachTip, detail } from './tooltip.ts';
import { Minimap } from './minimap.ts';
import { emblemSvg, marks, palette, shapes } from './emblem.ts';
import { Weather } from './weather.ts';
import { Expander, Ledger } from './wire.ts';
import { record, startProbe } from './probe.ts';
import { Predictor, type MoveKind } from './predict.ts';
import { Timers } from './timers.ts';
import * as keyset from './keys.ts';
import { isPermit, specialKind, type SpecialKind } from './cashitems.ts';
import { faceOf, faces, freeFaces } from './faces.ts';
import { isScroll, scrollFits, whiteScroll } from './scrolls.ts';
import type { Binding, WinKey } from './keys.ts';

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const dialog = document.querySelector('dialog')!,
  content = el('content'),
  message = el<HTMLInputElement>('message');
const game = el('game'),
  home = el('home'),
  scene = new Scene(el('world'), el('words'));
/** Expands the server's compact frames. */
const wire = new Expander();
const ledger = new Ledger();
const lobby = new Lobby(el<HTMLCanvasElement>('lobby'), el('stage'));
const desk = new Desk(el('desk'));
const keymap = new keyset.Keymap();
const macros = new keyset.Macros();
let chosenChannel = false,
  selected = 0;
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
/** How your own character looks now, for the portraits in the windows. */
interface Worn {
  look: string;
  style: number;
}
let looks: Worn | undefined;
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
function log(text: string, cls = '') {
  const box = el('log');
  box.append(node('div', text, cls));
  while (box.childElementCount > 7) box.firstChild?.remove();
}
function send(msg: Command) {
  if (msg.type === 'login') credentials = msg;
  // Nothing pressed while the connection is down should happen when it is back.
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
}
/** Moves your own character at once, ahead of the server's word. */
let predictor: Predictor | undefined;
/** Press a movement key: here first, then on the server, which checks it. */
function move(kind: MoveKind, dir: -1 | 0 | 1 = 0) {
  const done = predictor?.input(kind, dir, performance.now());
  const n = done && { n: done.n };
  if (kind === 'walk' || kind === 'climb') send({ type: kind, dir, ...n });
  else {
    send({ type: 'action', key: kind, ...n });
    if (done?.jumped) sfx('Game/Jump');
  }
}
function action(key: Action) {
  if (key === 'jump' || key === 'drop') move(key);
  else send({ type: 'action', key });
  if (key === 'jump') tone(530, 0.13);
  if (key === 'attack') tone(160, 0.08);
}
function reset() {
  keys.clear();
  if (direction) {
    direction = 0;
    move('walk');
  }
  if (vertical) {
    vertical = 0;
    move('climb');
  }
}
function close() {
  if (modal === 'dialogue' || modal === 'shop') action('cancel');
  dialog.close();
  modal = '';
}
// Menus, NPC chat, shops and notices are modal panels in the one dialog. Game
// windows such as the inventory float on the desk and keep the keyboard free.
const focusables = () => [
  ...dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input, [tabindex="0"]'),
];
function panel(title: string, kind = 'menu', canClose = true) {
  reset();
  // A refresh of the same panel keeps keyboard focus on the same control.
  const keep =
    dialog.open && modal === kind ? focusables().indexOf(document.activeElement as HTMLElement) : -1;
  modal = kind;
  dialog.className = 'win win-' + kind + (kind === 'dialogue' ? '' : ' plain');
  el('close').hidden = !canClose;
  dialog.querySelector('h1')!.textContent = title;
  content.replaceChildren();
  if (!dialog.open) {
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  queueMicrotask(() => {
    if (keep >= 0) focusables()[keep]?.focus({ preventScroll: true });
    // Panels start on their first action rather than the close button.
    else if (document.activeElement === el('close') || !dialog.contains(document.activeElement))
      content.querySelector<HTMLElement>('button:not(:disabled), input')?.focus({ preventScroll: true });
  });
}
function quickPlay() {
  let code: string | null = null;
  try {
    const key = 'razzle.guest.v1';
    code = localStorage.getItem(key);
    if (!code && hello?.register) {
      code = crypto.randomUUID().replaceAll('-', '');
      localStorage.setItem(key, code);
    }
  } catch {
    return say('Guests need this browser to keep site data. Log in with an account instead.');
  }
  if (!code) return say('New guests are not let in here. Log in with an account.');
  if (!connected()) return;
  guest = true;
  send({ type: 'login', name: 'g_' + code.slice(0, 14), password: code.slice(14), register: true });
}
/** Whether the server can hear a sign-in; says so if not. */
function connected() {
  if (socket?.readyState === WebSocket.OPEN) return true;
  say('Still connecting. Try again in a moment.');
  return false;
}
// ---- Game windows on the desk ---------------------------------------------
function spec(kind: WinKey): Spec | undefined {
  const s = stats;
  if (!s) return;
  switch (kind) {
    case 'items':
      return { build: () => inventoryWindow(stats!), at: [0.97, 0.3] };
    case 'equip':
      return { build: () => equipWindow(stats!), at: [0.6, 0.25] };
    case 'stats':
      return { build: () => statWindow(stats!), at: [0.03, 0.3] };
    case 'skills':
      return { build: () => skillWindow(stats!), at: [0.32, 0.2] };
    case 'quests':
      return { build: () => questWindow(), at: [0.75, 0.18] };
    case 'friends':
      return { build: () => friendsWindow(), at: [0.22, 0.22] };
    case 'messenger':
      return { build: () => messengerWindow(), at: [0.7, 0.55] };
    case 'guild':
      return { build: () => guildWindow(), at: [0.3, 0.18] };
    case 'cash':
      return { build: () => cashWindow(stats!), at: [0.5, 0.3] };
    case 'market':
      return { build: () => marketWindow(stats!), at: [0.5, 0.25] };
    case 'macros':
      return { build: () => macroWindow(stats!), at: [0.62, 0.3] };
    case 'settings':
      return { build: () => settingsWindow(), at: [0.5, 0.35] };
    case 'keys':
      return { build: () => keyWindow(stats!), at: [0.5, 0.97] };
    case 'admin':
      return s.admin ? { build: () => adminWindow(stats!), at: [0.02, 0.04] } : undefined;
  }
}
/** Open a game window, or with toggle close it when it is showing. */
function openWindow(kind: WinKey, toggle = false) {
  if (kind === 'menu') return toggle && dialog.open && modal === 'menu' ? close() : menu();
  if (kind === 'help') return help();
  const s = spec(kind);
  if (!s) return kind === 'admin' && stats ? say('Only administrators can open that.') : undefined;
  if (toggle && desk.has(kind)) return desk.close(kind);
  if (kind === 'cash') send({ type: 'cash', op: 'open' });
  if (kind === 'market') send({ type: 'market', op: 'open' });
  if (kind === 'messenger' && !crowd?.messenger) send({ type: 'messenger', op: 'open' });
  signatures.set(kind, signature(kind));
  desk.show(kind, s);
}
// Windows rebuild only when what they show has changed, so a stream of HP
// updates in a fight does not disturb hovering, dragging or scrolling.
const signatures = new Map<string, string>();
function signature(kind: string) {
  const s = stats;
  if (!s) return '';
  const look = looks?.look ?? '';
  switch (kind) {
    case 'items':
      return JSON.stringify([s.items.filter((i) => i.slot > 0), s.meso, bagTab, pending]);
    case 'equip':
      return JSON.stringify([s.items.filter((i) => i.slot < 0), look]);
    case 'stats': {
      const { skills: _, items: __, admin: ___, ...rest } = s;
      return JSON.stringify([rest, look, statDetail, crowd?.guild?.name]);
    }
    case 'skills':
      return JSON.stringify([s.skills, s.sp, s.job, keyVersion, pending, skillBook]);
    case 'quests':
      return JSON.stringify([questLog, questTab]);
    case 'carnival': {
      const { seconds: _, ...rest } = carnivalView ?? ({} as Partial<CarnivalView>);
      return JSON.stringify([rest, carnivalTab]);
    }
    case 'friends': {
      const { trade: _, stall: __, messenger: ___, game: ____, ...rest } = crowd ?? {};
      return JSON.stringify([rest, friendsTab]);
    }
    case 'trade':
      return JSON.stringify([crowd?.trade, s.items.filter((i) => i.slot > 0), s.meso, tradeTab]);
    case 'messenger':
      return JSON.stringify(crowd?.messenger ?? null);
    case 'game':
      return JSON.stringify([crowd?.game, naming]);
    case 'stall':
      return JSON.stringify([crowd?.stall, naming, s.items.filter((i) => i.slot > 0), s.meso, tradeTab]);
    case 'guild':
      return JSON.stringify([crowd?.guild, crowd?.founding, guildTab, noticeEditing, draft, ranking]);
    case 'board':
      return JSON.stringify([boardData, boardCompose, crowd?.guild?.rank]);
    case 'special': {
      const item = specialItem && itemOf(specialItem.uid);
      return JSON.stringify([specialItem, item?.id, item?.quantity, rocksView]);
    }
    case 'scroll':
      return JSON.stringify([scrollPick, s.items.filter((i) => tabOf(i) < 3)]);
    case 'profile':
      return JSON.stringify(profileData);
    case 'cash':
      return JSON.stringify([cashData, s.meso]);
    case 'macros':
      return JSON.stringify([
        macros.list,
        macroPick,
        keyVersion,
        pending,
        s.skills.filter((k) => k.active && k.level).map((k) => k.id),
      ]);
    case 'market':
      return JSON.stringify([
        marketData,
        marketMode,
        s.items.filter((i) => i.slot > 0),
        s.meso,
        tradeTab,
      ]);
    case 'settings':
      return JSON.stringify([volume(), uiSize, soundOn(), el('where').classList.contains('nomap')]);
    case 'keys':
      return JSON.stringify([
        s.items.filter((i) => tabOf(i) === 2 && i.slot > 0),
        s.skills,
        keyVersion,
        keyPick,
      ]);
    case 'admin':
      return JSON.stringify([s.admin, s.level, s.job, adminState]);
    case 'shop':
    case 'storage':
      return JSON.stringify([
        s.items.filter((i) => i.slot > 0),
        s.meso,
        tradeTab,
        kind === 'shop' ? shopData : vaultData,
      ]);
  }
  return '';
}
function refreshWindows(...force: string[]) {
  if (dragging) return;
  for (const kind of desk.kinds()) {
    const sig = signature(kind);
    if (force.includes(kind) || signatures.get(kind) !== sig) {
      signatures.set(kind, sig);
      desk.refresh(kind);
    }
  }
}
function menu() {
  panel('Adventure menu');
  content.append(
    button('Resume', close, 'gold'),
    button('Controls', help),
    button('Settings', () => {
      close();
      openWindow('settings');
    }),
    button('Messenger', () => {
      close();
      openWindow('messenger');
    }),
    button('Skill macros', () => {
      close();
      openWindow('macros');
    }),
    button('Trading Post', () => {
      close();
      openWindow('market');
    }),
    button('Return to town', () => {
      close();
      action('town');
    }),
    button('Change channel', channelPanel),
    button('Switch character', () => send({ type: 'roster' })),
    button('Sign out', () => location.reload(), 'link'),
  );
}
/** Carry on with the same character on another channel. */
function channelPanel() {
  panel('Change channel');
  const here = field?.channel;
  for (let i = 0; i < (hello?.channels ?? 0); i++) {
    const b = button(`Channel ${i + 1}${i + 1 === here ? ' · you are here' : ''}`, () => {
      close();
      send({ type: 'channel', channel: i });
    });
    b.disabled = i + 1 === here;
    content.append(b);
  }
  content.append(button('Back', menu, 'link'));
}
function help() {
  panel('How to play');
  const rows: [string, string][] = [
    ['← → / A D', 'Move'],
    ['↑ / W', 'Portal, climb'],
    ['↓ + jump', 'Drop down'],
    ['Enter', 'Chat'],
    ['Esc', 'Close a window, or the menu'],
  ];
  // Controls and windows only: skills, items and macros are in Key setting.
  const seen = new Map<string, string[]>();
  for (const row of keyset.layout.flat().concat('ControlRight', 'F1')) {
    const b = keymap.get(row);
    if (!b || (b.t !== 'act' && b.t !== 'win')) continue;
    const name = nameOf(b);
    seen.set(name, [...(seen.get(name) ?? []), keyset.label(row)]);
  }
  for (const [name, keys] of seen) rows.push([[...new Set(keys)].join(' / '), name]);
  const list = node('div', '', 'keylist');
  for (const [key, text] of rows) list.append(node('kbd', key), node('span', text));
  content.append(
    list,
    node(
      'p',
      'Click a villager to talk. Skills, potions and macros on your keys are listed in Key setting; drag them onto the quick slots too.',
    ),
    button('Key setting', () => {
      close();
      openWindow('keys');
    }),
    button('Got it', close, 'gold'),
  );
}
function dialogue(d: Extract<Message, { type: 'dialogue' }>) {
  panel(d.name, 'dialogue');
  npcWindow(d);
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
  statusBar(s);
  if (!s.hp) {
    panel('Knocked out', 'dead', false);
    content.append(button('Revive in town', () => action('revive'), 'gold'));
  }
  if (!s.admin) desk.close('admin');
  refreshWindows();
  refreshDock();
}
// ---- Login screens, over the client's login field or a drawn one -------------------------

const jobs: Record<number, string> = {
  0: 'Beginner',
  100: 'Warrior',
  110: 'Fighter',
  111: 'Crusader',
  112: 'Hero',
  120: 'Page',
  121: 'White Knight',
  122: 'Paladin',
  130: 'Spearman',
  131: 'Dragon Knight',
  132: 'Dark Knight',
  200: 'Magician',
  210: 'Wizard (F/P)',
  211: 'Mage (F/P)',
  212: 'Arch Mage (F/P)',
  220: 'Wizard (I/L)',
  221: 'Mage (I/L)',
  222: 'Arch Mage (I/L)',
  230: 'Cleric',
  231: 'Priest',
  232: 'Bishop',
  300: 'Bowman',
  310: 'Hunter',
  311: 'Ranger',
  312: 'Bowmaster',
  320: 'Crossbowman',
  321: 'Sniper',
  322: 'Marksman',
  400: 'Thief',
  410: 'Assassin',
  411: 'Hermit',
  412: 'Night Lord',
  420: 'Bandit',
  421: 'Chief Bandit',
  422: 'Shadower',
  500: 'GM',
  900: 'GM',
};
const pngPath = (src: string) =>
  '/wz/png/' + src.split('/').map(encodeURIComponent).join('/') + art.artQuery();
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
    style: c.style,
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
  el<HTMLButtonElement>('bt-delete').disabled = !c;
  el<HTMLButtonElement>('bt-new').disabled = !roster?.create;
}
function enter() {
  const c = roster?.characters[selected];
  if (c) send({ type: 'enter', channel, id: c.id });
}
/** Delete the picked character, once its name is typed out. */
function deletePanel() {
  const c = roster?.characters[selected];
  if (!c) return;
  panel('Delete ' + c.name, 'amount');
  const name = node('input', '', 'amount');
  name.maxLength = 12;
  name.autocomplete = 'off';
  name.setAttribute('aria-label', 'Character name');
  const go = clientButton('Delete', () => {
    close();
    send({ type: 'delete', id: c.id, name: name.value });
  });
  const matches = () => name.value.trim().toLowerCase() === c.name.toLowerCase();
  go.disabled = true;
  name.oninput = () => (go.disabled = !matches());
  name.onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    go.click();
  };
  const actions = node('div', '', 'amount-actions');
  actions.append(go, clientButton('Keep', close, 'blue'));
  content.append(
    node(
      'p',
      `${c.name}, level ${c.level}, goes for good with everything they carry. Type the name to delete it.`,
    ),
    name,
    actions,
  );
  queueMicrotask(() => name.focus());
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
  // The drawn hero wears one of three hairstyles, as the server would pick for this one.
  const hair = option(1) ?? 0;
  const style = [30020, 31040].includes(hair) ? 1 : [30000, 31050].includes(hair) ? 2 : 0;
  return {
    name: el<HTMLInputElement>('char-name').value || ' ',
    look: previewLook(),
    style,
    x: 30,
    y: -1762,
  };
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
  if (!id.reportValidity() || !pw.reportValidity() || !connected()) return;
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
  go('title');
  lobby.start();
  if (await art.probe()) await art.ready('/wz/login.json');
  lobby.settled = true;
}
el('board').onsubmit = (e) => {
  e.preventDefault();
  login(false);
};
el('bt-register').onclick = () => login(true);
el('bt-guest').onclick = quickPlay;
el('bt-goworld').onclick = enterWorld;
el('bt-select').onclick = enter;
el('bt-delete').onclick = deletePanel;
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
  if (home.hidden || (e.target as HTMLElement).closest('input')) return;
  if (lobby.step === 'roster') {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      pick(selected + (e.key === 'ArrowLeft' ? -1 : 1));
      sfx('UI/CharSelect');
    } else if (e.key === 'Enter') enter();
  } else if (lobby.step === 'world' && e.key === 'Enter') enterWorld();
});

// ---- In-game interface: status bar and quick slots, drawn in CSS -----------

// The interface size from Settings multiplies the size picked for the window.
let uiSize = (() => {
  try {
    return Number(localStorage.getItem('razzle.uisize')) || 1;
  } catch {
    return 1;
  }
})();
function uiScale() {
  const ui = Math.max(
    0.5,
    // A phone held upright folds the status bar in two, so it needs less width.
    Math.min(
      innerWidth / (innerWidth <= 600 ? 480 : 800),
      Math.max(1, Math.round((innerHeight / 600) * 2) / 2),
    ) * uiSize,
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
/** A drawn picture for what the client has none of. */
function spare(id: number, skill = false) {
  const img = node('img');
  img.alt = '';
  void standIn(id, skill).then((url) => (img.src = url));
  return img;
}
function iconOf(id: number, into: HTMLElement) {
  void art
    .ready<art.Sprite[]>(`/wz/icon/${id}.json`)
    .then((f) => into.prepend(f?.[0] ? picture(f[0].src) : spare(id)));
}
function skillPicture(id: number) {
  if (!art.available) return spare(id, true);
  const img = picture(skillIcon(id));
  img.onerror = () => {
    img.onerror = null;
    void standIn(id, true).then((url) => (img.src = url));
  };
  return img;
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
/** Closeness a pet needs to reach each level after the first. */
const petCloseness = [
  0, 1, 3, 6, 14, 31, 60, 108, 181, 287, 434, 632, 891, 1224, 1642, 2161, 2793, 3557, 4467, 5542, 6801,
  8263, 9950, 11882, 14084, 16578, 19391, 22547, 26074, 30000,
];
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
  text.append(
    node('b', item.pet && item.pet.name !== item.name ? `${item.pet.name} · ${item.name}` : item.name),
  );
  if (item.pet) {
    const { level, closeness, fullness } = item.pet;
    const next = petCloseness[level];
    text.append(
      node(
        'small',
        `Level ${level} · Closeness ${closeness}${next ? ' / ' + next : ''} · Fullness ${fullness}%`,
        fullness <= 30 ? 'hungry' : '',
      ),
    );
  }
  const how =
    item.slot < 0
      ? 'Equipped'
      : item.pet
        ? item.pet.out
          ? 'Double-click to send back'
          : 'Double-click to call'
        : isPermit(item.id)
          ? 'Double-click to set up a stall'
          : isGameSet(item.id)
            ? 'Double-click to open a game room'
            : item.usable
              ? tabOf(item) === 1
                ? 'Double-click to equip'
                : isScroll(item.id)
                  ? 'Double-click, or drag onto equipment, to upgrade it'
                  : tabOf(item) === 3
                    ? 'Double-click to sit'
                    : 'Double-click to use'
              : '';
  const drop = item.slot > 0 && tabOf(item) !== 5 ? 'Drag out to drop' : '';
  const bound = boundKeys({ t: 'item', id: item.id });
  text.append(
    node(
      'small',
      [
        item.quantity > 1 ? '× ' + item.quantity : '',
        how,
        drop,
        bound.length ? 'Key ' + bound.join(', ') : '',
      ]
        .filter(Boolean)
        .join(' · '),
    ),
  );
  info.replaceChildren(icon, text);
  if (tabOf(item) === 2 && item.slot > 0) {
    const set = button(
      'Set key',
      () => bindNext({ t: 'item', id: item.id, name: item.name }, item.name),
      'bind',
    );
    set.title = 'Press a key to use ' + item.name + ' with it';
    info.append(set);
  }
}
// One inventory slot: double-click or Enter uses or equips, like the client.
// Use items can be dragged onto a quick slot or a key.
function cell(item: Item | undefined, label = '') {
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
  b.setAttribute('aria-label', item.name + (item.quantity > 1 ? ' × ' + item.quantity : ''));
  attachTip(b, item, () => stats, iconOf);
  iconOf(item.id, b);
  if (item.quantity > 1) b.append(node('span', String(item.quantity), 'qty'));
  if (item.pet?.out) b.classList.add('out');
  if (tabOf(item) === 2 && item.slot > 0) {
    carry(b, { t: 'item', id: item.id, name: item.name });
    const keys = boundKeys({ t: 'item', id: item.id });
    if (keys.length) b.append(node('kbd', keys[0], 'key'));
  }
  const use = () => useItem(item);
  b.ondblclick = use;
  b.onkeydown = (e) => {
    if (e.key === 'Enter') use();
    else if ((e.key === 'Delete' || e.key === 'Backspace') && item.slot > 0) {
      e.preventDefault();
      dropItem(item.uid);
    }
  };
  // Anything in the bag can be dragged out of the window onto the field to drop it.
  if (item.slot > 0) {
    b.draggable = true;
    const bindingStart = b.ondragstart;
    b.ondragstart = (e) => {
      bindingStart?.call(b, e);
      e.dataTransfer!.setData(itemDrag, String(item.uid));
      e.dataTransfer!.effectAllowed = 'all';
      document.body.classList.add('carrying');
    };
    const bindingEnd = b.ondragend;
    b.ondragend = (e) => {
      document.body.classList.remove('carrying');
      if (bindingEnd) bindingEnd.call(b, e);
    };
  }
  return b;
}
/** What a player can be reported for, by the server's numbers. */
const reportTypes = ['Other', 'Hacking', 'Abuse', 'Scamming', 'Botting'];
const itemDrag = 'application/x-razzle-item';
/** Let go of a bag item on this slot: a scroll is tried on the gear in it, anything else moves there. */
function dropOnto(b: HTMLElement, there: Item | undefined, slot?: number) {
  b.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types.includes(itemDrag)) return;
    e.preventDefault();
    b.classList.add('over');
  });
  b.addEventListener('dragleave', () => b.classList.remove('over'));
  b.addEventListener('drop', (e) => {
    b.classList.remove('over');
    const item = itemOf(Number(e.dataTransfer?.getData(itemDrag)));
    if (!item) return;
    e.preventDefault();
    if (there && isScroll(item.id) && tabOf(there) === 1)
      return scrollFits(item.id, there.id)
        ? scrollWindow(item, there.uid)
        : log(`${item.name} does not go on ${there.name}.`);
    if (slot && slot !== item.slot && tabOf(item) === bagTab)
      send({ type: 'moveItem', uid: item.uid, to: slot });
  });
}
/** One of the player's items, by its identity, if they still have it. */
const itemOf = (uid: number) => stats?.items.find((i) => i.uid === uid);
/** Drop an item from the bag, asking how many when it is a stack. */
function dropItem(uid: number) {
  const item = itemOf(uid);
  if (!item || item.slot <= 0) return;
  if (item.quantity <= 1) return send({ type: 'dropItem', uid, quantity: 1 });
  askAmount('Drop ' + item.name, 'How many do you want to drop?', 1, item.quantity, item.quantity, (n) =>
    send({ type: 'dropItem', uid, quantity: n }),
  );
}
function dropMesos() {
  const have = stats?.meso ?? 0;
  if (have < 10) return say('You need at least 10 mesos to drop them.');
  askAmount(
    'Drop mesos',
    'How many mesos do you want to drop?',
    10,
    Math.min(50000, have),
    Math.min(have, 1000),
    (n) => send({ type: 'dropMeso', amount: n }),
  );
}
/** A small panel asking for an amount between min and max. */
function askAmount(
  title: string,
  question: string,
  min: number,
  max: number,
  start: number,
  ok: (n: number) => void,
) {
  panel(title, 'amount');
  const n = node('input', '', 'amount');
  n.type = 'number';
  n.min = String(min);
  n.max = String(max);
  n.step = '1';
  n.value = String(start);
  n.inputMode = 'numeric';
  n.setAttribute('aria-label', question);
  const submit = () => {
    const v = Math.floor(Number(n.value));
    if (!(v >= min && v <= max))
      return say(`Enter a number from ${min.toLocaleString()} to ${max.toLocaleString()}.`);
    close();
    ok(v);
  };
  n.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submit();
    }
  };
  const all = button(
    'Max',
    () => {
      n.value = String(max);
      n.focus();
    },
    'cb blue small',
  );
  const row = node('div', '', 'amount-row');
  row.append(n, all);
  const actions = node('div', '', 'amount-actions');
  actions.append(clientButton('Drop', submit), clientButton('Cancel', close, 'blue'));
  content.append(
    node('p', question),
    row,
    node('small', `${min.toLocaleString()}–${max.toLocaleString()}`, 'hint'),
    actions,
  );
  queueMicrotask(() => {
    n.focus();
    n.select();
  });
}
// Equipment around the character: a column each side, weapon, rings and
// pendant along the bottom. [slot, column, row, label]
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
  [-17, 6, 6, 'Pendant'],
];
// The pet's side: its hat, and its skill pieces from the Meso Magnet on.
const petSlots: [number, number, number, string][] = [
  [-14, 1, 1, 'Hat'],
  [-21, 1, 2, 'Mesos'],
  [-22, 1, 3, 'Items'],
  [-23, 1, 4, 'Auto HP'],
  [-24, 1, 5, 'Auto MP'],
  [-25, 6, 1, 'Sweep'],
  [-26, 6, 2, 'Reach'],
  [-27, 6, 3, 'Others'],
];
let bagTab = 2;
// The mount's side: the mount and its saddle.
const mountSlots: [number, number, number, string][] = [
  [-18, 1, 1, 'Mount'],
  [-19, 1, 2, 'Saddle'],
];
let equipTab: 'character' | 'pet' | 'mount' = 'character';
function equipWindow(s: Stats) {
  const equip = frame('w-equip', 'Equipment');
  const tabs = node('div', '', 'tabs');
  tabs.setAttribute('role', 'tablist');
  for (const [key, name] of [
    ['character', 'Character'],
    ['pet', 'Pet'],
    ['mount', 'Mount'],
  ] as const) {
    const tab = button(name, () => {
      equipTab = key;
      refreshWindows('equip');
    });
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(equipTab === key));
    tabs.append(tab);
  }
  const doll = node('div', '', 'doll' + (equipTab === 'character' ? '' : ' pet'));
  const face = node('canvas', '', 'portrait');
  face.width = 288;
  face.height = equipTab === 'character' ? 360 : 288;
  const pet = s.items.find((it) => it.pet?.out);
  const steed = s.items.find((it) => it.slot === -18);
  if (equipTab === 'pet') {
    if (pet) drawPet(face, pet.id, s.items.find((it) => it.slot === -14)?.id);
  } else if (equipTab === 'mount') {
    if (steed) drawMount(face, steed.id, s.items.find((it) => it.slot === -19)?.id);
  } else {
    if (looks) drawPortrait(face, looks);
  }
  doll.append(face);
  const slots = equipTab === 'pet' ? petSlots : equipTab === 'mount' ? mountSlots : equipSlots;
  for (const [slot, col, row, label] of slots) {
    const c = cell(
      s.items.find((it) => it.slot === slot),
      label,
    );
    c.style.gridArea = `${row} / ${col}`;
    dropOnto(
      c,
      s.items.find((it) => it.slot === slot),
    );
    doll.append(c);
  }
  const worn = slots.filter(([slot]) => s.items.some((it) => it.slot === slot)).length;
  const summary = node('footer');
  if (equipTab === 'mount') {
    const m = s.mount;
    summary.append(
      node('b', steed ? `Level ${m?.level ?? 1}` : 'No mount'),
      node('output', m ? (m.need ? `EXP ${m.exp} / ${m.need}` : 'EXP max') : '—', 'box'),
      node(
        'output',
        m ? `Tired ${m.tiredness}%` : '—',
        'box' + ((m?.tiredness ?? 0) >= 80 ? ' warn' : ''),
      ),
    );
  } else
    summary.append(
      node('b', equipTab === 'pet' ? (pet?.pet?.name ?? 'No pet out') : 'Equipped'),
      node('output', `${worn} / ${slots.length}`, 'box'),
    );
  equip.append(tabs, doll);
  if (equipTab === 'pet' && pet?.pet) equip.append(petWords(pet.id, pet.pet));
  equip.append(summary);
  return equip;
}
/** The words the pet knows at its level: saying one aloud may get it to do it. */
function petWords(id: number, pet: NonNullable<Item['pet']>) {
  const box = node('div', '', 'petwords');
  void detail(id).then((d) => {
    const known = new Set(
      d?.commands?.flatMap((c) => (c.from <= pet.level && pet.level <= c.to ? [c.word] : [])),
    );
    for (const word of known)
      box.append(button(word, () => send({ type: 'chat', text: `${pet.name}, ${word}` }), 'chip'));
    if (known.size) box.prepend(node('small', 'Tell your pet'));
  });
  return box;
}
/** The worn mount standing, with its saddle when it fits. */
function drawMount(canvas: HTMLCanvasElement, mount: number, saddle: number | undefined, attempt = 0) {
  // A mount's frame holds its pieces: the first standing frame's, mount then saddle.
  const body = art.frames(`Character/TamingMob/0${mount}.img/stand1/0`);
  const seat = saddle ? art.frames(`Character/TamingMob/0${saddle}.img/${mount}/stand1/0`) : undefined;
  const c = canvas.getContext('2d')!;
  if (body?.length && (!saddle || seat)) {
    const k = canvas.width / 140;
    c.setTransform(k, 0, 0, k, 0, 0);
    c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, 140, canvas.height / k);
    const y = canvas.height / k - 16;
    if ([...body, ...(seat ?? [])].every((piece) => art.draw(c, piece, 70, y, true))) return;
  }
  if (attempt < 40)
    setTimeout(() => canvas.isConnected && drawMount(canvas, mount, saddle, attempt + 1), 100);
}
/** The pet that is out, standing, with its hat when it wears one. */
function drawPet(canvas: HTMLCanvasElement, pet: number, hat: number | undefined, attempt = 0) {
  const body = art.frames(`Item/Pet/${pet}.img/stand0`);
  const worn = hat ? art.frames(`Character/PetEquip/0${hat}.img/${pet}/stand0`) : undefined;
  const c = canvas.getContext('2d')!;
  if (body?.length && (!hat || worn)) {
    const k = canvas.width / 80;
    c.setTransform(k, 0, 0, k, 0, 0);
    c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, 80, canvas.height / k);
    const y = canvas.height / k - 14;
    if (art.draw(c, body[0]!, 40, y, true) && (!worn?.[0] || art.draw(c, worn[0], 40, y, true))) return;
  }
  if (attempt < 40) setTimeout(() => canvas.isConnected && drawPet(canvas, pet, hat, attempt + 1), 100);
}
function inventoryWindow(s: Stats) {
  const inv = frame('w-item', 'Inventory');
  const tabs = node('div', '', 'tabs');
  tabs.setAttribute('role', 'tablist');
  tabNames.forEach((name, t) => {
    const count = s.items.filter((it) => it.slot > 0 && tabOf(it) === t + 1).length;
    const tab = button('', () => {
      bagTab = t + 1;
      refreshWindows('items');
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
  slots.dataset.scroll = 'slots';
  for (let n = 1; n <= size; n++) {
    const there = s.items.find((it) => it.slot === n && tabOf(it) === bagTab);
    const c = cell(there);
    dropOnto(c, there, n);
    slots.append(c);
  }
  info = node('div', '', 'info');
  describe(undefined);
  const foot = node('footer');
  const drop = button('Drop', dropMesos, 'cb blue small drop-meso');
  drop.title = 'Drop mesos on the ground';
  foot.append(
    node('i', '', 'coin'),
    node('output', s.meso.toLocaleString(), 'box wide'),
    node('b', 'Mesos'),
    drop,
  );
  inv.append(tabs, slots, info, foot);
  return inv;
}
const statKeys = ['str', 'dex', 'int', 'luk', 'maxHp', 'maxMp'] as const;
// The character stat window: a portrait card, gauges and ability tiles. It
// follows the client's pink and green labels at twice the client's size.
let statDetail = false;
function statWindow(s: Stats) {
  const w = frame('w-stat', 'Character Stat');
  const raise = (key: (typeof statKeys)[number], name: string, capped: boolean, gain?: string) => {
    const up = button('', () => send({ type: 'stat', key }), 'up');
    up.setAttribute('aria-label', 'Raise ' + name);
    up.title = !s.ap
      ? 'No ability points'
      : capped
        ? name + ' is at its limit'
        : 'Spend 1 AP on ' + name + (gain ? ' (' + gain + ')' : '');
    up.disabled = !s.ap || capped;
    return up;
  };
  const card = node('div', '', 'card');
  const face = node('canvas');
  face.width = 240;
  face.height = 240;
  if (looks) drawPortrait(face, looks);
  const who = node('div', '', 'who');
  const level = node('span', '', 'lv');
  level.append(node('small', 'Lv.'), String(s.level));
  who.append(node('b', s.name, 'name'), node('span', jobs[s.job] ?? 'Job ' + s.job, 'job'), level);
  const facts = node('dl');
  for (const [k, v] of [
    ['Guild', crowd?.guild?.name ?? '-'],
    ['Fame', String(s.fame)],
  ])
    facts.append(node('dt', k), node('dd', v));
  who.append(facts);
  card.append(face, who);
  const gauges = node('div', '', 'gauges');
  const range = ([lo, hi]: [number, number], what: string) =>
    (lo === hi ? '+' + lo : `+${lo}–${hi}`) + ' ' + what;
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
    if (key)
      g.append(
        raise(
          key,
          'Max ' + label,
          max >= 30000,
          range(key === 'maxHp' ? s.detail.apHp : s.detail.apMp, 'Max ' + label),
        ),
      );
    gauges.append(g);
  };
  gauge('hp', 'HP', s.hp, s.maxHp, `${s.hp} / ${s.maxHp}`, 'maxHp');
  gauge('mp', 'MP', s.mp, s.maxMp, `${s.mp} / ${s.maxMp}`, 'maxMp');
  const pct = s.next > 0 ? ((s.exp / s.next) * 100).toFixed(2) : '0.00';
  gauge('exp', 'EXP', s.exp, s.next, `${s.exp} / ${s.next} (${pct}%)`);
  const tiles = node('div', '', 'abilities');
  for (const [key, name] of [
    ['str', 'STR'],
    ['dex', 'DEX'],
    ['int', 'INT'],
    ['luk', 'LUK'],
  ] as const) {
    const base = s[key],
      extra = s.bonus[key];
    const t = node('div', '', 'tile');
    // As in the game: the total, with the base and equipment's part beside it.
    const value = node('output', String(base + extra));
    if (extra) value.append(node('small', `(${base}${extra > 0 ? '+' : ''}${extra})`));
    t.append(node('b', name), value, raise(key, name, base >= 999));
    tiles.append(t);
  }
  const foot = node('footer');
  const more = button(
    statDetail ? 'Detail ◂' : 'Detail ▸',
    () => {
      statDetail = !statDetail;
      refreshWindows('stats');
    },
    'detail-toggle',
  );
  more.setAttribute('aria-expanded', String(statDetail));
  foot.append(
    node('b', 'Ability Point'),
    node('output', String(s.ap), 'box' + (s.ap ? ' lit' : '')),
    more,
  );
  w.append(card, gauges, node('h3', 'Abilities'), tiles, foot);
  if (statDetail) {
    const d = s.detail;
    const grid = node('dl', '', 'details');
    for (const [k, v] of [
      [
        'Attack',
        d.attack[1] ? `${d.attack[0].toLocaleString()} ~ ${d.attack[1].toLocaleString()}` : '-',
      ],
      ['Weapon Def.', String(d.weaponDefense)],
      ['Magic', String(d.magic)],
      ['Magic Def.', String(d.magicDefense)],
      ['Accuracy', String(d.accuracy)],
      ['Avoidability', String(d.avoid)],
      ['Speed', d.speed + '%'],
      ['Jump', d.jump + '%'],
    ]) {
      const row = node('div');
      row.append(node('dt', k), node('dd', v));
      grid.append(row);
    }
    w.append(grid);
  }
  return w;
}
/** The drawn hero, standing where a portrait's character would. */
function drawHero(canvas: HTMLCanvasElement, style: number, npc = false) {
  const c = canvas.getContext('2d')!,
    k = canvas.width / 44;
  c.setTransform(k, 0, 0, k, canvas.width / 2, canvas.height - 6 * k);
  c.imageSmoothingEnabled = false;
  hero(c, style, false, 0, 0, npc);
}
// Draw the player's standing look at twice the field size into a square canvas.
function drawPortrait(canvas: HTMLCanvasElement, me: Worn, attempt = 0) {
  const l = art.look(me.look);
  const c = canvas.getContext('2d')!;
  if (!art.available) return drawHero(canvas, me.style);
  if (l) {
    // 80 field units across, feet near the bottom whatever the aspect.
    const k = canvas.width / 80,
      h = canvas.height / k;
    c.setTransform(k, 0, 0, k, 0, 0);
    c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, 80, h);
    if (art.drawLook(c, l, l.stand, 0, 40, h - 6, true)) return;
  }
  if (attempt < 40) setTimeout(() => canvas.isConnected && drawPortrait(canvas, me, attempt + 1), 100);
}
const skillIcon = (id: number) =>
  `Skill/${String(Math.floor(id / 10000)).padStart(3, '0')}.img/skill/${String(id).padStart(7, '0')}/icon`;
/** The skill book showing: undefined follows the current job. */
let skillBook: number | undefined;
let skillBookJob = -1;
const bookTier = (book: number) =>
  book === 0
    ? 'Beginner'
    : book % 100 === 0
      ? '1st'
      : book % 10 === 0
        ? '2nd'
        : book % 10 === 1
          ? '3rd'
          : '4th';
function skillWindow(s: Stats) {
  const w = frame('w-skill', 'Skills');
  // As in the game, one book per job advancement, opening on the current job's.
  const books = [...new Set(s.skills.map((k) => Math.floor(k.id / 10000)))].sort((a, b) => a - b);
  if (skillBookJob !== s.job) {
    skillBookJob = s.job;
    skillBook = undefined;
  }
  const book = skillBook !== undefined && books.includes(skillBook) ? skillBook : (books.at(-1) ?? 0);
  const card = node('div', '', 'well job');
  const job = jobs[book] ?? jobs[s.job] ?? 'Job ' + s.job;
  card.append(node('span', job.slice(0, 1), 'crest'));
  const who = node('div');
  who.append(
    node('b', job),
    node('small', s.skills.length ? 'Drag a skill onto a key, or use Set key' : 'No skills yet'),
  );
  card.append(who);
  w.append(card);
  if (books.length > 1) {
    const tabs = node('div', '', 'tabs books');
    for (const b of books) {
      const t = button('', () => {
        skillBook = b;
        refreshWindows('skills');
      });
      t.append(node('b', bookTier(b)), node('small', jobs[b] ?? (b ? 'Job ' + b : 'Beginner')));
      t.setAttribute('aria-selected', String(b === book));
      tabs.append(t);
    }
    w.append(tabs);
  }
  const list = node('div', '', 'well skills');
  list.dataset.scroll = 'skills-' + book;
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
  for (const k of s.skills.filter((x) => Math.floor(x.id / 10000) === book)) {
    const r = node('div', '', 'skill');
    const binding: Binding = { t: 'skill', id: k.id };
    const keys = k.active && k.level ? boundKeys(binding) : [];
    r.classList.toggle('bound', keys.length > 0);
    r.classList.toggle('passive', !k.active);
    r.classList.toggle('unlearned', !k.level);
    r.classList.toggle('locked', !!k.locked);
    const icon = node('span', '', 'icon');
    icon.append(skillPicture(k.id));
    if (keys.length) icon.append(node('kbd', keys[0]));
    const text = node('div', '', 'text');
    const bar = node('i', '', 'bar');
    bar.style.setProperty('--fill', (k.max ? (k.level / k.max) * 100 : 0) + '%');
    text.append(
      node('b', k.name),
      bar,
      node(
        'small',
        k.locked ??
          `Lv. ${k.level} / ${k.max}${k.top ? ` (book to ${k.top})` : ''}${k.active ? '' : ' · passive'}`,
      ),
    );
    r.append(icon, text);
    attachSkillTip(
      r,
      () => {
        const now = stats?.skills.find((x) => x.id === k.id) ?? k;
        return {
          id: now.id,
          level: now.level,
          active: now.active,
          req: now.req?.map((q) => ({
            name: q.name,
            level: q.level,
            met: (stats?.skills.find((x) => x.id === q.id)?.level ?? 0) >= q.level,
          })),
        };
      },
      (id, into) => into.append(skillPicture(id)),
    );
    if (k.active && k.level) {
      carry(icon, binding);
      const waiting = pending && keyset.same(pending, binding);
      const set = button(
        waiting ? 'Press a key' : keys.length ? 'Key ' + keys[0] : 'Set key',
        () => bindNext(binding, k.name),
        'bind',
      );
      set.classList.toggle('waiting', !!waiting);
      set.setAttribute('aria-label', 'Choose a key for ' + k.name);
      r.append(set);
      r.ondblclick = () => send({ type: 'cast', id: k.id });
    }
    const up = button('', () => send({ type: 'learn', id: k.id }), 'up');
    up.setAttribute('aria-label', 'Raise ' + k.name);
    up.title =
      k.level >= k.max
        ? k.top
          ? 'Needs a mastery book'
          : 'Mastered'
        : k.locked
          ? k.locked
          : s.sp
            ? 'Spend 1 SP'
            : 'No skill points';
    up.disabled = !s.sp || k.level >= k.max || !!k.locked;
    r.append(up);
    list.append(r);
  }
  const foot = node('footer');
  foot.append(
    node('b', 'Skill points'),
    node('output', String(s.sp), 'box' + (s.sp ? ' lit' : '')),
    node('span', '', 'grow'),
    clientButton('Macros', () => openWindow('macros'), 'blue'),
  );
  w.append(list, foot);
  return w;
}
// The quest log: what is in progress with its goals, and what is open to start.
type QuestLog = Extract<Message, { type: 'quests' }>;
let questLog: QuestLog | undefined;

// ---- The Monster Carnival: its window, and the score bar over the field ----
let carnivalView: CarnivalView | undefined;
let carnivalTab = 0;
const sides = ['Red', 'Blue'] as const;
function carnival(view: CarnivalView | undefined) {
  const was = carnivalView;
  carnivalView = view;
  carnivalBar(view);
  if (view && !was) {
    signatures.set('carnival', signature('carnival'));
    desk.show('carnival', { build: () => carnivalWindow(), at: [0.98, 0.2] });
  } else if (!view && desk.has('carnival')) {
    quietClose = true;
    desk.close('carnival');
    quietClose = false;
  } else refreshWindows('carnival');
}
/** The OX Quiz's question, under the clock: O on the left is true, X on the right false. */
function quizCard(view: QuizView | undefined) {
  let card = document.getElementById('quiz-card');
  if (!view) return card?.remove();
  if (!card) {
    card = node('div');
    card.id = 'quiz-card';
    card.setAttribute('role', 'status');
    card.setAttribute('aria-live', 'polite');
    document.getElementById('clock')!.after(card);
  }
  const sides = node('div', '', 'sides');
  const o = node(
    'span',
    '',
    'o' + (view.answer === true ? ' right' : view.answer === false ? ' wrong' : ''),
  );
  o.append(node('b', 'O'), node('small', 'True · left'));
  const x = node(
    'span',
    '',
    'x' + (view.answer === false ? ' right' : view.answer === true ? ' wrong' : ''),
  );
  x.append(node('b', 'X'), node('small', 'False · right'));
  sides.append(o, x);
  card.replaceChildren(
    node('div', `Question ${view.number} of ${view.total}`, 'count'),
    node('p', view.text, 'text'),
    sides,
  );
}
/** Snowball's race: how far each team's ball has rolled, and its snowman's health. */
function snowballBar(view: SnowballView | undefined) {
  let bar = document.getElementById('coconut-bar');
  if (!view) return bar?.remove();
  if (!bar) {
    bar = node('div');
    bar.id = 'coconut-bar';
    bar.setAttribute('role', 'status');
    document.getElementById('clock')!.after(bar);
  }
  bar.replaceChildren(
    // The upper lane's team first, as the lanes stand on screen.
    ...[1, 0].map((i) => {
      const lane = view.lanes[i]!,
        team = view.names[i]!;
      const side = node('span', '', 'side ' + (i ? 'blue' : 'red') + (i === view.team ? ' mine' : ''));
      side.append(
        node('b', team),
        node('output', Math.floor((lane.step / view.max) * 100) + '%'),
        node('small', lane.man > 0 ? `snowman ${lane.man}%` : 'snowman down'),
      );
      return side;
    }),
  );
}
/** Coconut Harvest's score: the Maple team against the Story team, under the clock. */
function coconutBar(view: CoconutView | undefined) {
  let bar = document.getElementById('coconut-bar');
  if (!view) return bar?.remove();
  if (!bar) {
    bar = node('div');
    bar.id = 'coconut-bar';
    bar.setAttribute('role', 'status');
    document.getElementById('clock')!.after(bar);
  }
  bar.replaceChildren(
    ...(['Maple', 'Story'] as const).map((team, i) => {
      const side = node('span', '', 'side ' + (i ? 'blue' : 'red') + (i === view.team ? ' mine' : ''));
      side.append(node('b', team), node('output', String(view.scores[i])));
      return side;
    }),
  );
}
function carnivalBar(view: CarnivalView | undefined) {
  let bar = document.getElementById('carnival-bar');
  if (!view) return bar?.remove();
  if (!bar) {
    bar = node('div', '', '');
    bar.id = 'carnival-bar';
    bar.setAttribute('role', 'status');
    document.getElementById('clock')!.after(bar);
  }
  bar.replaceChildren(
    ...view.sides.map((s, i) => {
      const side = node(
        'span',
        '',
        'side ' + sides[i]!.toLowerCase() + (i === view.team ? ' mine' : ''),
      );
      side.append(node('b', sides[i]!), node('output', `${s.total} CP`));
      return side;
    }),
  );
  const mine = node('span', '', 'side you');
  mine.append(node('b', 'You'), node('output', `${view.cp} CP`));
  bar.append(mine);
  // A button to bring the window back after closing it.
  if (!desk.has('carnival'))
    bar.append(button('Carnival', () => carnival(carnivalView && { ...carnivalView }), 'gold'));
}
function carnivalWindow() {
  const v = carnivalView;
  const w = frame('w-carnival', 'Monster Carnival');
  if (!v) return w;
  const tabs = node('div', '', 'tabs');
  tabs.setAttribute('role', 'tablist');
  ['Summon', 'Curse', 'Guardian'].forEach((name, t) => {
    const tab = button(name, () => {
      carnivalTab = t;
      refreshWindows('carnival');
    });
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(carnivalTab === t));
    tabs.append(tab);
  });
  const head = node('div', '', 'well cp');
  head.append(
    node('b', `${sides[v.team] ?? ''} team · Room ${v.room}`),
    node('output', `${v.cp} CP to spend`, 'box'),
  );
  const list = node('div', '', 'well list');
  list.dataset.scroll = 'carnival';
  const rows =
    carnivalTab === 0
      ? v.mobs.map((m) => ({ name: m.name, cost: m.cost, about: '', done: false }))
      : carnivalTab === 1
        ? v.curses.map((c) => ({ ...c, done: false }))
        : v.guardians.map((g) => ({ ...g, done: g.placed }));
  rows.forEach((r, index) => {
    const row = node('div', '', 'offer');
    const text = node('div', '', 'what');
    text.append(node('b', r.name));
    if (r.about) text.append(node('small', r.about));
    const go = clientButton(r.done ? 'Placed' : `${r.cost} CP`, () =>
      send({ type: 'carnival', tab: carnivalTab, index }),
    );
    go.disabled = v.over || r.done || v.cp < r.cost;
    row.append(text, go);
    list.append(row);
  });
  const foot = node('footer');
  foot.append(
    node(
      'small',
      carnivalTab === 0
        ? `Sent ${v.sent[v.team] ?? 0} of ${v.mobMax} monsters`
        : carnivalTab === 2
          ? `Up to ${v.guardianMax} guardians`
          : 'Party curses take hold of each at 80%',
    ),
  );
  w.append(tabs, head, list, foot);
  return w;
}
let questTab: 'active' | 'open' = 'active';
function rewards(r: QuestLog['active'][number]['reward']) {
  const row = node('div', '', 'rewards');
  if (r.exp) row.append(node('span', r.exp.toLocaleString() + ' EXP', 'chip exp'));
  if (r.meso) row.append(node('span', r.meso.toLocaleString() + ' mesos', 'chip meso'));
  if (r.item) row.append(node('span', r.item, 'chip item'));
  return row;
}
function questWindow() {
  const w = frame('w-quest', 'Quests');
  const log = questLog;
  const tabs = node('div', '', 'tabs');
  tabs.setAttribute('role', 'tablist');
  for (const [key, name, n] of [
    ['active', 'In progress', log?.active.length ?? 0],
    ['open', 'Available', log?.open.length ?? 0],
  ] as const) {
    const t = button('', () => {
      questTab = key;
      refreshWindows('quests');
    });
    t.setAttribute('role', 'tab');
    t.setAttribute('aria-selected', String(questTab === key));
    t.append(name);
    if (n) t.append(node('small', String(n)));
    tabs.append(t);
  }
  const list = node('div', '', 'well quests');
  list.dataset.scroll = 'quests-' + questTab;
  const where = (npc: string, map: string) => node('small', npc + (map ? ' · ' + map : ''), 'where');
  if (questTab === 'active') {
    if (!log?.active.length) {
      const empty = node('div', '', 'empty');
      empty.append(
        node('b', 'No quests in progress'),
        node('p', 'Look for a gold ! over an NPC, or check the Available tab.'),
      );
      list.append(empty);
    }
    for (const q of log?.active ?? []) {
      const card = node('article', '', 'quest' + (q.ready ? ' ready' : ''));
      const head = node('div', '', 'head');
      head.append(node('b', q.title), node('span', q.ready ? 'Ready' : 'In progress', 'state'));
      card.append(head);
      if (q.text) card.append(node('p', q.text, 'story'));
      for (const g of q.goals) {
        const goal = node('div', '', 'goal' + (g.have >= g.need ? ' met' : ''));
        const bar = node('i', '', 'bar');
        bar.style.setProperty('--fill', (g.need ? (g.have / g.need) * 100 : 100) + '%');
        goal.append(node('span', g.text), node('output', g.have + ' / ' + g.need), bar);
        card.append(goal);
      }
      card.append(
        node(
          'p',
          (q.ready ? 'Report to ' : 'Then report to ') + q.npc + (q.where ? ' in ' + q.where : '') + '.',
          'to',
        ),
        rewards(q.reward),
      );
      list.append(card);
    }
  } else {
    if (!log?.open.length) {
      const empty = node('div', '', 'empty');
      empty.append(node('b', 'Nothing new right now'), node('p', 'More quests open as you level up.'));
      list.append(empty);
    }
    for (const q of log?.open ?? []) {
      const card = node('article', '', 'quest open');
      const head = node('div', '', 'head');
      head.append(node('b', q.title), node('span', 'Lv. ' + q.level, 'lv'));
      card.append(head);
      if (q.text) card.append(node('p', q.text, 'story'));
      card.append(where('Start with ' + q.npc, q.where), rewards(q.reward));
      list.append(card);
    }
  }
  const foot = node('footer');
  foot.append(node('b', 'Completed'), node('output', String(log?.done ?? 0), 'box'));
  w.append(tabs, list, foot);
  return w;
}
// The NPC chat box: portrait and name on the left, text and choices on the right.
function npcWindow(d: Extract<Message, { type: 'dialogue' }>) {
  const w = node('section', '', 'w w-npc');
  const side = node('div', '', 'portrait');
  const face = node('canvas');
  face.width = 240;
  face.height = 240;
  const template = d.npc ?? field?.npcs.find((n) => n.name === d.name)?.template;
  if (template) drawNpc(face, template);
  side.append(face, node('span', d.name, 'tag'));
  const text = node('div', '', 'text');
  text.append(rich(d.text));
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
// NPC text in the client's codes: #b blue, #r red, #d purple, #g green, #k
// plain, #e bold, #n normal, and #i<id># or #v<id># for an item's icon.
function rich(text: string) {
  const p = node('p');
  let color = '',
    bold = false;
  for (const part of text.split(/(#[bkrdgen]|#[iv]\d+#)/)) {
    if (!part) continue;
    const code = /^#([bkrdgen])$/.exec(part)?.[1];
    if (code) {
      if (code === 'e') bold = true;
      else if (code === 'n') bold = false;
      else color = code === 'k' ? '' : code;
      continue;
    }
    const icon = /^#[iv](\d+)#$/.exec(part)?.[1];
    if (icon) {
      const span = node('span', '', 'inline-icon');
      iconOf(Number(icon), span);
      p.append(span);
      continue;
    }
    const span = node('span', part);
    if (color) span.className = 'c-' + color;
    if (bold) span.classList.add('strong');
    p.append(span);
  }
  return p;
}
// Draw an NPC's standing frame at twice its size, feet on the portrait floor.
function drawNpc(canvas: HTMLCanvasElement, template: number, attempt = 0) {
  const frames = art.life('npc', template);
  const f = frames?.stand?.[0] ?? (frames && Object.values(frames)[0]?.[0]);
  const c = canvas.getContext('2d')!;
  if (!art.available) return drawHero(canvas, 3, true);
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
  box.replaceChildren(...keyset.dock.map((code) => keyCap(code, 'dock')));
  el('sb-quick').onclick = () => {
    box.hidden = !box.hidden;
    el('sb-quick').setAttribute('aria-pressed', String(!box.hidden));
  };
  el('sb-menu').onclick = menu;
  el<HTMLButtonElement>('sb-shop').disabled = false;
  el('sb-shop').onclick = () => openWindow('cash', true);
  el('sb-short').onclick = () => shortcutMenu();
  el('sb-key').onclick = () => openWindow('keys', true);
  if (stats) statusBar(stats);
}

function receive(msg: Message) {
  switch (msg.type) {
    case 'hello':
      // The server was updated while this page was open: get the page that goes with it.
      if (hello && hello.build !== msg.build) return reload();
      hello = msg;
      el('status').classList.add('online');
      el('server').textContent = msg.world + '  ·  Online';
      el('bt-register').hidden = !msg.register;
      welcomeBack();
      break;
    case 'ticket':
      ticket = msg.ticket;
      break;
    case 'expired':
      ticket = '';
      signInAgain();
      break;
    case 'error':
      pendingCreate = false;
      if (rejoin) {
        rejoin = undefined;
        offline(msg.text);
        break;
      }
      say(msg.text);
      break;
    case 'roster':
      signedIn = true;
      if (rejoin) {
        // Back after a lost game: straight in with the same character, if it is still there.
        const { id, channel: ch } = rejoin;
        rejoin = undefined;
        if (msg.characters.some((c) => c.id === id)) {
          roster = msg;
          channel = ch;
          send({ type: 'enter', id, channel });
          break;
        }
      }
      ticket = '';
      playing = undefined;
      predictor = scene.predictor = undefined;
      timers.set([], []);
      if (modal === 'offline') close();
      home.hidden = false;
      game.hidden = true;
      scene.stop();
      field = undefined;
      desk.closeAll();
      pending = undefined;
      reset();
      stats = undefined;
      roster = msg;
      el('log').replaceChildren();
      if (pendingCreate && msg.characters.length) {
        pendingCreate = false;
        send({ type: 'enter', id: msg.characters.at(-1)!.id, channel });
      } else {
        close();
        lobby.start();
        lobbyRoster();
      }
      break;
    case 'field':
      modal = '';
      close();
      home.hidden = true;
      game.hidden = false;
      lobby.stop();
      wire.reset();
      playing = { id: msg.self, channel: msg.channel - 1 };
      predictor = scene.predictor = new Predictor(
        msg.lines,
        msg.ladders,
        msg.walls.map(([x, y1, y2]) => ({ x, y1, y2 })),
        predictor?.last,
      );
      // Everyone arrives standing; a key still held walks on.
      direction = vertical = 0;
      el('toast').textContent = '';
      // Entering from the roster plays the client's game-in chime.
      if (!field) sfx('Game/GameIn');
      if (field?.self !== msg.self) {
        keymap.load(String(msg.self));
        macros.load(String(msg.self));
        keyVersion++;
        refreshDock();
      }
      field = msg;
      scene.open(msg);
      movement();
      el('place').textContent = msg.name;
      el('channel').textContent = hello!.world + ' · Channel ' + msg.channel;
      const touch = matchMedia('(pointer:coarse)').matches;
      if (msg.id === 180000000) say(touch ? 'Tap Talk to meet KIN.' : 'Talk to KIN on the right · E');
      if (msg.id === 40000)
        say(touch ? 'Move right and hold Attack.' : 'Move right · X to attack · Z to loot');
      break;
    case 'frame': {
      const frame = wire.expand(msg);
      if (msg.y) predictor?.correct(msg.y, performance.now());
      scene.update(frame);
      const me = frame.players.find((p) => p.id === field?.self);
      if (me && (me.act === 'dead') !== dead) {
        dead = me.act === 'dead';
        if (dead) sfx('Game/Tombstone');
      }
      if (me && looks?.look !== me.look) {
        looks = { look: me.look ?? '', style: me.style };
        refreshWindows();
      }
      break;
    }
    case 'stats':
      update(msg);
      // Fetch learned skills' art ahead, so a first cast already shows it.
      for (const k of msg.skills) if (k.level) scene.prepareSkill(k.id);
      break;
    case 'pickup':
      scene.pickup(msg.id, msg.by);
      if (msg.by === field?.self) sfx('Game/PickUpItem');
      break;
    case 'sound':
      sfx(msg.name);
      break;
    case 'music':
      music(msg.name);
      break;
    case 'clock':
      clock(msg.seconds);
      break;
    case 'npcs':
      if (field) field.npcs = msg.npcs;
      break;
    case 'stage':
      announce(msg.text ?? (msg.ok ? 'Stage clear!' : 'Not quite. Try again!'));
      break;
    case 'reactors':
      scene.setReactors(msg.list);
      break;
    case 'scrolled':
      scene.scrolled(msg.id, msg.success);
      break;
    case 'face':
      scene.express(msg.id, faces[msg.face - 1]!);
      break;
    case 'petSays':
      scene.petSays(msg.owner, msg.act, msg.text);
      break;
    case 'ship':
      scene.setShip(msg.docked);
      break;
    case 'profile':
      profileData = msg;
      signatures.set('profile', signature('profile'));
      if (desk.has('profile')) desk.refresh('profile');
      else desk.show('profile', { build: () => profileWindow(), at: [0.5, 0.3] });
      break;
    case 'summonHit':
      scene.pop(String(msg.damage), '#ffce49', msg.at);
      break;
    case 'pop':
      scene.pop(msg.text, msg.text === 'BLOCK' ? '#9fd8ff' : '#ffffff');
      break;
    case 'mob':
      scene.mobAction(msg);
      break;
    case 'strike':
      scene.strike(msg.id, msg.skill, msg.left, msg.targets);
      break;
    case 'notice':
      log(msg.text);
      if (dialog.open) say(msg.text);
      break;
    case 'timers':
      timers.set(msg.buffs, msg.cooldowns);
      break;
    case 'chat':
      if (msg.id !== undefined) scene.say(msg.id, msg.text);
      if (msg.channel === 'whispered') lastWhisper = msg.name;
      log(
        (msg.channel === 'whisper'
          ? 'To ' + msg.name
          : msg.channel === 'whispered'
            ? msg.name + ' whispers'
            : msg.channel
              ? chatNames[msg.channel] + ' · ' + msg.name
              : msg.name) +
          '  ›  ' +
          msg.text,
        msg.channel ? 'c-' + (msg.channel === 'whispered' ? 'whisper' : msg.channel) : '',
      );
      break;
    case 'dialogue':
      closeTrade();
      dialogue(msg);
      break;
    case 'search':
      found(msg);
      break;
    case 'settings':
      adminState.settings = msg;
      refreshWindows('admin');
      break;
    case 'moderation':
      adminState.mod = msg;
      refreshWindows('admin');
      break;
    case 'cash':
      // The catalogue comes only on opening; later answers keep it.
      cashData = { ...msg, tabs: msg.tabs ?? cashData?.tabs, catalog: msg.catalog ?? cashData?.catalog };
      refreshWindows('cash');
      break;
    case 'market':
      marketData = msg;
      refreshWindows('market');
      break;
    case 'kicked':
      kicked = msg.text;
      break;
    case 'megaphone':
      log(
        (msg.world && msg.channel ? `Ch. ${msg.channel} · ` : '') + msg.text,
        msg.world ? 'c-world' : 'c-mega',
      );
      if (msg.world) shout(msg.text, msg.channel);
      sfx('UI/DlgNotice');
      break;
    case 'weather':
      weather.start(msg.art, msg.float, msg.ms);
      weatherNote(msg.item, msg.text, msg.ms);
      break;
    case 'jukebox':
      if (msg.item) log(`${msg.name} played a congratulatory song.`, 'c-mega');
      break;
    case 'rocks':
      rocksView = msg;
      refreshWindows('special');
      break;
    case 'broadcast':
      log('Notice: ' + msg.text);
      announce(msg.text);
      sfx('UI/DlgNotice');
      break;
    case 'ticker':
      ticker(msg.text);
      break;
    case 'quests':
      questLog = msg;
      scene.marks = msg.marks;
      refreshWindows();
      break;
    case 'carnival':
      carnival(msg.view);
      break;
    case 'snowball':
      snowballBar(msg.view);
      scene.snowball(msg.view);
      break;
    case 'coconut':
      coconutBar(msg.view);
      scene.coconuts(msg.view?.nuts);
      break;
    case 'quiz':
      quizCard(msg.view);
      break;
    case 'community':
      community(msg);
      break;
    case 'board':
      board(msg);
      break;
    case 'guildRanking':
      ranking = msg.guilds;
      refreshWindows('guild');
      break;
    case 'shop':
      shopData = msg;
      openTrade('shop');
      break;
    case 'storage':
      vaultData = msg;
      openTrade('storage');
      break;
  }
}
// Use the original client's art when the server has its archive.
uiScale();
addEventListener('resize', uiScale);
// ---- The connection -------------------------------------------------------------
// A dropped connection is tried again by itself. The server keeps the player
// in the game for a while, and the ticket it gave picks that game up where it
// was; after that, or if the server restarted, the page signs in again and
// enters with the same character.
/** The last sign-in tried, kept only by this page while it is open. */
let credentials: Extract<Command, { type: 'login' }> | undefined;
let signedIn = false,
  ticket = '',
  playing: { id: number; channel: number } | undefined,
  /** The character to go straight back in with. */
  rejoin: { id: number; channel: number } | undefined;
let socket: WebSocket | undefined,
  lostAt = 0,
  attempts = 0;
const giveUp = 5 * 60000;
function connect() {
  const ws = (socket = new WebSocket(
    (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/play',
  ));
  ws.binaryType = 'arraybuffer';
  ws.onmessage = (e: MessageEvent<string | ArrayBuffer>) => {
    // Frames come as bytes, everything else as JSON.
    const msg =
      typeof e.data === 'string'
        ? ledger.read(JSON.parse(e.data) as Message)
        : wire.read(new Uint8Array(e.data as ArrayBuffer));
    record(msg);
    receive(msg);
  };
  ws.onclose = () => {
    el('status').classList.remove('online');
    if (kicked) return offline(kicked);
    lostAt ||= Date.now();
    if (Date.now() - lostAt > giveUp) return offline('The server cannot be reached.');
    keys.clear();
    direction = vertical = 0;
    if (signedIn && modal !== 'offline') {
      desk.closeAll();
      panel('Connection lost', 'offline', false);
      content.append(
        node('p', 'Reconnecting…'),
        button('Reload the page', () => location.reload(), 'link'),
      );
    } else if (!signedIn) el('server').textContent = 'Reconnecting…';
    // Soon at first, then every five seconds, not all at the same moment after a restart.
    const wait = Math.min(5000, 400 * 1.7 ** attempts++) * (0.8 + Math.random() * 0.4);
    setTimeout(connect, wait);
  };
}
/** The server answers again: take up what was lost. */
function welcomeBack() {
  lostAt = attempts = 0;
  try {
    // A guest whose page reloaded for an update goes back to the game too.
    const saved = sessionStorage.getItem('razzle.rejoin');
    sessionStorage.removeItem('razzle.rejoin');
    if (saved && !signedIn) {
      rejoin = JSON.parse(saved) as { id: number; channel: number };
      return quickPlay();
    }
  } catch {
    // Without storage they sign in themselves.
  }
  if (!signedIn) return;
  if (ticket) send({ type: 'resume', ticket });
  else signInAgain();
}
function signInAgain() {
  if (!credentials) return offline();
  rejoin = playing;
  send(credentials);
}
function reload() {
  try {
    if (guest && playing) sessionStorage.setItem('razzle.rejoin', JSON.stringify(playing));
  } catch {
    // Without storage they sign in themselves.
  }
  location.reload();
}
/** Say the game is over for this page, and why. */
function offline(why = 'Reconnect to return to your adventure.') {
  reset();
  scene.stop();
  signedIn = false;
  panel('Disconnected', 'offline', false);
  content.append(
    node('p', why),
    button('Reconnect', () => location.reload(), 'gold'),
  );
}
const timers = new Timers(
  el('timers'),
  el('quickslot'),
  (id, into) => {
    if (id < 0) return iconOf(-id, into);
    into.append(skillPicture(id));
  },
  (id) => send({ type: 'unbuff', id }),
);
connect();
// On a local server with the probe on, tests and tools can read and drive this page.
void startProbe({
  scene,
  send,
  connected: () => socket?.readyState === WebSocket.OPEN,
  game: () => ({ hello, roster, field, stats }),
});
function movement() {
  const next =
    keys.has('ArrowLeft') || keys.has('KeyA') ? -1 : keys.has('ArrowRight') || keys.has('KeyD') ? 1 : 0;
  if (next !== direction) {
    direction = next;
    move('walk', next);
  }
  // Up and down climb ladders and ropes from the client data.
  const climb =
    keys.has('ArrowUp') || keys.has('KeyW') ? -1 : keys.has('ArrowDown') || keys.has('KeyS') ? 1 : 0;
  if (climb !== vertical) {
    vertical = climb;
    move('climb', climb);
  }
}

// ---- Hotkeys -----------------------------------------------------------------
// Every key outside movement and the system keys runs its binding: an action,
// a window, a skill or an item. Bindings are dragged onto keys or set by
// pressing a key after "Set key".
let pending: Binding | undefined,
  pendingName = '',
  keyVersion = 0,
  dragging = false;
/** The key or palette entry picked in the Key setting window, waiting for its pair. */
let keyPick: { code?: string; binding?: Binding } = {};
const downward = () => keys.has('ArrowDown') || keys.has('KeyS');
function run(b: Binding) {
  switch (b.t) {
    case 'act':
      if (b.k === 'map') return toggleMap();
      return action(b.k === 'jump' && downward() ? 'drop' : b.k);
    case 'win':
      return openWindow(b.k, true);
    case 'skill':
      return send({ type: 'cast', id: b.id });
    case 'macro':
      return runMacro(b.n);
    case 'face':
      return send({ type: 'express', face: b.n });
    case 'item': {
      // Cash items that need a choice open their window, from the first stack.
      if (specialKind(b.id) || isScroll(b.id)) {
        const item = stats?.items.find((i) => i.id === b.id && i.slot > 0);
        return item ? useItem(item) : log('None left.');
      }
      return send({ type: 'use', id: b.id });
    }
  }
}
// The minimap folds away and remembers it.
const minimap = new Minimap(el<HTMLCanvasElement>('minimap'));
scene.minimap = minimap;
function toggleMap(show = el('where').classList.contains('nomap')) {
  el('where').classList.toggle('nomap', !show);
  try {
    localStorage.setItem('razzle.minimap', show ? '1' : '0');
  } catch {
    // The choice lasts for this visit.
  }
}
try {
  if (localStorage.getItem('razzle.minimap') === '0') toggleMap(false);
} catch {
  // Storage is unavailable; keep the map showing.
}
el('where').onclick = () => toggleMap();
function boundKeys(b: Binding) {
  return [...new Set(keymap.keysFor((x) => keyset.same(x, b)).map(keyset.label))];
}
function nameOf(b: Binding) {
  switch (b.t) {
    case 'act':
      return keyset.actNames[b.k];
    case 'win':
      return keyset.winNames[b.k];
    case 'skill':
      return stats?.skills.find((k) => k.id === b.id)?.name ?? 'Skill';
    case 'item':
      return stats?.items.find((i) => i.id === b.id)?.name ?? b.name ?? 'Item ' + b.id;
    case 'macro':
      return macroName(b.n);
    case 'face':
      return faceName(b.n);
  }
}
const faceName = (n: number) => faces[n - 1]!.replace(/^./, (l) => l.toUpperCase());
function bound() {
  keyVersion++;
  refreshDock();
  refreshWindows();
}
function bind(code: string, b: Binding | undefined) {
  if (code in keyset.fixed)
    return say(keyset.label(code) + ' is kept for ' + (keyset.fixed[code] || 'the game') + '.');
  keymap.set(code, b);
  if (b) say(nameOf(b) + ' → ' + keyset.label(code));
  bound();
}
/** Wait for the next key press and bind it. */
function bindNext(b: Binding, name: string) {
  pending = b;
  pendingName = name;
  say('Press a key for ' + name + ' · Esc to cancel');
  refreshWindows();
}
// Drag and drop between inventory, skills, quick slots and key caps.
const dragType = 'application/x-razzle-binding';
function carry(source: HTMLElement, b: Binding, from?: string) {
  source.draggable = true;
  source.ondragstart = (e) => {
    dragging = true;
    e.dataTransfer!.setData(dragType, JSON.stringify({ b, from }));
    e.dataTransfer!.effectAllowed = from ? 'move' : 'link';
    document.body.classList.add('binding');
  };
  source.ondragend = (e) => {
    dragging = false;
    document.body.classList.remove('binding');
    // A binding dragged off its key and dropped nowhere is cleared.
    if (from && e.dataTransfer!.dropEffect === 'none') bind(from, undefined);
    else refreshWindows();
  };
}
function target(cap: HTMLElement, code: string) {
  cap.ondragover = (e) => {
    if (!e.dataTransfer!.types.includes(dragType)) return;
    e.preventDefault();
    cap.classList.add('over');
  };
  cap.ondragleave = () => cap.classList.remove('over');
  cap.ondrop = (e) => {
    cap.classList.remove('over');
    const data = e.dataTransfer!.getData(dragType);
    if (!data) return;
    e.preventDefault();
    const { b, from } = JSON.parse(data) as { b: Binding; from?: string };
    if (from === code) return;
    if (from) {
      // Moving a binding swaps it with whatever the key held.
      const there = keymap.get(code);
      if (!(from in keyset.fixed)) keymap.set(from, there);
    }
    bind(code, b);
  };
}
const shortWin: Partial<Record<WinKey, string>> = { equip: 'Equip', keys: 'Keys' };
/** The picture for a binding: an item or skill icon, or a short label. */
function face(b: Binding | undefined, into: HTMLElement) {
  if (!b) return;
  if (b.t === 'item') {
    iconOf(b.id, into);
    const n =
      stats?.items.filter((i) => i.id === b.id && i.slot > 0).reduce((t, i) => t + i.quantity, 0) ?? 0;
    into.append(node('span', String(n), 'qty'));
    into.classList.toggle('out', !n);
  } else if (b.t === 'skill') into.append(skillPicture(b.id));
  else if (b.t === 'macro') macroFace(b.n, into);
  else if (b.t === 'face') faceFace(b.n, into);
  else
    into.append(
      node('em', b.t === 'act' ? keyset.actNames[b.k] : (shortWin[b.k] ?? keyset.winNames[b.k])),
    );
}
/** Your own face pulling an expression, for its key. */
function faceFace(n: number, into: HTMLElement) {
  const sprite = looks?.look && art.faces(looks.look)?.[faces[n - 1]!]?.[0];
  if (!sprite) return into.append(node('em', faceName(n)));
  const img = node('img', '', 'expression');
  img.src = pngPath(sprite.src);
  img.alt = '';
  img.draggable = false;
  into.append(img);
}
/** A key cap: shows and runs its binding, takes drops, and drags its binding away. */
function keyCap(code: string, where: 'dock' | 'board') {
  const b = keymap.get(code);
  const cap = button('', () => {
    if (where === 'board') return pickKey(code);
    const now = keymap.get(code);
    if (now) run(now);
  });
  cap.dataset.key = code;
  if (b?.t === 'skill') cap.dataset.skill = String(b.id);
  cap.className = 'cap' + (b ? '' : ' empty') + (code in keyset.fixed ? ' fixed' : '');
  cap.classList.toggle('picked', keyPick.code === code);
  const label = keyset.label(code);
  cap.title = b
    ? `${nameOf(b)} (${label})`
    : code in keyset.fixed
      ? `${label}: ${keyset.fixed[code]}`
      : `${label}: empty`;
  cap.setAttribute('aria-label', cap.title);
  face(b, cap);
  if (!b && code in keyset.fixed && where === 'board') cap.append(node('em', keyset.fixed[code]!));
  cap.append(node('kbd', label));
  if (code === 'Space') cap.classList.add('wide');
  if (!(code in keyset.fixed)) {
    target(cap, code);
    if (b) carry(cap, b, code);
    cap.oncontextmenu = (e) => {
      e.preventDefault();
      if (keymap.get(code)) bind(code, undefined);
    };
  }
  return cap;
}
function refreshDock() {
  const box = el('quickslot');
  if (!box.childElementCount) return;
  box.replaceChildren(...keyset.dock.map((code) => keyCap(code, 'dock')));
  timers.draw();
}
function pickKey(code: string) {
  if (code in keyset.fixed) return say(keyset.label(code) + ' is kept for ' + keyset.fixed[code] + '.');
  if (keyPick.binding) {
    bind(code, keyPick.binding);
    keyPick = {};
  } else keyPick = keyPick.code === code ? {} : { code };
  refreshWindows('keys');
}
function pickBinding(b: Binding) {
  if (keyPick.code) {
    bind(keyPick.code, b);
    keyPick = {};
  } else keyPick = keyPick.binding && keyset.same(keyPick.binding, b) ? {} : { binding: b };
  refreshWindows('keys');
}
// The Key setting window: a keyboard of caps over a palette of everything
// that can be bound. Drag between them, or click one and then the other.
function keyWindow(s: Stats) {
  const w = frame('w-keys', 'Key setting');
  const board = node('div', '', 'board');
  for (const row of keyset.layout) {
    const r = node('div', '', 'row');
    r.append(...row.map((code) => keyCap(code, 'board')));
    board.append(r);
  }
  const palette = node('div', '', 'palette');
  palette.dataset.scroll = 'palette';
  const group = (title: string, entries: [Binding, string, (into: HTMLElement) => void][]) => {
    if (!entries.length) return;
    const g = node('div', '', 'group');
    g.append(node('h3', title));
    const list = node('div', '', 'chips');
    for (const [b, name, draw] of entries) {
      const chip = button('', () => pickBinding(b), 'chip');
      chip.classList.toggle('picked', !!keyPick.binding && keyset.same(keyPick.binding, b));
      chip.classList.toggle('used', boundKeys(b).length > 0);
      const pic = node('span', '', 'pic');
      draw(pic);
      chip.append(pic, node('span', name, 'name'));
      const keys = boundKeys(b);
      if (keys.length) chip.append(node('kbd', keys.join(' ')));
      chip.title = name + (keys.length ? ' · ' + keys.join(', ') : ' · not bound');
      carry(chip, b);
      list.append(chip);
    }
    g.append(list);
    palette.append(g);
  };
  const label = (text: string) => (into: HTMLElement) => into.append(node('em', text));
  group(
    'Actions',
    (Object.keys(keyset.actNames) as keyset.ActKey[]).map((k) => [
      { t: 'act', k },
      keyset.actNames[k],
      label(keyset.actNames[k].slice(0, 2)),
    ]),
  );
  group(
    'Windows',
    (Object.keys(keyset.winNames) as WinKey[])
      .filter((k) => k !== 'admin' || s.admin)
      .map((k) => [{ t: 'win', k }, keyset.winNames[k], label(keyset.winNames[k].slice(0, 2))]),
  );
  const seen = new Set<number>();
  group(
    'Items',
    s.items
      .filter((i) => i.slot > 0 && tabOf(i) === 2 && !seen.has(i.id) && seen.add(i.id))
      .map((i) => [
        { t: 'item', id: i.id, name: i.name },
        i.name,
        (into: HTMLElement) => iconOf(i.id, into),
      ]),
  );
  group(
    'Skills',
    s.skills
      .filter((k) => k.active && k.level)
      .map((k) => [
        { t: 'skill', id: k.id },
        k.name,
        (into: HTMLElement) => into.append(skillPicture(k.id)),
      ]),
  );
  group(
    'Macros',
    macros.list.flatMap((m, n) =>
      m.skills.length
        ? [
            [
              { t: 'macro', n } as Binding,
              macroName(n),
              (into: HTMLElement) => macroFace(n, into),
            ] as const,
          ]
        : [],
    ) as [Binding, string, (into: HTMLElement) => void][],
  );
  group(
    'Expressions',
    faces.flatMap((_, i) => {
      const n = i + 1;
      if (n > freeFaces && !s.items.some((it) => faceOf(it.id) === n)) return [];
      return [[{ t: 'face', n } as Binding, faceName(n), (into: HTMLElement) => faceFace(n, into)]] as [
        Binding,
        string,
        (into: HTMLElement) => void,
      ][];
    }),
  );
  const foot = node('footer');
  const picked = keyPick.code
    ? keyset.label(keyPick.code) +
      ': ' +
      (keymap.get(keyPick.code) ? nameOf(keymap.get(keyPick.code)!) : 'empty') +
      ' · pick something for it'
    : keyPick.binding
      ? nameOf(keyPick.binding) + ' · now click a key'
      : 'Drag onto a key, or click a key and then an entry. Right-click a key to clear it.';
  foot.append(node('b', picked, 'hint'));
  if (keyPick.code && keymap.get(keyPick.code))
    foot.append(
      clientButton(
        'Clear',
        () => {
          bind(keyPick.code!, undefined);
          keyPick = {};
          refreshWindows('keys');
        },
        'blue',
      ),
    );
  foot.append(
    clientButton(
      'Defaults',
      () => {
        keymap.reset();
        keyPick = {};
        say('Keys reset to the defaults.');
        bound();
      },
      'green',
    ),
  );
  w.append(board, palette, foot);
  return w;
}
// ---- Shops and storage ----------------------------------------------------------
// Both open beside the inventory: what the NPC offers or keeps on the left,
// your own items on the right. Closing the window ends the conversation.
type ShopMsg = Extract<Message, { type: 'shop' }>;
type VaultMsg = Extract<Message, { type: 'storage' }>;
let shopData: ShopMsg | undefined,
  vaultData: VaultMsg | undefined,
  tradeTab = 2,
  quietClose = false;
desk.onClose = (kind) => {
  if ((kind === 'shop' || kind === 'storage') && !quietClose) action('cancel');
  if (kind === 'trade' && !quietClose && crowd?.trade) send({ type: 'trade', op: 'cancel' });
  if (kind === 'messenger' && !quietClose && crowd?.messenger) send({ type: 'messenger', op: 'leave' });
  if (kind === 'game') {
    if (gameNaming !== undefined && !crowd?.game) gameNaming = undefined;
    if (!quietClose && crowd?.game) send({ type: 'game', op: 'leave' });
  }
  if (kind === 'stall') {
    naming = false;
    if (!quietClose && crowd?.stall) send({ type: 'stall', op: 'close' });
  }
};
function openTrade(kind: 'shop' | 'storage') {
  closeTrade(kind);
  const first = !desk.has(kind);
  signatures.set(kind, signature(kind));
  desk.show(kind, {
    build: () => (kind === 'shop' ? shopWindow(stats!) : storageWindow(stats!)),
    at: [0.3, 0.2],
  });
  if (first) sfx('UI/DlgNotice');
}
/** Close shop and storage windows without ending a conversation the server already moved past. */
function closeTrade(except = '') {
  quietClose = true;
  for (const k of ['shop', 'storage']) if (k !== except) desk.close(k);
  quietClose = false;
}
function mesos(n: number) {
  const b = node('span', '', 'price');
  b.append(node('i', '', 'coin'), n.toLocaleString());
  return b;
}
function qtyBox(max: number, label: string) {
  const n = node('input');
  n.type = 'number';
  n.min = '1';
  n.max = String(Math.max(1, max));
  n.value = '1';
  n.setAttribute('aria-label', label);
  n.onfocus = () => n.select();
  return n;
}
function tradeTabs() {
  const tabs = node('div', '', 'tabs');
  tabNames.slice(0, 4).forEach((name, t) => {
    const b = button(name, () => {
      tradeTab = t + 1;
      refreshWindows('shop', 'storage', 'market');
    });
    b.setAttribute('aria-selected', String(tradeTab === t + 1));
    tabs.append(b);
  });
  return tabs;
}
function tradeRow(id: number, name: string, note: HTMLElement | string, ...actions: HTMLElement[]) {
  const r = node('div', '', 'trow');
  const pic = node('span', '', 'pic');
  iconOf(id, pic);
  pic.tabIndex = 0;
  attachTip(pic, { id, name }, () => stats, iconOf);
  const text = node('div', '', 'text');
  text.append(node('b', name), typeof note === 'string' ? node('small', note) : note);
  r.append(pic, text, ...actions);
  return r;
}
function mine(s: Stats) {
  return s.items
    .filter((item) => item.slot > 0 && tabOf(item) === tradeTab)
    .sort((a, b) => a.slot - b.slot);
}
function shopWindow(s: Stats) {
  const shop = shopData!;
  const w = frame('w-trade', shop.name);
  const cols = node('div', '', 'cols');
  const buy = node('div', '', 'well list');
  buy.dataset.scroll = 'buy';
  for (const o of shop.offers) {
    const n = qtyBox(o.stack, 'How many ' + o.name);
    const go = clientButton('Buy', () =>
      send({ type: 'buy', index: o.index, quantity: Number(n.value) || 1 }),
    );
    const note = node('small');
    note.append(mesos(o.price), o.stack > 1 ? ' each' : '');
    n.oninput = () => {
      go.disabled = (Number(n.value) || 1) * o.price > s.meso;
      go.title = ((Number(n.value) || 1) * o.price).toLocaleString() + ' mesos';
    };
    n.onkeydown = (e) => {
      if (e.key === 'Enter') go.click();
    };
    go.disabled = o.price > s.meso;
    buy.append(tradeRow(o.id, o.name, note, ...(o.stack > 1 ? [n] : []), go));
  }
  if (!shop.offers.length) buy.append(node('p', 'Nothing for sale today.', 'hint'));
  const sell = node('div', '', 'well list');
  sell.dataset.scroll = 'sell';
  for (const item of mine(s)) {
    const note = node('small');
    if (item.price)
      note.append(mesos(item.price), item.quantity > 1 ? ' each · × ' + item.quantity : '');
    else note.append("Won't buy");
    const actions: HTMLElement[] = [];
    const refill = shop.recharge.find((r) => r.id === item.id);
    if (refill && item.quantity < refill.full) {
      const cost = Math.ceil(refill.rate * (refill.full - item.quantity));
      const go = clientButton('Refill', () => send({ type: 'recharge', uid: item.uid }), 'green');
      go.title = `Back to ${refill.full.toLocaleString()} for ${cost.toLocaleString()} mesos`;
      go.disabled = cost > s.meso;
      actions.push(go);
    }
    if (item.price) {
      const n = qtyBox(item.quantity, 'How many ' + item.name);
      n.value = String(item.quantity);
      const go = clientButton(
        'Sell',
        () => send({ type: 'sell', uid: item.uid, quantity: Number(n.value) || 1 }),
        'blue',
      );
      n.onkeydown = (e) => {
        if (e.key === 'Enter') go.click();
      };
      if (item.quantity > 1) actions.push(n);
      actions.push(go);
    }
    sell.append(tradeRow(item.id, item.name, note, ...actions));
  }
  if (!sell.childElementCount) sell.append(node('p', 'Nothing in this tab.', 'hint'));
  const left = node('section');
  left.append(node('h3', 'For sale'), buy);
  const right = node('section');
  right.append(node('h3', 'Your items'), tradeTabs(), sell);
  cols.append(left, right);
  const foot = node('footer');
  foot.append(
    node('i', '', 'coin'),
    node('output', s.meso.toLocaleString(), 'box wide'),
    node('b', 'Mesos'),
  );
  w.append(cols, foot);
  return w;
}
function storageWindow(s: Stats) {
  const v = vaultData!;
  const w = frame('w-trade', v.name + ' · Storage');
  const cols = node('div', '', 'cols');
  const kept = node('div', '', 'well list');
  kept.dataset.scroll = 'kept';
  v.items.forEach((item) => {
    kept.append(
      tradeRow(
        item.id,
        item.name,
        item.quantity > 1 ? '× ' + item.quantity : '',
        clientButton('Take', () => send({ type: 'vault', op: 'take', uid: item.uid }), 'blue'),
      ),
    );
  });
  if (!v.items.length) kept.append(node('p', 'Your storage is empty.', 'hint'));
  const bag = node('div', '', 'well list');
  bag.dataset.scroll = 'bag';
  const full = v.items.length >= v.slots;
  for (const item of mine(s)) {
    const n = qtyBox(item.quantity, 'How many ' + item.name);
    n.value = String(item.quantity);
    const go = clientButton('Store', () =>
      send({ type: 'vault', op: 'put', uid: item.uid, quantity: Number(n.value) || 1 }),
    );
    go.disabled = full || s.meso < v.fee;
    go.title = full ? 'Storage is full' : v.fee ? 'Costs ' + v.fee + ' mesos' : '';
    bag.append(
      tradeRow(
        item.id,
        item.name,
        item.quantity > 1 ? '× ' + item.quantity : '',
        ...(item.quantity > 1 ? [n] : []),
        go,
      ),
    );
  }
  if (!bag.childElementCount) bag.append(node('p', 'Nothing in this tab.', 'hint'));
  const left = node('section');
  left.append(node('h3', `In storage · ${v.items.length} / ${v.slots}`), kept);
  const right = node('section');
  right.append(
    node('h3', v.fee ? `Your items · ${v.fee} mesos to store` : 'Your items'),
    tradeTabs(),
    bag,
  );
  cols.append(left, right);
  // Mesos move both ways from one box: Store from your purse, Take from storage.
  const foot = node('footer', '', 'meso-move');
  const amount = node('input');
  amount.type = 'number';
  amount.min = '1';
  amount.placeholder = 'Mesos';
  amount.setAttribute('aria-label', 'Mesos to move');
  const kept$ = node('div', '', 'purse');
  kept$.append(node('small', 'Storage'), mesos(v.meso));
  const mine$ = node('div', '', 'purse');
  mine$.append(node('small', 'Carrying'), mesos(s.meso));
  foot.append(
    kept$,
    amount,
    clientButton(
      'Store',
      () => send({ type: 'vault', op: 'meso', amount: -Math.abs(Number(amount.value) || 0) }),
      'orange',
    ),
    clientButton(
      'Take',
      () => send({ type: 'vault', op: 'meso', amount: Math.abs(Number(amount.value) || 0) }),
      'blue',
    ),
    mine$,
  );
  w.append(cols, foot);
  return w;
}

// ---- Friends: party, buddies and players nearby, plus trading --------------------
let crowd: Community | undefined;
let friendsTab: 'party' | 'buddies' | 'nearby' = 'party';
function community(msg: Community) {
  const before = crowd;
  crowd = msg;
  invites();
  // The trade window follows the trade: open while one is under way, gone after.
  const t = msg.trade;
  if (t && t.state !== 'invited') {
    if (!desk.has('trade')) {
      signatures.set('trade', signature('trade'));
      desk.show('trade', { build: () => swapWindow(stats!), at: [0.35, 0.25] });
      sfx('UI/DlgNotice');
    }
  } else if (desk.has('trade')) {
    quietClose = true;
    desk.close('trade');
    quietClose = false;
  }
  // The messenger opens when you join a chat, and says what is new while it is closed.
  if (msg.messenger && !before?.messenger && !desk.has('messenger')) openWindow('messenger');
  else if (!msg.messenger && before?.messenger && desk.has('messenger')) {
    quietClose = true;
    desk.close('messenger');
    quietClose = false;
  }
  for (const line of msg.messenger?.lines.slice(before?.messenger?.lines.length ?? 0) ?? [])
    if (!desk.has('messenger') && !line.startsWith(stats?.name + ' : ')) log('Messenger · ' + line);
  // The game window follows the room you sit in.
  if (msg.game) {
    gameNaming = undefined;
    if (!desk.has('game')) {
      signatures.set('game', signature('game'));
      desk.show('game', { build: () => gameWindow(), at: [0.5, 0.3] });
    }
    const g = msg.game,
      was = before?.game;
    if (g.playing && !was?.playing) sfx('UI/DlgNotice');
    if (g.result && g.result !== was?.result && was?.playing)
      sfx(g.result === 'won' ? 'Game/LevelUp' : 'UI/DlgNotice');
  } else if (desk.has('game') && gameNaming === undefined) {
    quietClose = true;
    desk.close('game');
    quietClose = false;
  }
  // The stall window follows the stall you run or visit.
  if (msg.stall) {
    naming = false;
    if (!desk.has('stall')) {
      signatures.set('stall', signature('stall'));
      desk.show('stall', { build: () => stallWindow(stats!), at: [0.3, 0.22] });
    }
  } else if (desk.has('stall') && !naming) {
    quietClose = true;
    desk.close('stall');
    quietClose = false;
  }
  if (before?.party && !msg.party) log('You left the party.');
  if (!before?.party && msg.party && msg.party.members.length > 1) log('You joined a party.');
  // Leaving or losing the guild closes its board and forgets the emblem draft.
  if (before?.guild && !msg.guild) {
    draft = undefined;
    boardData = undefined;
    if (desk.has('board')) desk.close('board');
  }
  if (msg.guild?.emblem && JSON.stringify(msg.guild.emblem) !== JSON.stringify(before?.guild?.emblem))
    draft = undefined;
  refreshWindows();
}
const jobName = (job: number) => jobs[job] ?? 'Adventurer';
/** Cards over the field for a party or trade invitation, with yes and no. */
let inviteKey = '';
function invites() {
  const box = el('invites');
  // Rebuilt only when they change, so a click in progress is not lost.
  const key = JSON.stringify([
    crowd?.invite,
    crowd?.guildInvite,
    crowd?.trade?.state === 'invited' && crowd.trade.theirs?.name,
    crowd?.messengerInvite?.from,
  ]);
  if (key === inviteKey) return;
  inviteKey = key;
  box.replaceChildren();
  const card = (text: string, yes: string, onYes: () => void, onNo: () => void) => {
    const c = node('div', '', 'invite');
    const row = node('div', '', 'row');
    row.append(clientButton(yes, onYes, 'orange'), clientButton('No thanks', onNo, 'blue'));
    c.append(node('p', text), row);
    box.append(c);
  };
  if (crowd?.invite)
    card(
      crowd.invite.from + ' invited you to a party.',
      'Join',
      () => send({ type: 'party', op: 'accept' }),
      () => send({ type: 'party', op: 'decline' }),
    );
  if (crowd?.guildInvite)
    card(
      `${crowd.guildInvite.from} invited you to the guild ${crowd.guildInvite.guild}.`,
      'Join',
      () => send({ type: 'guild', op: 'accept' }),
      () => send({ type: 'guild', op: 'decline' }),
    );
  if (crowd?.messengerInvite)
    card(
      crowd.messengerInvite.from + ' invited you to chat in the messenger.',
      'Chat',
      () => send({ type: 'messenger', op: 'accept' }),
      () => send({ type: 'messenger', op: 'decline' }),
    );
  if (crowd?.trade?.state === 'invited')
    card(
      (crowd.trade.theirs?.name ?? 'Someone') + ' wants to trade.',
      'Trade',
      () => send({ type: 'trade', op: 'accept' }),
      () => send({ type: 'trade', op: 'decline' }),
    );
  box.hidden = !box.childElementCount;
}
/** A name box with a button, for inviting or adding someone by name. */
function nameForm(label: string, go: string, act: (name: string) => void, max = 12) {
  const f = node('form', '', 'byname');
  const input = node('input');
  input.maxLength = max;
  input.placeholder = label;
  input.setAttribute('aria-label', label);
  f.append(
    input,
    clientButton(go, () => f.requestSubmit(), 'orange'),
  );
  f.onsubmit = (e) => {
    e.preventDefault();
    if (input.value.trim()) act(input.value.trim());
    input.value = '';
  };
  return f;
}
function person(name: string, sub: string, ...actions: HTMLElement[]) {
  const r = node('div', '', 'person');
  const text = node('div', '', 'text');
  text.append(node('b', name), node('small', sub));
  r.append(node('i', name.slice(0, 1).toUpperCase(), 'face'), text, ...actions);
  return r;
}
function friendsWindow() {
  const w = frame('w-friends', 'Friends');
  const c = crowd;
  const tabs = node('div', '', 'tabs');
  tabs.setAttribute('role', 'tablist');
  const pending = c?.buddies.filter((b) => b.pending === 'in').length ?? 0;
  for (const [key, name, n] of [
    ['party', 'Party', c?.party?.members.length ?? 0],
    ['buddies', 'Buddies', pending || (c?.buddies.filter((b) => b.online).length ?? 0)],
    ['nearby', 'Nearby', c?.nearby.length ?? 0],
  ] as const) {
    const t = button('', () => {
      friendsTab = key;
      refreshWindows('friends');
    });
    t.setAttribute('role', 'tab');
    t.setAttribute('aria-selected', String(friendsTab === key));
    t.append(name);
    if (n) t.append(node('small', String(n), key === 'buddies' && pending ? 'alert' : ''));
    tabs.append(t);
  }
  const list = node('div', '', 'well people');
  list.dataset.scroll = 'friends-' + friendsTab;
  const empty = (title: string, text: string) => {
    const e = node('div', '', 'empty');
    e.append(node('b', title), node('p', text));
    list.append(e);
  };
  const foot = node('footer');
  const self = field?.self;
  if (friendsTab === 'party') {
    const party = c?.party;
    const lead = !!party && party.leader === self;
    if (!party) {
      empty('Not in a party', 'Invite someone by name, or from the Nearby tab, to start one.');
    }
    for (const m of party?.members ?? []) {
      const sub = m.online
        ? `Lv. ${m.level} ${jobName(m.job)} · ${m.here ? 'Here' : m.map + ' · Ch. ' + m.channel}`
        : 'Offline';
      const row = person(
        m.name,
        sub,
        ...(lead && m.id !== self
          ? [clientButton('Kick', () => send({ type: 'party', op: 'kick', id: m.id }), 'blue')]
          : []),
      );
      row.classList.toggle('off', !m.online);
      if (m.id === party!.leader) row.querySelector('b')!.append(node('span', 'Leader', 'tag'));
      if (m.hp !== undefined && m.maxHp) {
        const bar = node('i', '', 'hp');
        bar.style.setProperty('--fill', (m.hp / m.maxHp) * 100 + '%');
        row.querySelector('.text')!.append(bar);
      }
      list.append(row);
    }
    foot.append(
      nameForm('Invite by name', 'Invite', (name) => send({ type: 'party', op: 'invite', name })),
    );
    if (party) foot.append(clientButton('Leave', () => send({ type: 'party', op: 'leave' }), 'blue'));
    else foot.append(clientButton('Create', () => send({ type: 'party', op: 'create' }), 'blue'));
  } else if (friendsTab === 'buddies') {
    if (!c?.buddies.length)
      empty('No buddies yet', 'Add a friend by name; they accept from their own list.');
    const order = [...(c?.buddies ?? [])].sort(
      (a, b) => +(b.pending === 'in') - +(a.pending === 'in') || +b.online - +a.online,
    );
    for (const b of order) {
      const sub =
        b.pending === 'in'
          ? 'Wants to be your buddy'
          : b.pending === 'out'
            ? 'Request sent'
            : b.online
              ? 'Online · Ch. ' + b.channel
              : 'Offline';
      const actions =
        b.pending === 'in'
          ? [
              clientButton('Accept', () => send({ type: 'buddy', op: 'accept', id: b.id }), 'orange'),
              clientButton('Decline', () => send({ type: 'buddy', op: 'remove', id: b.id }), 'blue'),
            ]
          : [
              ...(b.online ? [messengerButton(b.name)] : []),
              clientButton('Remove', () => send({ type: 'buddy', op: 'remove', id: b.id }), 'blue'),
            ];
      const row = person(b.name, sub, ...actions);
      row.classList.toggle('off', !b.online && !b.pending);
      row.classList.toggle('online', b.online);
      list.append(row);
    }
    foot.append(nameForm('Add by name', 'Add', (name) => send({ type: 'buddy', op: 'add', name })));
  } else {
    if (!c?.nearby.length) empty('Nobody else here', 'Players on this map show up here.');
    for (const m of c?.nearby ?? []) list.append(nearbyRow(m));
    foot.append(node('small', 'Click a player in the world for the same options.', 'hint'));
  }
  w.append(tabs, list, foot);
  return w;
}
function nearbyRow(m: Community['nearby'][number]) {
  const inParty = crowd?.party?.members.some((x) => x.id === m.id);
  const isBuddy = crowd?.buddies.some((b) => b.id === m.id);
  const party = clientButton('Party', () => send({ type: 'party', op: 'invite', id: m.id }), 'orange');
  party.disabled = !!inParty;
  const buddy = clientButton('Buddy', () => send({ type: 'buddy', op: 'add', id: m.id }), 'blue');
  buddy.disabled = !!isBuddy;
  const trade = clientButton('Trade', () => send({ type: 'trade', op: 'invite', id: m.id }), 'green');
  return person(
    m.name,
    `Lv. ${m.level} ${jobName(m.job)}`,
    party,
    buddy,
    trade,
    messengerButton(m.name),
  );
}
/** A small card by a clicked player: party, buddy and trade. */
function playerMenu(id: number, x: number, y: number) {
  const m = crowd?.nearby.find((p) => p.id === id);
  const old = document.querySelector('.pmenu');
  old?.remove();
  if (!m) return;
  const card = node('div', '', 'pmenu');
  const more = node('div', '', 'row');
  more.append(
    clientButton('Info', () => send({ type: 'profile', id }), 'blue'),
    clientButton('Fame +', () => send({ type: 'fame', id, up: true }), 'green'),
    clientButton('Fame −', () => send({ type: 'fame', id, up: false }), 'orange'),
    clientButton('Report', () => reportPanel(id, m.name), 'blue'),
  );
  card.append(nearbyRow(m), more);
  card.style.left = Math.max(10, Math.min(x - 195, innerWidth - 400)) + 'px';
  card.style.top = Math.max(10, y - 90) + 'px';
  document.body.append(card);
  card.onclick = () => card.remove();
  setTimeout(() =>
    addEventListener(
      'pointerdown',
      (e) => {
        if (!card.contains(e.target as Node)) card.remove();
      },
      { once: true },
    ),
  );
}
/** Another player's details, as the server sent them. */
let profileData: Extract<Message, { type: 'profile' }> | undefined;
function profileWindow() {
  const d = profileData!;
  const w = frame('w-profile', d.name);
  const cols = node('div', '', 'cols');
  const portrait = node('canvas', '', 'portrait');
  portrait.width = 240;
  portrait.height = 300;
  drawPortrait(portrait, d);
  const list = node('dl');
  const row = (label: string, value: string) => list.append(node('dt', label), node('dd', value));
  row('Level', String(d.level));
  row('Job', jobName(d.job));
  row('Fame', d.fame.toLocaleString());
  row('Guild', d.guild ?? 'None');
  if (d.pet) row('Pet', `${d.pet.name} · Lv. ${d.pet.level}`);
  if (d.mount) row('Mount', `Lv. ${d.mount.level}`);
  cols.append(portrait, list);
  const { id } = d;
  const foot = node('footer');
  foot.append(
    clientButton('Fame +', () => send({ type: 'fame', id, up: true }), 'green'),
    clientButton('Fame −', () => send({ type: 'fame', id, up: false }), 'orange'),
    clientButton('Report', () => reportPanel(id, d.name), 'blue'),
  );
  w.append(cols, foot);
  return w;
}
/** Tell the administrators about a player. */
function reportPanel(id: number, name: string) {
  panel('Report ' + name, 'amount');
  const reason = node('select');
  reason.setAttribute('aria-label', 'Reason');
  // Other comes first by number, and last to choose from.
  for (const i of [...reportTypes.keys()].slice(1).concat(0)) {
    const o = node('option', reportTypes[i]);
    o.value = String(i);
    reason.append(o);
  }
  const text = node('input', '', 'amount');
  text.maxLength = 200;
  text.placeholder = 'What happened?';
  text.setAttribute('aria-label', 'What happened');
  const actions = node('div', '', 'amount-actions');
  actions.append(
    clientButton('Send', () => {
      if (!text.value.trim()) return text.focus();
      send({ type: 'report', id, reason: Number(reason.value), text: text.value.trim() });
      close();
    }),
    clientButton('Cancel', close, 'blue'),
  );
  content.append(node('p', 'The administrators will see your report.'), reason, text, actions);
}
// ---- Upgrade scrolls: pick the equipment to try one on. ----
let scrollPick: { uid: number; id: number; gear?: number; white: boolean } | undefined;
function scrollWindow(item: Item, gear?: number) {
  scrollPick = { uid: item.uid, id: item.id, gear, white: scrollPick?.white ?? false };
  signatures.set('scroll', signature('scroll'));
  desk.show('scroll', { build: () => scrollBody(stats!), at: [0.5, 0.3] });
}
function scrollBody(s: Stats) {
  const pick = scrollPick!;
  // The stack in hand may be used up while another remains.
  const paper = itemOf(pick.uid) ?? s.items.find((i) => i.id === pick.id && i.slot > 0);
  const w = frame('w-special', paper?.name ?? 'Upgrade scroll');
  if (!paper) {
    w.append(node('p', 'That was the last one.', 'hint'));
    return w;
  }
  const left = s.items
    .filter((i) => i.id === paper.id && i.slot > 0)
    .reduce((n, i) => n + i.quantity, 0);
  const head = node('div', '', 'sphead');
  const icon = node('span', '', 'icon');
  iconOf(paper.id, icon);
  attachTip(icon, paper, () => stats, iconOf);
  head.append(icon, node('b', paper.name), node('small', left > 1 ? `${left} left` : 'Last one'));
  const list = node('div', '', 'slots gear');
  list.dataset.scroll = 'gear';
  const fits = s.items
    .filter((i) => tabOf(i) === 1 && scrollFits(paper.id, i.id) && i.slots)
    .sort((a, b) => a.slot - b.slot);
  if (!fits.some((i) => i.uid === pick.gear)) pick.gear = fits[0]?.uid;
  for (const i of fits) {
    const b = button('', () => {
      pick.gear = i.uid;
      refreshWindows('scroll');
    });
    b.className = 'slot';
    b.setAttribute('aria-pressed', String(i.uid === pick.gear));
    b.setAttribute('aria-label', `${i.name}, ${i.slots} upgrades left${i.slot < 0 ? ', worn' : ''}`);
    iconOf(i.id, b);
    attachTip(b, i, () => stats, iconOf);
    b.append(node('span', String(i.slots), 'qty'));
    if (i.slot < 0) b.classList.add('worn');
    list.append(b);
  }
  w.append(head);
  if (!fits.length)
    w.append(node('p', 'You have nothing this scroll goes on with an upgrade left.', 'hint'));
  else w.append(list);
  const whites = s.items.filter((i) => i.id === whiteScroll).reduce((n, i) => n + i.quantity, 0);
  if (!whites) pick.white = false;
  else {
    const lab = node('label', '', 'check');
    const box = node('input');
    box.type = 'checkbox';
    box.checked = pick.white;
    box.onchange = () => (pick.white = box.checked);
    lab.append(box, node('span', `Use a White Scroll to keep the slot if it fails (${whites} left)`));
    w.append(lab);
  }
  const foot = node('footer');
  const go = clientButton('Upgrade', () => {
    if (pick.gear)
      send({ type: 'scroll', uid: paper.uid, gear: pick.gear, ...(pick.white && { white: true }) });
  });
  go.disabled = !pick.gear;
  foot.append(
    go,
    clientButton('Close', () => desk.close('scroll'), 'blue'),
  );
  w.append(foot);
  return w;
}
// ---- Cash items that need more than a click: megaphones, weather, the
// Teleport Rock and AP reset each open a small window; sacks of mesos and the
// congratulatory song work at once. ----
let specialItem: { uid: number; id: number; kind: SpecialKind } | undefined;
let rocksView: Extract<Message, { type: 'rocks' }> | undefined;
/** Use an item: cash items that need a choice open their window first. */
function useItem(item: Item | undefined) {
  if (!item || !item.usable) return;
  const { uid } = item;
  if (isPermit(item.id)) return nameStall();
  if (isGameSet(item.id)) return nameRoom(item.id);
  if (isScroll(item.id)) return scrollWindow(item);
  if (item.id === whiteScroll) return log('Use an upgrade scroll and tick the White Scroll there.');
  const kind = specialKind(item.id);
  if (!kind) return send({ type: 'item', uid });
  if (kind === 'instant') return send({ type: 'special', uid });
  specialItem = { uid, id: item.id, kind };
  if (kind === 'rock') send({ type: 'rock', op: 'list' });
  if (desk.has('special')) desk.close('special');
  signatures.set('special', signature('special'));
  desk.show('special', { build: () => specialWindow(), at: [0.5, 0.3] });
}
function specialWindow() {
  const sp = specialItem;
  const item = sp && itemOf(sp.uid);
  const w = frame('w-special', item?.name ?? 'Item');
  if (!sp || !item || item.id !== sp.id) {
    w.append(node('p', 'That item is gone.', 'hint'));
    return w;
  }
  const head = node('div', '', 'sphead');
  const icon = node('span', '', 'icon');
  iconOf(item.id, icon);
  // Cash items each take a stack of their own: count them all.
  const left = (stats?.items ?? [])
    .filter((i) => i.id === item.id && i.slot > 0)
    .reduce((n, i) => n + i.quantity, 0);
  head.append(icon, node('b', item.name), node('small', left > 1 ? `${left} left` : 'Last one'));
  w.append(head);
  const foot = node('footer');
  const close = () => desk.close('special');
  if (sp.kind === 'megaphone' || sp.kind === 'world' || sp.kind === 'weather') {
    const form = node('form', '', 'spform');
    const input = node('input');
    input.maxLength = 60;
    input.placeholder =
      sp.kind === 'weather' ? 'A message to show with the weather' : 'What do you want to shout?';
    input.setAttribute('aria-label', 'Message');
    const count = node('small', '0 / 60', 'count');
    const preview = node(
      'div',
      '',
      'preview ' + (sp.kind === 'world' ? 'c-world' : sp.kind === 'weather' ? 'c-weather' : 'c-mega'),
    );
    const me = stats?.name ?? '';
    const show = () => {
      count.textContent = `${input.value.length} / 60`;
      preview.textContent = (sp.kind === 'weather' ? '' : me + ' : ') + (input.value || '…');
    };
    input.oninput = show;
    show();
    form.append(
      node(
        'p',
        sp.kind === 'world'
          ? 'Everyone on every channel of this world sees your message.'
          : sp.kind === 'weather'
            ? 'Fills this map with weather for 30 seconds, with your message.'
            : 'Everyone on this map sees your message.',
      ),
      input,
      count,
      preview,
    );
    let whisper: HTMLInputElement | undefined;
    if (sp.kind === 'world') {
      const lab = node('label', '', 'check');
      whisper = node('input');
      whisper.type = 'checkbox';
      whisper.checked = true;
      lab.append(whisper, node('span', 'Let people whisper back from the message'));
      form.append(lab);
    }
    form.onsubmit = (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return input.focus();
      send({ type: 'special', uid: sp.uid, text, ...(whisper && { whisper: whisper.checked }) });
      close();
    };
    w.append(form);
    foot.append(
      clientButton('Send', () => form.requestSubmit(), 'orange'),
      clientButton('Cancel', close, 'blue'),
    );
    setTimeout(() => input.focus());
  } else if (sp.kind === 'rock') {
    const r = rocksView;
    const body = node('div', '', 'well rocks');
    if (!r) body.append(node('p', 'Loading…', 'hint'));
    else {
      body.append(node('h3', `Saved maps · ${r.maps.length} of 5`));
      if (!r.maps.length)
        body.append(node('p', 'No maps saved yet. Save this one to come back to it.', 'hint'));
      for (const m of r.maps) {
        const row = node('div', '', 'rock');
        row.append(
          node('b', m.name),
          clientButton(
            'Go',
            () => {
              send({ type: 'special', uid: sp.uid, map: m.id });
              close();
            },
            'orange',
          ),
          clientButton('Forget', () => send({ type: 'rock', op: 'forget', map: m.id }), 'blue'),
        );
        row.classList.toggle('here', m.id === r.here.id);
        body.append(row);
      }
      const save = clientButton(
        `Save ${r.here.name}`,
        () => send({ type: 'rock', op: 'save' }),
        'green',
      );
      save.disabled = !r.here.allowed || r.maps.length >= 5 || r.maps.some((m) => m.id === r.here.id);
      save.title = !r.here.allowed
        ? 'This map cannot be saved.'
        : r.maps.length >= 5
          ? 'Forget a map to make room.'
          : '';
      body.append(save);
      body.append(node('h3', 'Go to a player'));
      body.append(
        nameForm('Name', 'Go', (name) => {
          send({ type: 'special', uid: sp.uid, name });
          close();
        }),
      );
    }
    w.append(body);
    foot.append(
      node('small', 'A trip uses one rock. Saving and forgetting are free.', 'hint'),
      clientButton('Close', close, 'blue'),
    );
  } else if (sp.kind === 'reset') {
    const s = stats!;
    const keysAp = ['str', 'dex', 'int', 'luk'] as const;
    const names = { str: 'STR', dex: 'DEX', int: 'INT', luk: 'LUK' };
    const form = node('form', '', 'spform reset');
    const pick = (label: string, start: (typeof keysAp)[number]) => {
      const sel = node('select');
      sel.setAttribute('aria-label', label);
      for (const k of keysAp) {
        const o = node('option', `${names[k]} · ${s[k]}`);
        o.value = k;
        o.selected = k === start;
        sel.append(o);
      }
      const lab = node('label');
      lab.append(node('span', label), sel);
      form.append(lab);
      return sel;
    };
    form.append(
      node('p', 'Moves one ability point from one stat to another. A stat cannot go below 4.'),
    );
    const add = pick('Raise', 'dex'),
      sub = pick('Lower', 'str');
    form.onsubmit = (e) => {
      e.preventDefault();
      if (add.value === sub.value) return log('Choose two different stats.');
      send({
        type: 'special',
        uid: sp.uid,
        add: add.value as (typeof keysAp)[number],
        subtract: sub.value as (typeof keysAp)[number],
      });
      close();
    };
    w.append(form);
    foot.append(
      clientButton('Move a point', () => form.requestSubmit(), 'orange'),
      clientButton('Cancel', close, 'blue'),
    );
  }
  w.append(foot);
  return w;
}
const weather = new Weather(el<HTMLCanvasElement>('weather'));
function weatherNote(item: number, text: string, ms: number) {
  const box = el('weather-note');
  box.replaceChildren();
  if (!text || ms <= 0) return void (box.hidden = true);
  const icon = node('span', '', 'icon');
  iconOf(item, icon);
  box.append(icon, node('span', text));
  box.hidden = false;
  clearTimeout(weatherTimer);
  weatherTimer = window.setTimeout(() => (box.hidden = true), ms);
}
let weatherTimer = 0;
/** A world megaphone: the chat line, and a banner across the top for a few seconds. */
function shout(text: string, channel?: number) {
  const box = el('shout');
  box.textContent = (channel ? `Ch. ${channel} · ` : '') + text;
  box.hidden = false;
  box.classList.remove('show');
  void box.offsetWidth;
  box.classList.add('show');
  clearTimeout(shoutTimer);
  shoutTimer = window.setTimeout(() => (box.hidden = true), 7000);
}
let shoutTimer = 0;
// ---- Guild: the roster, the master's tools, the emblem designer and the board ----
type GuildInfo = NonNullable<Community['guild']>;
type Board = Extract<Message, { type: 'board' }>;
type Ranking = Extract<Message, { type: 'guildRanking' }>['guilds'];
let guildTab: 'members' | 'manage' | 'ranking' = 'members';
let boardData: Board | undefined;
let boardCompose:
  { id?: number; title: string; text: string; icon: number; notice: boolean } | undefined;
let ranking: Ranking | undefined;
let noticeEditing = false;
/** The emblem being designed, before the master pays for it. */
let draft: EmblemView | undefined;
const mesoText = (n: number) => n.toLocaleString('en') + ' mesos';
/** Short costs for buttons: 500K, 1.5M. */
const shortMesos = (n: number) =>
  (n >= 1e6 ? +(n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? +(n / 1e3).toFixed(1) + 'K' : String(n)) +
  ' mesos';
/** A small icon beside a board thread's title, drawn from the emblem marks. */
const boardIcons = [0, 1, 2, 3, 4, 7, 8, 15];
function iconSvg(icon: number, colour = '#f08a24') {
  return emblemSvg(
    { shape: 1, back: '#fff4e0', mark: boardIcons[icon] ?? 0, color: colour },
    18,
    'Icon',
  );
}
function guildBadge(g: Pick<GuildInfo, 'name' | 'emblem'>, size = 46) {
  const box = node('span', '', 'gbadge');
  if (g.emblem) box.append(emblemSvg(g.emblem, size, g.name + ' emblem'));
  else box.append(node('b', g.name.slice(0, 1).toUpperCase()));
  box.style.setProperty('--size', size + 'px');
  return box;
}
function guildWindow() {
  const w = frame('w-guild', 'Guild');
  const g = crowd?.guild;
  if (!g) {
    // Founding: what it costs and a name box.
    const card = node('div', '', 'found');
    const f = crowd?.founding;
    card.append(
      node('b', 'You are not in a guild'),
      node(
        'p',
        f
          ? `Found one for ${mesoText(f.cost)} at level ${f.minLevel} or above, or join one when a master invites you.`
          : 'Join one when a master invites you.',
      ),
    );
    const form = node('form', '', 'byname');
    const input = node('input');
    input.maxLength = 12;
    input.placeholder = 'Guild name, 4 to 12 letters or digits';
    input.setAttribute('aria-label', 'Guild name');
    input.pattern = '[A-Za-z0-9]{4,12}';
    form.append(
      input,
      clientButton('Found', () => form.requestSubmit(), 'orange'),
    );
    form.onsubmit = (e) => {
      e.preventDefault();
      if (input.value.trim()) send({ type: 'guild', op: 'create', name: input.value.trim() });
    };
    card.append(form);
    w.append(card);
    return w;
  }
  const me = g.rank;
  const master = me === 1,
    staff = me <= 2;
  const head = node('div', '', 'ghead');
  const text = node('div', '', 'text');
  text.append(
    node('b', g.name),
    node(
      'small',
      `${g.titles[me - 1]} · ${g.members.length}/${g.capacity} members · ${g.points.toLocaleString('en')} GP`,
    ),
  );
  head.append(guildBadge(g), text);
  const tabs = node('div', '', 'tabs');
  tabs.setAttribute('role', 'tablist');
  const online = g.members.filter((m) => m.online).length;
  for (const [key, name, n] of [
    ['members', 'Members', online],
    ...(master ? [['manage', 'Manage', 0] as const] : []),
    ['ranking', 'Ranking', 0],
  ] as const) {
    const t = button('', () => {
      guildTab = key;
      if (key === 'ranking') send({ type: 'guild', op: 'ranking' });
      refreshWindows('guild');
    });
    t.setAttribute('role', 'tab');
    t.setAttribute('aria-selected', String(guildTab === key));
    t.append(name);
    if (n) t.append(node('small', String(n)));
    tabs.append(t);
  }
  if (guildTab === 'manage' && !master) guildTab = 'members';
  w.append(head, tabs);
  const foot = node('footer');
  if (guildTab === 'members') {
    // The notice, editable in place by the master and junior masters.
    const notice = node('div', '', 'gnotice');
    if (noticeEditing && staff) {
      const form = node('form', '', 'byname');
      const input = node('input');
      input.maxLength = 100;
      input.value = g.notice;
      input.setAttribute('aria-label', 'Guild notice');
      form.append(
        input,
        clientButton('Save', () => form.requestSubmit(), 'orange'),
      );
      form.onsubmit = (e) => {
        e.preventDefault();
        noticeEditing = false;
        send({ type: 'guild', op: 'notice', text: input.value });
      };
      notice.append(form);
      setTimeout(() => input.focus());
    } else {
      notice.append(
        node('p', g.notice || (staff ? 'No notice yet. Write one for your members.' : 'No notice yet.')),
      );
      if (staff)
        notice.append(
          clientButton(
            'Edit',
            () => {
              noticeEditing = true;
              refreshWindows('guild');
            },
            'blue',
          ),
        );
    }
    const list = node('div', '', 'well people');
    list.dataset.scroll = 'guild-members';
    for (const m of g.members) {
      const sub = m.online
        ? `Lv. ${m.level} ${jobName(m.job)} · ${m.map || 'Somewhere'} · Ch. ${m.channel}`
        : `Lv. ${m.level} ${jobName(m.job)} · Offline`;
      const actions: HTMLElement[] = [];
      const self = m.id === field?.self;
      if (master && !self) {
        const pick = node('select', '', 'rank');
        pick.setAttribute('aria-label', 'Rank of ' + m.name);
        for (let r = 2; r <= 5; r++) {
          const o = node('option', g.titles[r - 1]);
          o.value = String(r);
          o.selected = m.rank === r;
          pick.append(o);
        }
        pick.onchange = () => send({ type: 'guild', op: 'rank', id: m.id, rank: Number(pick.value) });
        actions.push(pick);
      }
      if (!self && staff && m.rank > me)
        actions.push(
          clientButton(
            'Expel',
            () =>
              confirmThen(`Expel ${m.name} from ${g.name}?`, () =>
                send({ type: 'guild', op: 'expel', id: m.id }),
              ),
            'blue',
          ),
        );
      const row = person(m.name, sub, ...actions);
      row.classList.toggle('off', !m.online);
      row.classList.toggle('online', m.online);
      if (!master || self)
        row.querySelector('b')!.append(node('span', g.titles[m.rank - 1] ?? 'Member', 'tag'));
      list.append(row);
    }
    w.append(notice, list);
    if (staff)
      foot.append(
        nameForm('Invite by name', 'Invite', (name) => send({ type: 'guild', op: 'invite', name })),
      );
    foot.append(clientButton('Board', openBoard, 'green'));
    foot.append(
      clientButton(
        'Leave',
        () =>
          master && g.members.length > 1
            ? say('Hand the guild to another member first, from Manage.')
            : confirmThen(master ? `Disband ${g.name}?` : `Leave ${g.name}?`, () =>
                send({ type: 'guild', op: master ? 'disband' : 'leave' }),
              ),
        'blue',
      ),
    );
  } else if (guildTab === 'manage') {
    const body = node('div', '', 'well gmanage');
    body.dataset.scroll = 'guild-manage';
    // Rank names.
    const titles = node('form', '', 'titles');
    titles.append(node('h3', 'Rank names'));
    const inputs = g.titles.map((t, i) => {
      const input = node('input');
      input.maxLength = 12;
      input.value = t;
      input.setAttribute('aria-label', `Rank ${i + 1} name`);
      const label = node('label', '');
      label.append(node('span', i === 0 ? 'Master' : i === 1 ? 'Junior' : 'Rank ' + (i + 1)), input);
      titles.append(label);
      return input;
    });
    titles.append(clientButton('Save names', () => titles.requestSubmit(), 'orange'));
    titles.onsubmit = (e) => {
      e.preventDefault();
      send({ type: 'guild', op: 'titles', titles: inputs.map((i) => i.value) });
    };
    // Room for more members.
    const room = node('section', '', 'room');
    room.append(node('h3', 'Members'));
    const meter = node('i', '', 'meter');
    meter.style.setProperty('--fill', (g.members.length / g.capacity) * 100 + '%');
    room.append(node('p', `${g.members.length} of ${g.capacity} places taken.`), meter);
    if (g.capacity < 100)
      room.append(
        clientButton(
          `Add 5 places · ${shortMesos(g.costs.expand)}`,
          () => send({ type: 'guild', op: 'expand' }),
          'orange',
        ),
      );
    // Hand over the guild.
    const hand = node('section', '', 'room');
    hand.append(node('h3', 'Hand over'));
    const pick = node('select');
    pick.setAttribute('aria-label', 'New guild master');
    for (const m of g.members.filter((m) => m.id !== field?.self)) {
      const o = node('option', m.name);
      o.value = String(m.id);
      pick.append(o);
    }
    hand.append(
      node('p', 'Make another member the master. You become a junior master.'),
      pick,
      clientButton(
        'Make master',
        () =>
          pick.value &&
          confirmThen(`Make ${pick.selectedOptions[0]?.text} the guild master?`, () =>
            send({ type: 'guild', op: 'transfer', id: Number(pick.value) }),
          ),
        'blue',
      ),
    );
    pick.disabled = !pick.options.length;
    body.append(emblemDesigner(g), titles, room, hand);
    w.append(body);
    foot.append(
      clientButton(
        'Disband guild',
        () =>
          confirmThen(`Disband ${g.name}? This cannot be undone.`, () =>
            send({ type: 'guild', op: 'disband' }),
          ),
        'red',
      ),
    );
  } else {
    const list = node('div', '', 'well granks');
    list.dataset.scroll = 'guild-ranking';
    if (!ranking) list.append(node('p', 'Loading…', 'hint'));
    ranking?.forEach((r, i) => {
      const row = node('div', '', 'grank' + (r.name === g.name ? ' mine' : ''));
      row.append(
        node('em', String(i + 1)),
        guildBadge(r, 26),
        node('b', r.name),
        node('small', `${r.members} members`),
        node('span', r.points.toLocaleString('en') + ' GP'),
      );
      list.append(row);
    });
    w.append(list);
    foot.append(node('small', 'Members earn guild points by clearing party quests.', 'hint'));
  }
  w.append(foot);
  return w;
}
function emblemDesigner(g: GuildInfo) {
  const box = node('section', '', 'designer');
  // A copy, so designing never changes the guild's current emblem in place.
  const e = (draft ??= { ...(g.emblem ?? { shape: 0, back: '#2980b9', mark: 0, color: '#f1c40f' }) });
  const preview = node('div', '', 'preview');
  preview.append(emblemSvg(e, 72));
  const grid = (
    label: string,
    count: number,
    current: number,
    make: (i: number) => SVGElement,
    pick: (i: number) => void,
  ) => {
    const row = node('div', '', 'choices');
    row.setAttribute('role', 'radiogroup');
    row.setAttribute('aria-label', label);
    for (let i = 0; i < count; i++) {
      const b = button('', () => {
        pick(i);
        refreshWindows('guild');
      });
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(i === current));
      b.append(make(i));
      row.append(b);
    }
    return row;
  };
  const swatches = (label: string, current: string, pick: (c: string) => void) => {
    const row = node('div', '', 'swatches');
    row.setAttribute('aria-label', label);
    for (const c of palette) {
      const b = button('', () => {
        pick(c);
        refreshWindows('guild');
      });
      b.style.background = c;
      b.setAttribute('aria-label', c);
      b.setAttribute('aria-pressed', String(current === c));
      row.append(b);
    }
    return row;
  };
  const controls = node('div', '', 'controls');
  controls.append(
    node('h4', 'Shape'),
    grid(
      'Shape',
      shapes.length,
      e.shape,
      (i) => emblemSvg({ ...e, shape: i }, 28, shapes[i]![0]),
      (i) => (e.shape = i),
    ),
    swatches('Background colour', e.back, (c) => (e.back = c)),
    node('h4', 'Mark'),
    grid(
      'Mark',
      marks.length,
      e.mark,
      (i) => emblemSvg({ ...e, mark: i }, 28, marks[i]![0]),
      (i) => (e.mark = i),
    ),
    swatches('Mark colour', e.color, (c) => (e.color = c)),
  );
  const actions = node('div', '', 'row');
  const same = JSON.stringify(g.emblem) === JSON.stringify(e);
  const save = clientButton(
    `Save · ${shortMesos(g.costs.emblem)}`,
    () => send({ type: 'guild', op: 'emblem', emblem: e }),
    'orange',
  );
  save.disabled = same;
  actions.append(save);
  if (g.emblem)
    actions.append(
      clientButton('Remove', () => send({ type: 'guild', op: 'emblem', emblem: null }), 'blue'),
    );
  box.append(node('h3', 'Emblem'), preview, controls, actions);
  return box;
}
/** Ask before something that cannot be undone, in a small card over the window. */
function confirmThen(question: string, yes: () => void) {
  document.querySelector('.gconfirm')?.remove();
  const card = node('div', '', 'invite gconfirm');
  const row = node('div', '', 'row');
  const close = () => card.remove();
  row.append(
    clientButton(
      'Yes',
      () => {
        close();
        yes();
      },
      'orange',
    ),
    clientButton('No', close, 'blue'),
  );
  card.append(node('p', question), row);
  el('invites').hidden = false;
  el('invites').append(card);
}
function openBoard() {
  boardCompose = undefined;
  send({ type: 'guild', op: 'board' });
}
function board(msg: Board) {
  boardData = msg;
  if (!desk.has('board')) {
    signatures.set('board', signature('board'));
    desk.show('board', { build: () => boardWindow(), at: [0.55, 0.2] });
  } else refreshWindows('board');
}
const when = (t: number) =>
  new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
function boardWindow() {
  const w = frame('w-board', 'Guild board');
  const g = crowd?.guild;
  const b = boardData;
  const staff = (g?.rank ?? 5) <= 2;
  const body = node('div', '', 'well bbs');
  body.dataset.scroll = 'board';
  const foot = node('footer');
  if (boardCompose) {
    const c = boardCompose;
    const form = node('form', '', 'compose');
    const title = node('input');
    title.maxLength = 40;
    title.value = c.title;
    title.placeholder = 'Title';
    title.setAttribute('aria-label', 'Title');
    const text = node('textarea');
    text.maxLength = 1000;
    text.value = c.text;
    text.rows = 8;
    text.placeholder = 'Write your post';
    text.setAttribute('aria-label', 'Post');
    const icons = node('div', '', 'choices');
    icons.setAttribute('aria-label', 'Icon');
    boardIcons.forEach((_, i) => {
      const ib = button('', () => {
        c.title = title.value;
        c.text = text.value;
        c.icon = i;
        refreshWindows('board');
      });
      ib.setAttribute('aria-pressed', String(c.icon === i));
      ib.append(iconSvg(i));
      icons.append(ib);
    });
    form.append(title, icons, text);
    if (staff && c.id === undefined) {
      const lab = node('label', '', 'check');
      const box = node('input');
      box.type = 'checkbox';
      box.checked = c.notice;
      box.onchange = () => (c.notice = box.checked);
      lab.append(box, node('span', 'Pin as the guild notice'));
      form.append(lab);
    }
    form.onsubmit = (e) => {
      e.preventDefault();
      if (c.id !== undefined)
        send({
          type: 'guild',
          op: 'edit',
          id: c.id,
          title: title.value,
          text: text.value,
          icon: c.icon,
        });
      else
        send({
          type: 'guild',
          op: 'post',
          title: title.value,
          text: text.value,
          icon: c.icon,
          notice: c.notice,
        });
      boardCompose = undefined;
    };
    body.append(form);
    foot.append(
      clientButton('Post', () => form.requestSubmit(), 'orange'),
      clientButton(
        'Cancel',
        () => {
          boardCompose = undefined;
          refreshWindows('board');
        },
        'blue',
      ),
    );
  } else if (b && 'post' in b) {
    const p = b.post;
    const mine = p.authorId === field?.self;
    const article = node('article', '', 'post');
    const head = node('header');
    head.append(iconSvg(p.icon), node('b', p.title));
    if (p.notice) head.append(node('span', 'Notice', 'tag'));
    article.append(
      head,
      node('small', `${p.author} · ${when(p.created)}${p.edited ? ' · edited' : ''}`),
      node('p', p.body),
    );
    const replies = node('div', '', 'replies');
    for (const r of p.replies) {
      const row = node('div', '', 'reply');
      row.append(node('b', r.author), node('span', r.body), node('small', when(r.created)));
      if (r.authorId === field?.self || staff) {
        const drop = button(
          '×',
          () => send({ type: 'guild', op: 'remove', id: r.id, thread: p.id }),
          'unpost',
        );
        drop.setAttribute('aria-label', 'Delete reply by ' + r.author);
        row.append(drop);
      }
      replies.append(row);
    }
    const form = node('form', '', 'byname');
    const input = node('input');
    input.maxLength = 200;
    input.placeholder = 'Reply';
    input.setAttribute('aria-label', 'Reply');
    form.append(
      input,
      clientButton('Reply', () => form.requestSubmit(), 'orange'),
    );
    form.onsubmit = (e) => {
      e.preventDefault();
      if (input.value.trim()) send({ type: 'guild', op: 'reply', id: p.id, text: input.value.trim() });
    };
    body.append(article, replies, form);
    foot.append(clientButton('Back', () => send({ type: 'guild', op: 'board' }), 'blue'));
    if (mine)
      foot.append(
        clientButton(
          'Edit',
          () => {
            boardCompose = { id: p.id, title: p.title, text: p.body, icon: p.icon, notice: p.notice };
            refreshWindows('board');
          },
          'blue',
        ),
      );
    if (mine || staff)
      foot.append(
        clientButton(
          'Delete',
          () =>
            confirmThen(`Delete “${p.title}”?`, () => send({ type: 'guild', op: 'remove', id: p.id })),
          'red',
        ),
      );
  } else {
    const list = b && 'threads' in b ? b : undefined;
    if (!list?.threads.length) {
      const e = node('div', '', 'empty');
      e.append(node('b', 'Nothing posted yet'), node('p', 'Start a thread for your guild.'));
      body.append(e);
    }
    for (const t of list?.threads ?? []) {
      const row = button(
        '',
        () => send({ type: 'guild', op: 'read', id: t.id }),
        'thread' + (t.notice ? ' pinned' : ''),
      );
      const text = node('span', '', 'text');
      text.append(node('b', t.title), node('small', `${t.author} · ${when(t.created)}`));
      row.append(iconSvg(t.icon), text, node('em', String(t.replies)));
      body.append(row);
    }
    if (list && list.pages > 1) {
      const pager = node('div', '', 'pager');
      const prev = clientButton(
        '‹',
        () => send({ type: 'guild', op: 'board', page: list.page - 1 }),
        'blue',
      );
      prev.disabled = list.page === 0;
      const next = clientButton(
        '›',
        () => send({ type: 'guild', op: 'board', page: list.page + 1 }),
        'blue',
      );
      next.disabled = list.page >= list.pages - 1;
      pager.append(prev, node('span', `${list.page + 1} / ${list.pages}`), next);
      foot.append(pager);
    }
    foot.append(
      clientButton(
        'New post',
        () => {
          boardCompose = { title: '', text: '', icon: 0, notice: false };
          refreshWindows('board');
        },
        'orange',
      ),
    );
  }
  w.append(body, foot);
  return w;
}
function offerGrid(o: NonNullable<Community['trade']>['mine'] | undefined, title: string, me: boolean) {
  const side = node('section', '', 'side' + (o?.confirmed ? ' agreed' : ''));
  const head = node('h3', title);
  if (o?.confirmed) head.append(node('span', 'Ready', 'tag'));
  const grid = node('div', '', 'offer');
  for (let at = 1; at <= 9; at++) {
    const i = o?.items.find((x) => x.at === at);
    const slot = node('span', '', 'slot' + (i ? ' full' : ''));
    if (i) {
      iconOf(i.id, slot);
      slot.tabIndex = 0;
      attachTip(slot, { id: i.id, name: i.name, quantity: i.quantity }, () => stats, iconOf);
      if (i.quantity > 1) slot.append(node('span', String(i.quantity), 'qty'));
    }
    grid.append(slot);
  }
  const purse = node('div', '', 'purse');
  purse.append(node('small', me ? 'You offer' : 'They offer'), mesos(o?.meso ?? 0));
  side.append(head, grid, purse);
  return side;
}
function swapWindow(s: Stats) {
  const t = crowd?.trade;
  const w = frame('w-swap', 'Trade' + (t?.theirs ? ' with ' + t.theirs.name : ''));
  if (!t) return w;
  const cols = node('div', '', 'cols');
  cols.append(offerGrid(t.mine, 'You', true), offerGrid(t.theirs, t.theirs?.name ?? 'Waiting…', false));
  w.append(cols);
  if (t.state === 'waiting') {
    w.append(node('p', `Waiting for ${t.theirs?.name ?? 'them'} to answer…`, 'hint wait'));
    const foot = node('footer');
    foot.append(clientButton('Cancel', () => send({ type: 'trade', op: 'cancel' }), 'blue'));
    w.append(foot);
    return w;
  }
  const locked = t.mine.confirmed || !!t.theirs?.confirmed;
  const bag = node('div', '', 'well list');
  bag.dataset.scroll = 'swap-bag';
  const offered = new Set(t.mine.items.map((i) => i.id));
  for (const item of mine(s)) {
    const n = qtyBox(item.quantity, 'How many ' + item.name);
    n.value = String(item.quantity);
    const go = clientButton('Offer', () =>
      send({ type: 'trade', op: 'item', uid: item.uid, quantity: Number(n.value) || 1 }),
    );
    go.disabled = locked || t.mine.items.length >= 9 || (offered.has(item.id) && tabOf(item) === 1);
    bag.append(
      tradeRow(
        item.id,
        item.name,
        item.quantity > 1 ? '× ' + item.quantity : '',
        ...(item.quantity > 1 ? [n] : []),
        go,
      ),
    );
  }
  if (!bag.childElementCount) bag.append(node('p', 'Nothing in this tab.', 'hint'));
  const yours = node('section', '', 'yours');
  yours.append(tradeTabs(), bag);
  const foot = node('footer');
  const amount = node('input');
  amount.type = 'number';
  amount.min = '1';
  amount.max = String(s.meso);
  amount.placeholder = 'Mesos';
  amount.setAttribute('aria-label', 'Mesos to offer');
  amount.disabled = locked;
  const add = clientButton(
    'Add mesos',
    () => {
      const n = Math.min(s.meso - t.mine.meso, Math.floor(Number(amount.value) || 0));
      if (n > 0) send({ type: 'trade', op: 'meso', amount: n });
      amount.value = '';
    },
    'blue',
  );
  add.disabled = locked;
  const ok = clientButton(
    t.mine.confirmed ? 'Waiting…' : t.theirs?.confirmed ? 'Accept trade' : 'Ready',
    () => send({ type: 'trade', op: 'confirm' }),
    'green',
  );
  ok.disabled = t.mine.confirmed;
  ok.title = 'Both sides press Ready to swap; offers lock once either does.';
  foot.append(
    amount,
    add,
    ok,
    clientButton('Cancel', () => send({ type: 'trade', op: 'cancel' }), 'blue'),
  );
  w.append(yours, foot);
  return w;
}

// ---- Skill macros ----------------------------------------------------------------
// Up to five macros of three skills each, cast one after another from one key,
// as in the later client. They live in the browser with the character's keys.
let macroPick = 0;
let macroTimer = 0;
/** Between casts in a macro: a little over the server's swing gate and the cast animation. */
const macroGap = 640;
const macroName = (n: number) => macros.list[n]?.name || 'Macro ' + (n + 1);
function macroFace(n: number, into: HTMLElement) {
  const first = macros.list[n]?.skills[0];
  if (first) into.append(skillPicture(first));
  into.append(node('span', 'M' + (n + 1), 'qty'));
}
function runMacro(n: number) {
  const m = macros.list[n];
  if (!m?.skills.length) return log(macroName(n) + ' is empty. Set it up in Skill macros.');
  if (macroTimer) return;
  const known = m.skills.filter((id) => stats?.skills.some((k) => k.id === id && k.level));
  if (!known.length) return log("You haven't learned the skills in " + macroName(n) + '.');
  if (m.party && crowd?.party && crowd.party.members.length > 1)
    send({ type: 'chat', to: 'party', text: 'Using ' + macroName(n) });
  let i = 0;
  const step = () => {
    send({ type: 'cast', id: known[i]! });
    i++;
    macroTimer = window.setTimeout(i < known.length ? step : () => (macroTimer = 0), macroGap);
  };
  step();
}
function setMacro(n: number, change: (m: keyset.Macro) => void) {
  const m = macros.list[n];
  if (!m) return;
  change(m);
  m.skills = m.skills.slice(0, keyset.macroLength);
  macros.save();
  keyVersion++;
  refreshDock();
  refreshWindows('macros', 'keys');
}
function macroWindow(s: Stats) {
  const w = frame('w-macros', 'Skill macros');
  w.append(
    node(
      'p',
      'Put up to three skills in a macro, then give it a key. The skills are cast one after another.',
      'hint',
    ),
  );
  const active = s.skills.filter((k) => k.active && k.level);
  const list = node('div', '', 'macros');
  macros.list.forEach((m, n) => {
    const card = node('div', '', 'macro' + (n === macroPick ? ' picked' : ''));
    card.onclick = (e) => {
      if (macroPick === n || (e.target as HTMLElement).closest('input, button, label')) return;
      macroPick = n;
      refreshWindows('macros');
    };
    const binding: Binding = { t: 'macro', n };
    const badge = node('span', '', 'badge');
    macroFace(n, badge);
    if (m.skills.length) carry(badge, binding);
    badge.title = m.skills.length ? 'Drag onto a key' : 'Add skills first';
    const name = document.createElement('input');
    name.maxLength = 16;
    name.placeholder = 'Macro ' + (n + 1);
    name.value = m.name;
    name.setAttribute('aria-label', 'Name of macro ' + (n + 1));
    name.onfocus = () => {
      if (macroPick !== n) {
        macroPick = n;
        card.classList.add('picked');
      }
    };
    name.onchange = () => setMacro(n, (x) => (x.name = name.value.replace(/[^\x20-\x7e]/g, '').trim()));
    const slots = node('div', '', 'slots');
    for (let i = 0; i < keyset.macroLength; i++) {
      const id = m.skills[i];
      const slot = button(
        '',
        () => {
          if (id) setMacro(n, (x) => x.skills.splice(i, 1));
          else if (macroPick !== n) {
            macroPick = n;
            refreshWindows('macros');
          }
        },
        'slot' + (id ? ' full' : ''),
      );
      const skill = id ? s.skills.find((k) => k.id === id) : undefined;
      if (id) slot.append(skillPicture(id));
      else slot.append(node('em', String(i + 1)));
      slot.title = id ? (skill?.name ?? 'Skill') + ' · click to remove' : 'Empty · pick a skill below';
      slot.ondragover = (e) => {
        if (!e.dataTransfer!.types.includes(dragType)) return;
        e.preventDefault();
        slot.classList.add('over');
      };
      slot.ondragleave = () => slot.classList.remove('over');
      slot.ondrop = (e) => {
        slot.classList.remove('over');
        const data = e.dataTransfer!.getData(dragType);
        if (!data) return;
        const { b } = JSON.parse(data) as { b: Binding };
        if (b.t !== 'skill') return;
        e.preventDefault();
        setMacro(n, (x) => {
          if (i < x.skills.length) x.skills[i] = b.id;
          else x.skills.push(b.id);
        });
      };
      slots.append(slot);
    }
    const party = document.createElement('label');
    party.className = 'party';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = m.party;
    box.onchange = () => setMacro(n, (x) => (x.party = box.checked));
    party.append(box, node('span', 'Tell party'));
    const keys = boundKeys(binding);
    const waiting = pending && keyset.same(pending, binding);
    const set = button(
      waiting ? 'Press a key' : keys.length ? 'Key ' + keys[0] : 'Set key',
      () => bindNext(binding, macroName(n)),
      'bind',
    );
    set.classList.toggle('waiting', !!waiting);
    set.disabled = !m.skills.length;
    const run = clientButton('Try', () => runMacro(n), 'blue');
    run.disabled = !m.skills.length;
    card.append(badge, name, slots, party, set, run);
    list.append(card);
  });
  w.append(list);
  const pick = node('div', '', 'well pickskills');
  pick.append(node('h3', 'Add to ' + macroName(macroPick)));
  const chips = node('div', '', 'chips');
  for (const k of active) {
    const chip = button(
      '',
      () =>
        setMacro(macroPick, (x) => {
          if (x.skills.length < keyset.macroLength) x.skills.push(k.id);
          else log(macroName(macroPick) + ' already has three skills.');
        }),
      'chip',
    );
    chip.append(skillPicture(k.id), node('span', k.name, 'name'));
    chip.title = 'Add ' + k.name;
    carry(chip, { t: 'skill', id: k.id });
    chips.append(chip);
  }
  if (!active.length) chips.append(node('p', 'Learn an active skill first.', 'hint'));
  pick.append(chips);
  w.append(pick);
  return w;
}

// ---- Trading Post ----------------------------------------------------------------
// The world's market: browse what others sell by tab and name, list your own
// items at a price, and collect your mesos or take back what didn't sell.
type MarketMsg = Extract<Message, { type: 'market' }>;
let marketData: MarketMsg | undefined;
let marketMode: 'browse' | 'sell' | 'mine' = 'browse';
const marketSend = (msg: Omit<Extract<Command, { type: 'market' }>, 'type'>) =>
  send({ type: 'market', ...msg });
function timeLeft(at: number) {
  const ms = at - Date.now();
  if (ms <= 0) return 'ending';
  const h = Math.floor(ms / 3600000);
  return h >= 24
    ? Math.floor(h / 24) + 'd left'
    : h >= 1
      ? h + 'h left'
      : Math.max(1, Math.floor(ms / 60000)) + 'm left';
}
function marketWindow(s: Stats) {
  const w = frame('w-trade w-market', 'Trading Post');
  const m = marketData;
  const waiting = m?.mine.filter((l) => l.status !== 'open').length ?? 0;
  const modes = node('div', '', 'modes');
  for (const [key, label] of [
    ['browse', 'Browse'],
    ['sell', 'Sell'],
    ['mine', 'My listings'],
  ] as const) {
    const b = button(label, () => {
      marketMode = key;
      refreshWindows('market');
    });
    b.setAttribute('aria-selected', String(marketMode === key));
    if (key === 'mine' && waiting) b.append(node('small', String(waiting), 'alert'));
    modes.append(b);
  }
  w.append(modes);
  if (!m) {
    w.append(node('p', 'Opening the Trading Post…', 'hint'));
    return w;
  }
  const list = node('div', '', 'well list');
  list.dataset.scroll = 'market-' + marketMode;
  const note = (...parts: (HTMLElement | string)[]) => {
    const n = node('span', '', 'note');
    for (const part of parts) n.append(typeof part === 'string' ? node('small', part) : part);
    return n;
  };
  const row = (l: MarketMsg['results'][number], sub: string, ...actions: HTMLElement[]) => {
    const r = tradeRow(l.item.id, l.name, note(sub, mesos(l.price)), ...actions);
    const pic = r.querySelector('.pic') as HTMLElement;
    attachTip(pic, { ...l.item, name: l.name }, () => stats, iconOf);
    if (l.item.quantity > 1) pic.append(node('span', String(l.item.quantity), 'qty'));
    return r;
  };
  if (marketMode === 'browse') {
    const bar = node('div', '', 'searchbar');
    const tabs = node('div', '', 'tabs');
    tabNames.slice(0, 4).forEach((name, t) => {
      const b = button(name, () => marketSend({ op: 'open', tab: t + 1 }));
      b.setAttribute('aria-selected', String(m.tab === t + 1));
      tabs.append(b);
    });
    const search = nameForm(
      'Search by name',
      'Search',
      (query) => marketSend({ op: 'open', query }),
      30,
    );
    const input = search.querySelector('input')!;
    input.value = m.query;
    if (m.query)
      search.append(clientButton('Clear', () => marketSend({ op: 'open', query: '' }), 'blue'));
    bar.append(tabs, search);
    w.append(bar);
    for (const l of m.results) {
      const buyIt = clientButton('Buy', () => marketSend({ op: 'buy', id: l.id }), 'orange');
      buyIt.disabled = l.mine || s.meso < l.price;
      buyIt.title = l.mine ? 'Your own listing' : s.meso < l.price ? "You don't have enough mesos." : '';
      list.append(row(l, (l.mine ? 'Yours' : l.seller) + ' · ' + timeLeft(l.expires), buyIt));
    }
    if (!m.results.length)
      list.append(
        node(
          'p',
          m.query ? 'Nothing matches "' + m.query + '".' : 'Nothing for sale in this tab yet.',
          'hint',
        ),
      );
    w.append(list);
    const pager = node('div', '', 'pager');
    const prev = clientButton('‹', () => marketSend({ op: 'open', page: m.page - 1 }), 'blue');
    prev.disabled = m.page <= 0;
    const next = clientButton('›', () => marketSend({ op: 'open', page: m.page + 1 }), 'blue');
    next.disabled = m.page >= m.pages - 1;
    pager.append(prev, node('span', `${m.page + 1} / ${m.pages}`), next);
    const foot = node('footer');
    foot.append(pager, node('span', '', 'grow'), mesos(s.meso));
    w.append(foot);
    return w;
  }
  if (marketMode === 'sell') {
    const open = m.mine.filter((l) => l.status === 'open').length;
    w.append(
      node(
        'p',
        `Listings last ${m.rules.days} days and sell while you're away. ${Math.round(m.rules.commission * 100)}% of each sale goes to the Trading Post. ${open}/${m.rules.limit} listed.`,
        'hint',
      ),
    );
    const yours = node('section', '', 'yours');
    const bag = node('div', '', 'well list');
    bag.dataset.scroll = 'market-bag';
    for (const item of mine(s)) {
      // Pets and cash items stay with their owner.
      if (item.pet) continue;
      const parts: HTMLElement[] = [];
      const n = numberBox('How many to sell', item.quantity, item.quantity);
      if (item.quantity > 1 && tabOf(item) !== 1) parts.push(captioned('Amount', n));
      const price = numberBox('Price, in mesos', 2147483647, 1000);
      price.classList.add('price-in');
      parts.push(captioned('Price', price));
      const go = clientButton('List', () =>
        marketSend({
          op: 'sell',
          uid: item.uid,
          quantity: Number(n.value) || 1,
          price: Number(price.value) || 1,
        }),
      );
      go.disabled = open >= m.rules.limit;
      const r = tradeRow(
        item.id,
        item.name,
        item.quantity > 1 ? '× ' + item.quantity : '',
        ...parts,
        go,
      );
      r.hidden = true;
      void detail(item.id).then((d) => {
        if (d && !d.cash) r.hidden = false;
        else r.remove();
        if (!bag.querySelector('.trow'))
          bag.replaceChildren(node('p', 'Nothing here can be sold.', 'hint'));
      });
      bag.append(r);
    }
    if (!bag.childElementCount) bag.append(node('p', 'Nothing in this tab.', 'hint'));
    yours.append(tradeTabs(), bag);
    w.append(yours);
    const foot = node('footer');
    foot.append(node('span', '', 'grow'), mesos(s.meso));
    w.append(foot);
    return w;
  }
  for (const l of m.mine) {
    const sub =
      l.status === 'sold'
        ? `Sold to ${l.buyer} · ${l.proceeds.toLocaleString()} mesos after commission`
        : l.status === 'returned'
          ? 'Unsold · came back to you'
          : 'For sale · ' + timeLeft(l.expires);
    const act =
      l.status === 'sold'
        ? clientButton('Collect', () => marketSend({ op: 'settle', id: l.id }), 'green')
        : clientButton(
            l.status === 'returned' ? 'Take back' : 'Cancel',
            () => marketSend({ op: 'settle', id: l.id }),
            'blue',
          );
    const r = row(l, sub, act);
    r.classList.add(l.status);
    list.append(r);
  }
  if (!m.mine.length)
    list.append(node('p', 'You have nothing listed. Sell something from the Sell tab.', 'hint'));
  w.append(list);
  const foot = node('footer');
  foot.append(node('span', '', 'grow'), mesos(s.meso));
  w.append(foot);
  return w;
}

// ---- Messenger -----------------------------------------------------------------
// A chat room of up to three players on any channel. Opening the window starts
// one; invite people by name or with Chat beside a buddy or player nearby.
function messengerButton(name: string) {
  const b = clientButton('Chat', () => send({ type: 'messenger', op: 'invite', name }), 'blue');
  b.title = 'Invite ' + name + ' to the messenger';
  b.disabled =
    (crowd?.messenger?.members.length ?? 0) >= 3 ||
    !!crowd?.messenger?.members.some((m) => m.name === name);
  return b;
}
function messengerWindow() {
  const w = frame('w-messenger', 'Messenger');
  const room = crowd?.messenger;
  const people = node('div', '', 'people');
  for (let i = 0; i < 3; i++) {
    const m = room?.members[i];
    const seat = node('div', '', 'seat' + (m ? '' : ' empty') + (m?.me ? ' me' : ''));
    seat.append(node('i', m ? m.name.slice(0, 1).toUpperCase() : '+', 'face'));
    seat.append(
      node('b', m ? m.name : 'Open seat'),
      node('small', m ? 'Ch. ' + m.channel : 'Invite below'),
    );
    people.append(seat);
  }
  const talk = node('div', '', 'well talk');
  talk.dataset.scroll = 'messenger-talk';
  for (const line of room?.lines ?? []) {
    const p = node('p', line);
    if (!line.includes(' : ')) p.className = 'event';
    else if (line.startsWith((stats?.name ?? '') + ' : ')) p.className = 'mine';
    talk.append(p);
  }
  if (!room?.lines.length)
    talk.append(
      node(
        'p',
        room && room.members.length > 1
          ? 'Say hello.'
          : 'Invite up to two friends to chat across channels.',
        'hint',
      ),
    );
  queueMicrotask(() => (talk.scrollTop = talk.scrollHeight));
  const sayForm = nameForm(
    'Say something',
    'Say',
    (text) => send({ type: 'messenger', op: 'say', text }),
    160,
  );
  const foot = node('footer');
  if ((room?.members.length ?? 0) < 3)
    foot.append(
      nameForm('Invite by name', 'Invite', (name) => send({ type: 'messenger', op: 'invite', name })),
    );
  foot.append(clientButton('Leave', () => desk.close('messenger'), 'blue'));
  w.append(people, talk, sayForm, foot);
  return w;
}

// ---- Omok and Match Cards ----------------------------------------------------------
// A game set opens a room; another player clicks its sign to sit down. The
// visitor says they are ready, the owner starts, and both play in turn.
let gameNaming: number | undefined;
const isGameSet = (id: number) => (id >= 4080000 && id <= 4080005) || id === 4080100;
/** Monster drops used as card faces, one per pair. */
const cardFaces = Array.from(
  { length: 15 },
  (_, i) => 4000000 + [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 12, 15, 16, 17, 20][i]!,
);
let cardCount = 20;
function nameRoom(set: number) {
  if (crowd?.game) return;
  gameNaming = set;
  signatures.set('game', signature('game'));
  if (desk.has('game')) refreshWindows('game');
  else desk.show('game', { build: () => gameWindow(), at: [0.5, 0.3] });
}
function sideCard(
  side: GameView['owner'] | undefined,
  label: string,
  active: boolean,
  extra?: HTMLElement,
) {
  const c = node('div', '', 'gside' + (active ? ' turn' : '') + (side ? '' : ' empty'));
  const head = node('div', '', 'who');
  head.append(node('b', side?.name ?? 'Waiting for a player…'), node('small', label));
  c.append(head);
  if (side) c.append(node('small', `${side.wins}W · ${side.ties}T · ${side.losses}L`, 'rec'));
  if (extra) c.append(extra);
  return c;
}
function gameWindow() {
  const g = crowd?.game;
  if (!g) {
    const set = gameNaming ?? 4080000;
    const cards = set === 4080100;
    const w = frame('w-game naming', cards ? 'Open a Match Cards room' : 'Open an Omok room');
    w.append(
      node('p', 'Other players see your title on a sign above you and click it to sit down.', 'hint'),
    );
    if (cards) {
      const pick = node('div', '', 'count');
      pick.append(node('small', 'Cards'));
      for (const n of [12, 20, 30]) {
        const b = button(String(n), () => {
          cardCount = n;
          refreshWindows('game');
        });
        b.setAttribute('aria-pressed', String(cardCount === n));
        pick.append(b);
      }
      w.append(pick);
    }
    w.append(
      nameForm(
        'Room title',
        'Open',
        (text) => send({ type: 'game', op: 'open', id: set, text, ...(cards && { count: cardCount }) }),
        30,
      ),
    );
    return w;
  }
  const w = frame('w-game ' + g.kind, g.title);
  const me = g.seat,
    them = (1 - me) as 0 | 1;
  const sides = [g.owner, g.visitor] as const;
  const piece = (seat: 0 | 1) => {
    const pic = node('span', '', 'piece-pic');
    if (g.omok) iconOf(g.omok.pieces[seat], pic);
    else pic.append(node('b', String(g.cards!.scores[seat])));
    return pic;
  };
  const turnOf = (seat: 0 | 1) => g.playing && (seat === me ? g.yourTurn : !g.yourTurn);
  const head = node('div', '', 'gsides');
  head.append(
    sideCard(sides[me], me === 0 ? 'You · Room owner' : 'You', turnOf(me), piece(me)),
    node('span', 'VS', 'vs'),
    sideCard(
      sides[them],
      them === 0 ? 'Room owner' : g.visitor?.ready ? 'Ready' : g.visitor ? 'Not ready' : 'Open seat',
      turnOf(them),
      sides[them] ? piece(them) : undefined,
    ),
  );
  w.append(head);
  const status = node(
    'p',
    g.playing
      ? g.tieOffer === 'theirs'
        ? `${sides[them]?.name} offers a tie.`
        : g.tieOffer === 'mine'
          ? 'You offered a tie…'
          : g.yourTurn
            ? g.omok
              ? 'Your move: place a piece.'
              : 'Your turn: turn over two cards.'
            : `${sides[them]?.name}'s turn…`
      : g.result
        ? g.result === 'won'
          ? 'You won!'
          : g.result === 'lost'
            ? 'You lost. Ready for another?'
            : 'A tie.'
        : !g.visitor
          ? 'Waiting for someone to sit down.'
          : g.mine
            ? g.visitor.ready
              ? `${g.visitor.name} is ready. Start when you are.`
              : `Waiting for ${g.visitor.name} to get ready.`
            : g.visitor.ready
              ? 'Waiting for the owner to start.'
              : 'Press Ready when you want to play.',
    'gstatus' + (g.yourTurn ? ' go' : '') + (g.result && !g.playing ? ' ' + g.result : ''),
  );
  w.append(status);
  if (g.omok) {
    const board = node('div', '', 'omok-board');
    const n = 15;
    g.omok.board.forEach((v, i) => {
      const cell = node('button', '', 'cell' + (i === g.omok!.last ? ' last' : ''));
      cell.type = 'button';
      cell.setAttribute(
        'aria-label',
        `Row ${Math.floor(i / n) + 1}, column ${(i % n) + 1}` +
          (v ? (v - 1 === me ? ', yours' : ', theirs') : ''),
      );
      if (v) iconOf(g.omok!.pieces[(v - 1) as 0 | 1], cell);
      else cell.disabled = !g.yourTurn;
      cell.onclick = () => send({ type: 'game', op: 'move', index: i });
      board.append(cell);
    });
    w.append(board);
  } else if (g.cards) {
    const cols = g.cards.count === 12 ? 4 : g.cards.count === 20 ? 5 : 6;
    const grid = node('div', '', 'card-grid');
    grid.style.setProperty('--cols', String(cols));
    grid.style.setProperty('--rows', String(g.cards.count / cols));
    const live = g.playing || !!g.result;
    g.cards.faces.forEach((face, i) => {
      const owner = g.cards!.matched[i]!;
      const card = node(
        'button',
        '',
        'card' + (face >= 0 ? ' faceup' : '') + (owner >= 0 ? (owner === me ? ' mine' : ' theirs') : ''),
      );
      card.type = 'button';
      if (face >= 0) iconOf(cardFaces[face % cardFaces.length]!, card);
      card.disabled = !g.yourTurn || face >= 0 || !live;
      card.setAttribute('aria-label', face >= 0 ? 'Card ' + (i + 1) + ', face up' : 'Card ' + (i + 1));
      card.onclick = () => send({ type: 'game', op: 'move', index: i });
      grid.append(card);
    });
    w.append(grid);
  }
  const talk = node('div', '', 'well talk');
  talk.dataset.scroll = 'game-talk';
  for (const line of g.chat) talk.append(node('p', line, line.includes(' : ') ? '' : 'event'));
  queueMicrotask(() => (talk.scrollTop = talk.scrollHeight));
  w.append(
    talk,
    nameForm('Say something', 'Say', (text) => send({ type: 'game', op: 'say', text }), 100),
  );
  const foot = node('footer');
  const act = (
    label: string,
    op: Extract<Command, { type: 'game' }>['op'],
    tone: 'orange' | 'blue' | 'green' | 'red' = 'blue',
  ) => clientButton(label, () => send({ type: 'game', op }), tone);
  if (g.playing) {
    if (g.tieOffer === 'theirs')
      foot.append(act('Accept tie', 'tieyes', 'green'), act('Play on', 'tieno'));
    else {
      const tie = act('Offer tie', 'tie');
      tie.disabled = g.tieOffer === 'mine';
      foot.append(tie);
    }
    foot.append(act('Give up', 'giveup', 'red'));
  } else if (g.mine) {
    if (g.cards) {
      const pick = node('div', '', 'count');
      pick.append(node('small', 'Cards'));
      for (const n of [12, 20, 30]) {
        const b = button(String(n), () => send({ type: 'game', op: 'cards', count: n }));
        b.setAttribute('aria-pressed', String(g.cards.count === n));
        pick.append(b);
      }
      foot.append(pick);
    }
    const start = act('Start', 'start', 'green');
    start.disabled = !g.visitor?.ready;
    foot.append(start);
    if (g.visitor) foot.append(act('Ask to leave', 'kick'));
    foot.append(act('Close room', 'leave', 'red'));
  } else {
    foot.append(
      g.visitor?.ready ? act('Not ready', 'unready') : act('Ready', 'ready', 'green'),
      act('Leave', 'leave', 'red'),
    );
  }
  w.append(foot);
  return w;
}

// ---- Stalls ------------------------------------------------------------------------
// A seller with a store permit sets up a stall in a Free Market room: names it,
// puts goods up in bundles at a price, then opens it. Shoppers click the sign to
// come in, buy and chat. The same window serves both.
let naming = false;
function nameStall() {
  if (crowd?.stall) return;
  naming = true;
  signatures.set('stall', signature('stall'));
  if (desk.has('stall')) refreshWindows('stall');
  else desk.show('stall', { build: () => stallWindow(stats!), at: [0.3, 0.22] });
}
function numberBox(label: string, max: number, value = 1) {
  const n = node('input');
  n.type = 'number';
  n.min = '1';
  n.max = String(max);
  n.value = String(value);
  n.setAttribute('aria-label', label);
  n.title = label;
  return n;
}
/** A number box with a short caption above it. */
function captioned(caption: string, input: HTMLInputElement) {
  const l = node('label', '', 'cap');
  l.append(node('small', caption), input);
  return l;
}
function stallWindow(s: Stats) {
  const st = crowd?.stall;
  if (!st) {
    const w = frame('w-swap w-stall', 'Set up a stall');
    w.append(
      node(
        'p',
        'Shoppers see your title on a sign above you. You stay put while your stall is up.',
        'hint',
      ),
      nameForm('Stall title', 'Set up', (text) => send({ type: 'stall', op: 'open', text }), 40),
    );
    return w;
  }
  const w = frame('w-swap w-stall', st.title);
  const head = node('div', '', 'sthead');
  head.append(
    node('b', st.mine ? 'Your stall' : st.owner + "'s stall"),
    node(
      'small',
      st.open
        ? `${st.visitors.length}/3 shopping${st.visitors.length ? ': ' + st.visitors.join(', ') : ''}`
        : 'Setting up · shoppers can come in once you open',
    ),
  );
  w.append(head);
  const goods = node('div', '', 'well list goods');
  goods.dataset.scroll = 'stall-goods';
  st.listings.forEach((l) => {
    const sold = l.bundles === 0;
    const note = node('span', '', 'note');
    note.append(
      node(
        'small',
        (l.each > 1 ? '× ' + l.each + ' · ' : '') + (sold ? 'Sold out' : l.bundles + ' left'),
      ),
      mesos(l.price),
    );
    const actions: HTMLElement[] = [];
    if (st.mine && !st.open)
      actions.push(
        clientButton('Remove', () => send({ type: 'stall', op: 'unlist', uid: l.uid }), 'blue'),
      );
    if (!st.mine && !sold) {
      const n = numberBox('How many bundles', l.bundles);
      const buy = clientButton('Buy', () =>
        send({ type: 'stall', op: 'buy', uid: l.uid, bundles: Number(n.value) || 1 }),
      );
      buy.disabled = s.meso < l.price;
      buy.title =
        s.meso < l.price ? "You don't have enough mesos." : 'Buy for ' + l.price + ' mesos a bundle';
      if (l.bundles > 1) actions.push(captioned('Bundles', n));
      actions.push(buy);
    }
    const row = tradeRow(l.id, l.name, note, ...actions);
    if (sold) row.classList.add('sold');
    goods.append(row);
  });
  if (!st.listings.length)
    goods.append(
      node(
        'p',
        st.mine ? 'Nothing for sale yet. Add goods from your bag below.' : 'Nothing for sale.',
        'hint',
      ),
    );
  w.append(goods);
  if (st.mine && !st.open) {
    const bag = node('div', '', 'well list');
    bag.dataset.scroll = 'stall-bag';
    const listed = new Set(st.listings.map((l) => l.id));
    for (const item of mine(s)) {
      if (tabOf(item) === 5 || isPermit(item.id)) continue;
      const each = numberBox('How many in each bundle', item.quantity);
      const bundles = numberBox('How many bundles', item.quantity);
      const price = numberBox('Price a bundle, in mesos', 2147483647, 1000);
      price.classList.add('price-in');
      const add = clientButton('Sell', () =>
        send({
          type: 'stall',
          op: 'list',
          uid: item.uid,
          each: Number(each.value) || 1,
          bundles: Number(bundles.value) || 1,
          price: Number(price.value) || 1,
        }),
      );
      add.disabled = st.listings.length >= 16 || (listed.has(item.id) && tabOf(item) === 1);
      bag.append(
        tradeRow(
          item.id,
          item.name,
          item.quantity > 1 ? '× ' + item.quantity : '',
          ...(item.quantity > 1 ? [captioned('Each', each), captioned('Bundles', bundles)] : []),
          captioned('Price', price),
          add,
        ),
      );
    }
    if (!bag.childElementCount) bag.append(node('p', 'Nothing to sell in this tab.', 'hint'));
    const yours = node('section', '', 'yours');
    yours.append(tradeTabs(), bag);
    w.append(yours);
  }
  if (st.open) {
    const talk = node('div', '', 'well talk');
    talk.dataset.scroll = 'stall-talk';
    for (const line of st.chat) talk.append(node('p', line));
    if (!st.chat.length)
      talk.append(
        node(
          'p',
          st.mine ? 'Say hello to your shoppers.' : 'Ask ' + st.owner + ' about the goods.',
          'hint',
        ),
      );
    w.append(
      talk,
      nameForm('Say something', 'Say', (text) => send({ type: 'stall', op: 'chat', text }), 70),
    );
  }
  const foot = node('footer');
  foot.append(node('span', '', 'grow'), mesos(s.meso));
  if (st.mine && !st.open) {
    const open = clientButton('Open stall', () => send({ type: 'stall', op: 'start' }), 'green');
    open.disabled = !st.listings.length;
    foot.append(
      open,
      clientButton('Cancel', () => send({ type: 'stall', op: 'close' }), 'blue'),
    );
  } else
    foot.append(
      clientButton(st.mine ? 'Close stall' : 'Leave', () => send({ type: 'stall', op: 'close' }), 'red'),
    );
  w.append(foot);
  return w;
}

// ---- Settings and the Cash Shop -------------------------------------------------
const artHelp: Record<art.ArtMode, string> = {
  original: "The client's own art and sound everywhere.",
  new: 'Our redrawn art and sound wherever it exists, the original elsewhere.',
  mark: 'Our art where it exists; art still waiting for a replacement is tinted pink.',
};
function settingsWindow() {
  const w = frame('w-settings', 'Settings');
  const v = volume();
  const group = (title: string, ...rows: HTMLElement[]) => {
    const g = node('section', '', 'group');
    g.append(node('h3', title), ...rows);
    return g;
  };
  const slider = (label: string, kind: 'music' | 'effects') => {
    const row = node('label', '', 'slider');
    const range = node('input');
    range.type = 'range';
    range.min = '0';
    range.max = '100';
    range.value = String(Math.round(v[kind] * 100));
    const out = node('output', range.value + '%');
    range.style.setProperty('--fill', range.value + '%');
    range.oninput = () => {
      setVolume(kind, Number(range.value) / 100);
      out.textContent = range.value + '%';
      range.style.setProperty('--fill', range.value + '%');
    };
    // Effects play a sample once the slider is let go.
    range.onchange = () => {
      if (kind === 'effects') sfx('UI/BtMouseClick');
      signatures.set('settings', signature('settings'));
    };
    row.append(node('span', label), range, out);
    return row;
  };
  const switchRow = (label: string, about: string, on: boolean, flip: () => void) => {
    const t = node('label', '', 'toggle');
    const box = node('input');
    box.type = 'checkbox';
    box.checked = on;
    box.onchange = () => {
      flip();
      refreshWindows('settings');
    };
    const text = node('span');
    text.append(node('b', label), node('small', about));
    t.append(box, text);
    return t;
  };
  const artModes = node('div', '', 'seg');
  for (const [mode, label] of [
    ['original', 'Original'],
    ['new', 'New'],
    ['mark', 'Mark gaps'],
  ] as const) {
    const b = button(label, () => {
      art.setArtMode(mode);
      // Item icons in open windows pick up the new art when redrawn.
      refreshWindows(...desk.kinds());
    });
    b.setAttribute('aria-pressed', String(art.artMode() === mode));
    artModes.append(b);
  }
  const sizes = node('div', '', 'seg');
  for (const [n, label] of [
    [0.8, 'Small'],
    [1, 'Normal'],
    [1.15, 'Large'],
    [1.3, 'Larger'],
  ] as const) {
    const b = button(label, () => {
      uiSize = n;
      try {
        localStorage.setItem('razzle.uisize', String(n));
      } catch {
        // The size lasts for this visit.
      }
      uiScale();
      refreshWindows('settings');
    });
    b.setAttribute('aria-pressed', String(uiSize === n));
    sizes.append(b);
  }
  w.append(
    group(
      'Sound',
      switchRow('Sound', 'Music and effects from the game.', soundOn(), () => {
        el('audio').setAttribute('aria-pressed', String(toggle()));
      }),
      slider('Music', 'music'),
      slider('Effects', 'effects'),
    ),
    group('Interface size', sizes),
    group('Art', artModes, node('p', artHelp[art.artMode()], 'hint')),
    group(
      'Screen',
      switchRow(
        'Minimap',
        'The map under the map name. M also toggles it.',
        !el('where').classList.contains('nomap'),
        () => toggleMap(),
      ),
    ),
  );
  return w;
}
let cashData: Extract<Message, { type: 'cash' }> | undefined;
let giftTo = '';
/** The shop's top tabs, by category number (the first digit of a product's serial number). */
const cashCategories: [number, string][] = [
  [1, 'New'],
  [2, 'Equip'],
  [3, 'Use'],
  [5, 'Etc'],
  [6, 'Pet'],
  [7, 'Package'],
];
const cashView = { category: 1, tab: -1, query: '' };
/** How many products a tab lists before asking for a narrower search. */
const cashShown = 120;
const productTab = (sn: number) => ({
  category: Math.floor(sn / 10000000),
  tab: Math.floor(sn / 100000) % 100,
});
function cashWindow(s: Stats) {
  const w = frame('w-trade w-cash', 'Cash Shop');
  const shop = cashData;
  if (!shop?.catalog) {
    w.append(node('p', 'Opening the shop…', 'hint'));
    return w;
  }
  const catalog = shop.catalog;
  const head = node('div', '', 'balance');
  const pts = node('div', '', 'points');
  pts.append(node('small', 'Your NX'), node('b', shop.points.toLocaleString()));
  const ex = node('form', '', 'exchange');
  const n = node('input');
  n.type = 'number';
  n.min = '1';
  n.max = String(Math.min(100000, Math.floor(s.meso / shop.rate)));
  n.placeholder = 'NX to buy';
  n.setAttribute('aria-label', 'NX to buy with mesos');
  const each = `${shop.rate.toLocaleString()} mesos per NX`;
  const cost = node('small', each);
  n.oninput = () =>
    (cost.textContent = n.value
      ? `Costs ${((Number(n.value) || 0) * shop.rate).toLocaleString()} mesos`
      : each);
  ex.append(
    n,
    clientButton('Exchange', () => ex.requestSubmit(), 'orange'),
    cost,
  );
  ex.onsubmit = (e) => {
    e.preventDefault();
    const k = Math.floor(Number(n.value) || 0);
    if (k > 0) send({ type: 'cash', op: 'exchange', n: k });
  };
  head.append(pts, ex);

  // Top tabs, then the chosen tab's sub-tabs, as v55's shop lays them out.
  const counts = new Map<number, number>();
  for (const p of catalog) {
    const c = productTab(p.sn).category;
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  const tops = cashCategories.filter(([c]) => counts.get(c));
  if (!tops.some(([c]) => c === cashView.category)) cashView.category = tops[0]?.[0] ?? 1;
  const tabs = node('div', '', 'tabs');
  tabs.setAttribute('role', 'tablist');
  const draw = () => refreshWindows('cash');
  for (const [c, name] of tops) {
    const b = node('button', '');
    b.type = 'button';
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(c === cashView.category && !cashView.query));
    b.append(name, node('small', String(counts.get(c))));
    b.onclick = () => {
      cashView.category = c;
      cashView.tab = -1;
      cashView.query = '';
      draw();
    };
    tabs.append(b);
  }
  const subs = node('div', '', 'subtabs');
  const inCategory = catalog.filter((p) => productTab(p.sn).category === cashView.category);
  const present = new Set(inCategory.map((p) => productTab(p.sn).tab));
  const named = (shop.tabs ?? []).filter((t) => t.category === cashView.category && present.has(t.tab));
  if (named.length > 1 && !cashView.query)
    for (const t of [{ tab: -1, name: 'All' }, ...named]) {
      const b = clientButton(t.name, () => {
        cashView.tab = t.tab;
        draw();
      });
      b.classList.add('chip');
      if (t.tab === cashView.tab) b.classList.add('on');
      subs.append(b);
    }

  const search = node('input');
  search.type = 'search';
  search.placeholder = 'Search every product';
  search.value = cashView.query;
  search.setAttribute('aria-label', 'Search the Cash Shop');
  search.oninput = () => {
    cashView.query = search.value;
    clearTimeout(cashSearchTimer);
    cashSearchTimer = setTimeout(() => {
      draw();
      const again = document.querySelector<HTMLInputElement>('.w-cash input[type=search]');
      again?.focus();
      again?.setSelectionRange(again.value.length, again.value.length);
    }, 200);
  };
  const words = cashView.query.trim().toLowerCase();
  const shown = (
    words
      ? catalog.filter((p) => p.name.toLowerCase().includes(words))
      : inCategory.filter((p) => cashView.tab < 0 || productTab(p.sn).tab === cashView.tab)
  ).sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || a.sn - b.sn);

  const gift = node('input');
  gift.placeholder = 'Gift to (name)';
  gift.maxLength = 12;
  gift.value = giftTo;
  gift.setAttribute('aria-label', 'Gift recipient');
  gift.oninput = () => (giftTo = gift.value.trim());
  const list = node('div', '', 'well list');
  list.dataset.scroll = 'cash-goods-' + (words ? 'search' : cashView.category + '.' + cashView.tab);
  for (const p of shown.slice(0, cashShown)) {
    const buy = clientButton('Buy', () => send({ type: 'cash', op: 'buy', n: p.sn }), 'orange');
    buy.disabled = shop.points < p.cost;
    const give = clientButton(
      'Gift',
      () => (giftTo ? send({ type: 'cash', op: 'gift', n: p.sn, name: giftTo }) : gift.focus()),
      'blue',
    );
    give.disabled = shop.points < p.cost;
    give.title = "Sends it to the named player's locker";
    const note = node('small');
    note.append(node('b', `${p.cost.toLocaleString()} NX`, 'nx'));
    note.append(' · ' + (p.days ? `${p.days} days` : 'Permanent'));
    list.append(tradeRow(p.id, p.name + (p.count ? ` ×${p.count}` : ''), note, buy, give));
  }
  if (!shown.length) list.append(node('p', words ? 'Nothing by that name.' : 'Nothing here.', 'hint'));
  else if (shown.length > cashShown)
    list.append(node('p', `${shown.length - cashShown} more: search to narrow it down.`, 'hint'));

  const cols = node('div', '', 'cols');
  const goods = node('section', '', 'goods');
  const tools = node('div', '', 'tools');
  tools.append(search, gift);
  goods.append(tabs, subs, tools, list);
  const locker = node('section', '', 'locker');
  const kept = node('div', '', 'well list');
  kept.dataset.scroll = 'cash-locker';
  shop.locker.forEach((i) => {
    const left = i.expires ? Math.max(0, Math.ceil((i.expires - Date.now()) / 86400000)) : 0;
    kept.append(
      tradeRow(
        i.id,
        i.name,
        [
          i.quantity > 1 ? '× ' + i.quantity : '',
          i.expires ? `${left} day${left === 1 ? '' : 's'} left` : 'Ready',
        ]
          .filter(Boolean)
          .join(' · '),
        clientButton('Take', () => send({ type: 'cash', op: 'claim', uid: i.uid }), 'blue'),
      ),
    );
  });
  if (!shop.locker.length)
    kept.append(node('p', 'Your locker is empty. Purchases and gifts arrive here.', 'hint'));
  locker.append(node('h3', `Locker · ${shop.locker.length} / 50`), kept);
  cols.append(goods, locker);
  w.append(head, cols);
  return w;
}
let cashSearchTimer: ReturnType<typeof setTimeout> | undefined;

// ---- Admin window -------------------------------------------------------------
// Administrators search the game data and act on it: spawn monsters, give
// items, warp, set job, level, stats and skills, and switch behaviours.
type AdminTab = 'spawn' | 'items' | 'warp' | 'character' | 'behaviour' | 'server' | 'players' | 'log';
type Settings = Extract<Message, { type: 'settings' }>;
type Found = Extract<Message, { type: 'search' }>['results'][number];
const adminState: {
  tab: AdminTab;
  query: Record<string, string>;
  results: Record<string, Found[]>;
  picked: Record<string, Found | undefined>;
  count: number;
  settings?: Settings;
  mod?: Moderation;
  muteFor: number;
  banFor: number;
  reason: string;
} = {
  tab: 'spawn',
  query: {},
  results: {},
  picked: {},
  count: 1,
  muteFor: 10,
  banFor: 1440,
  reason: '',
};
type Moderation = Extract<Message, { type: 'moderation' }>;
let adminList: HTMLElement | undefined,
  searchTimer = 0;
const tabKind: Partial<Record<AdminTab, 'mob' | 'item' | 'map' | 'skill'>> = {
  spawn: 'mob',
  items: 'item',
  warp: 'map',
  character: 'skill',
};
function admin(
  op: Extract<Command, { type: 'admin' }>['op'],
  rest: Omit<Extract<Command, { type: 'admin' }>, 'type' | 'op'> = {},
) {
  send({ type: 'admin', op, ...rest });
}
function search(kind: 'mob' | 'item' | 'map' | 'skill' | 'job', query: string) {
  clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => admin('search', { kind, query }), 120);
}
function found(msg: Extract<Message, { type: 'search' }>) {
  adminState.results[msg.kind] = msg.results;
  if (msg.kind === 'job') return refreshWindows('admin');
  const picked = adminState.picked[msg.kind];
  if (picked && !msg.results.some((r) => r.id === picked.id)) adminState.picked[msg.kind] = undefined;
  if (adminList?.isConnected && adminList.dataset.kind === msg.kind) {
    fillResults(adminList, msg.kind);
    refreshAction();
  }
}
function fillResults(list: HTMLElement, kind: string) {
  const rows = adminState.results[kind] ?? [];
  const picked = adminState.picked[kind];
  list.replaceChildren(
    ...rows.map((r) => {
      const b = button('', () => {
        adminState.picked[kind] = r;
        for (const o of list.children) o.classList.toggle('picked', o === b);
        refreshAction();
      });
      b.className = 'result' + (picked?.id === r.id ? ' picked' : '');
      const pic = node('span', '', 'pic');
      if (kind === 'item') iconOf(r.id, pic);
      if (kind === 'mob')
        void art.ready<Record<string, art.Sprite[]>>(`/wz/mob/${r.id}.json`).then((a) => {
          const f = a && (a.stand ?? a.fly ?? a.move ?? Object.values(a)[0]);
          if (f?.[0]) pic.prepend(picture(f[0].src));
        });
      if (kind === 'skill') pic.append(skillPicture(r.id));
      b.append(pic, node('b', r.name), node('small', [r.note, '#' + r.id].filter(Boolean).join(' · ')));
      b.ondblclick = () => primary();
      return b;
    }),
  );
  if (!rows.length)
    list.append(node('p', adminState.query[kind] ? 'No matches.' : 'Type to search.', 'hint'));
}
let refreshAction = () => {};
let primary = () => {};
function adminWindow(s: Stats) {
  const w = frame('w-admin', 'Admin');
  const flags = s.admin!;
  const tabs = node('div', '', 'tabs');
  const names: [AdminTab, string][] = [
    ['spawn', 'Spawn'],
    ['items', 'Items'],
    ['warp', 'Warp'],
    ['character', 'Character'],
    ['behaviour', 'Behaviour'],
    ['server', 'Server'],
    ['players', 'Players'],
    ['log', 'Log'],
  ];
  for (const [t, name] of names) {
    const b = button(name, () => {
      adminState.tab = t;
      refreshWindows('admin');
    });
    b.setAttribute('aria-selected', String(adminState.tab === t));
    tabs.append(b);
  }
  const body = node('div', '', 'well body');
  body.dataset.scroll = 'admin-body';
  const tab = adminState.tab,
    kind = tabKind[tab];
  const number = (value: number, min: number, max: number, label: string) => {
    const n = node('input');
    n.type = 'number';
    n.min = String(min);
    n.max = String(max);
    n.value = String(value);
    n.setAttribute('aria-label', label);
    return n;
  };
  const row = (...children: (HTMLElement | string)[]) => {
    const r = node('div', '', 'line');
    r.append(...children);
    return r;
  };
  if (kind && tab !== 'character') {
    const q = node('input');
    q.type = 'search';
    q.placeholder = {
      mob: 'Search monsters by name or id',
      item: 'Search items by name or id',
      map: 'Search maps by name or id',
      skill: '',
    }[kind];
    q.value = adminState.query[kind] ?? '';
    q.oninput = () => {
      adminState.query[kind] = q.value;
      search(kind, q.value);
    };
    q.onkeydown = (e) => {
      if (e.key === 'Enter') primary();
    };
    const list = node('div', '', 'results');
    list.dataset.kind = kind;
    list.dataset.scroll = 'results-' + kind;
    adminList = list;
    fillResults(list, kind);
    if (!adminState.results[kind]) search(kind, q.value);
    body.append(q, list);
    const act = node('div', '', 'line act');
    const count = number(adminState.count, 1, tab === 'spawn' ? 30 : 1000, 'Count');
    count.onchange = () => (adminState.count = Math.max(1, Number(count.value) || 1));
    const go = clientButton(tab === 'spawn' ? 'Spawn' : tab === 'items' ? 'Give' : 'Warp', () =>
      primary(),
    );
    refreshAction = () => {
      const p = adminState.picked[kind] ?? adminState.results[kind]?.[0];
      go.disabled = !p;
      go.textContent =
        (tab === 'spawn' ? 'Spawn ' : tab === 'items' ? 'Give ' : 'Go to ') + (p?.name ?? '');
      go.title = p ? p.name + ' #' + p.id : 'Search for something first';
    };
    primary = () => {
      const p = adminState.picked[kind] ?? adminState.results[kind]?.[0];
      if (!p) return;
      const n = Math.max(1, Number(count.value) || 1);
      if (tab === 'spawn') admin('spawn', { id: p.id, value: n });
      else if (tab === 'items') admin('item', { id: p.id, value: n });
      else admin('warp', { id: p.id });
    };
    refreshAction();
    if (tab !== 'warp') act.append(node('span', '×', 'times'), count);
    act.append(go);
    if (tab === 'spawn')
      act.append(
        clientButton('Defeat all here', () => admin('clearMobs'), 'blue'),
        clientButton('Provoke nearby', () => admin('provoke'), 'blue'),
      );
    body.append(act);
    if (tab === 'items') {
      const meso = number(10000, -2147483648, 2147483647, 'Mesos');
      body.append(
        row(
          node('b', 'Mesos'),
          meso,
          clientButton('Add', () => admin('meso', { value: Number(meso.value) || 0 }), 'blue'),
        ),
      );
    }
  } else if (tab === 'character') {
    const jobsFound = adminState.results.job;
    if (!jobsFound) search('job', '');
    const job = node('select');
    job.setAttribute('aria-label', 'Job');
    for (const j of jobsFound ?? [{ id: s.job, name: jobs[s.job] ?? 'Job ' + s.job }])
      job.add(new Option(j.name + (j.note ? ' · ' + j.note : ''), String(j.id), false, j.id === s.job));
    job.onchange = () => admin('job', { id: Number(job.value) });
    const level = number(s.level, 1, 200, 'Level');
    level.onchange = () => admin('level', { value: Number(level.value) || 1 });
    body.append(row(node('b', 'Job'), job), row(node('b', 'Level'), level));
    const grid = node('div', '', 'stats');
    for (const [key, name] of [
      ['str', 'STR'],
      ['dex', 'DEX'],
      ['int', 'INT'],
      ['luk', 'LUK'],
      ['maxHp', 'Max HP'],
      ['maxMp', 'Max MP'],
      ['ap', 'AP'],
      ['sp', 'SP'],
      ['fame', 'Fame'],
    ] as const) {
      const n = number(s[key], key === 'fame' ? -30000 : 0, key.startsWith('max') ? 30000 : 32767, name);
      n.onchange = () => admin('stat', { key, value: Number(n.value) || 0 });
      const cell = node('label');
      cell.append(node('span', name), n);
      grid.append(cell);
    }
    body.append(grid);
    body.append(
      row(
        clientButton('Heal', () => admin('heal'), 'green'),
        clientButton('Master all skills', () => admin('maxSkills')),
      ),
      row(
        clientButton('Best gear for my level', () => admin('gear', { value: 1 }), 'blue'),
        clientButton('Best gear in the game', () => admin('gear', { value: 0 }), 'blue'),
      ),
      row(
        clientButton(
          'Max out: level 200, top stats, all skills, best gear',
          () => admin('maxOut'),
          'green',
        ),
      ),
      node(
        'p',
        'Gear is picked for the job above, one piece a slot, each with the best roll the game allows. What you wore goes to your bag.',
        'hint',
      ),
    );
    // Skills for the current job, with a level box each.
    const list = node('div', '', 'results skills');
    list.dataset.scroll = 'admin-skills';
    for (const k of s.skills) {
      const r = node('div', '', 'result');
      const pic = node('span', '', 'pic');
      pic.append(skillPicture(k.id));
      const lv = number(k.level, 0, k.top ?? k.max, k.name + ' level');
      lv.onchange = () => admin('skill', { id: k.id, value: Number(lv.value) || 0 });
      r.append(pic, node('b', k.name), node('small', 'max ' + (k.top ?? k.max)), lv);
      list.append(r);
    }
    if (!s.skills.length) list.append(node('p', 'This job has no skills.', 'hint'));
    body.append(node('h3', 'Skills'), list);
  } else if (tab === 'server') body.append(...serverTab());
  else if (tab === 'players') body.append(...playersTab());
  else if (tab === 'log') body.append(...logTab());
  else {
    for (const [key, name, about] of [
      ['autoLoot', 'Auto-loot', 'Pick up drops within reach as they land.'],
      ['godMode', 'God mode', 'Monsters cannot hurt you.'],
      ['oneHit', 'One-hit kills', 'Every hit defeats its monster.'],
    ] as const) {
      const t = node('label', '', 'toggle');
      const box = node('input');
      box.type = 'checkbox';
      box.checked = flags[key];
      box.onchange = () => admin('flag', { key, on: box.checked });
      const text = node('span');
      text.append(node('b', name), node('small', about));
      t.append(box, text);
      body.append(t);
    }
  }
  w.append(tabs, body);
  return w;
}

// The Players and Log tabs: moderate who is online, announce to the world,
// work through player reports and read what administrators have done.
function mod(
  op: Extract<Command, { type: 'mod' }>['op'],
  rest: Omit<Extract<Command, { type: 'mod' }>, 'type' | 'op'> = {},
) {
  send({ type: 'mod', op, ...rest });
}
const lengths: [number, string][] = [
  [10, '10 minutes'],
  [60, '1 hour'],
  [1440, '1 day'],
  [10080, '7 days'],
  [43200, '30 days'],
  [0, 'Forever'],
];
function lengthPick(value: number, label: string, onChange: (n: number) => void, forever = true) {
  const sel = node('select');
  sel.setAttribute('aria-label', label);
  for (const [n, text] of lengths) {
    if (!n && !forever) continue;
    const o = node('option', text);
    o.value = String(n);
    o.selected = n === value;
    sel.append(o);
  }
  sel.onchange = () => onChange(Number(sel.value));
  return sel;
}
const lengthName = (n: number) => lengths.find(([m]) => m === n)?.[1].toLowerCase() ?? n + ' minutes';
function playersTab(): HTMLElement[] {
  const m = adminState.mod;
  if (!m) {
    mod('list');
    return [node('p', 'Loading players…', 'hint')];
  }
  const out: HTMLElement[] = [];
  // Announce to everyone in the world.
  const shout = node('form', '', 'line act');
  const text = node('input');
  text.placeholder = 'Announce to everyone in the world';
  text.maxLength = 180;
  text.setAttribute('aria-label', 'Announcement');
  shout.append(
    text,
    clientButton('Announce', () => shout.requestSubmit(), 'orange'),
  );
  shout.onsubmit = (e) => {
    e.preventDefault();
    if (text.value.trim()) mod('broadcast', { text: text.value.trim() });
    text.value = '';
  };
  const opts = node('div', '', 'line mod-opts');
  const reason = node('input');
  reason.placeholder = 'Ban reason (shown to them)';
  reason.maxLength = 120;
  reason.value = adminState.reason;
  reason.oninput = () => (adminState.reason = reason.value);
  opts.append(
    node('span', 'Mute', 'hint'),
    lengthPick(adminState.muteFor, 'Mute length', (n) => (adminState.muteFor = n), false),
    node('span', 'Ban', 'hint'),
    lengthPick(adminState.banFor, 'Ban length', (n) => (adminState.banFor = n)),
  );
  out.push(shout, opts, reason);
  const ban = (name: string) => {
    if (
      confirm(`Ban ${name} ${adminState.banFor ? 'for ' + lengthName(adminState.banFor) : 'for good'}?`)
    )
      mod('ban', { name, minutes: adminState.banFor, text: adminState.reason });
  };
  const list = node('div', '', 'mod-list');
  list.dataset.scroll = 'mod-players';
  const self = field?.self;
  for (const p of m.players) {
    const r = node('div', '', 'mod-row');
    const head = node('div', '', 'who');
    const name = node('b', p.name);
    if (p.admin) name.append(node('span', 'Admin', 'tag'));
    if (p.muted) name.append(node('span', 'Muted', 'tag muted'));
    head.append(name, node('small', `Lv. ${p.level} ${jobName(p.job)} · ${p.map} · Ch. ${p.channel}`));
    const acts = node('div', '', 'acts');
    if (p.id !== self) {
      acts.append(
        button('Go to', () => mod('goto', { name: p.name }), 'chip'),
        button('Bring', () => mod('summon', { name: p.name }), 'chip'),
        p.muted
          ? button('Unmute', () => mod('unmute', { name: p.name }), 'chip')
          : button('Mute', () => mod('mute', { name: p.name, minutes: adminState.muteFor }), 'chip'),
        button('Kick', () => mod('kick', { name: p.name }), 'chip warn'),
        button('Ban', () => ban(p.name), 'chip danger'),
      );
    } else acts.append(node('small', 'You', 'hint'));
    r.append(head, acts);
    list.append(r);
  }
  // Anyone by name, online or not: lift bans and mutes, or ban an absent player.
  const byName = node('form', '', 'line act');
  const who = node('input');
  who.placeholder = 'Any character by name';
  who.maxLength = 12;
  who.setAttribute('aria-label', 'Character name');
  byName.onsubmit = (e) => e.preventDefault();
  const named = (fn: (name: string) => void) => () => who.value.trim() && fn(who.value.trim());
  byName.append(
    who,
    button(
      'Unban',
      named((name) => mod('unban', { name })),
      'chip',
    ),
    button(
      'Unmute',
      named((name) => mod('unmute', { name })),
      'chip',
    ),
    button('Ban', named(ban), 'chip danger'),
  );
  const refresh = clientButton('Refresh', () => mod('list'), 'blue');
  out.push(node('h3', `Online · ${m.players.length}`), list, node('h3', 'By name'), byName, refresh);
  return out;
}
const ago = (at: number) => {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  return s < 60
    ? 'just now'
    : s < 3600
      ? Math.floor(s / 60) + 'm ago'
      : s < 86400
        ? Math.floor(s / 3600) + 'h ago'
        : Math.floor(s / 86400) + 'd ago';
};
function logTab(): HTMLElement[] {
  const m = adminState.mod;
  if (!m) {
    mod('list');
    return [node('p', 'Loading the log…', 'hint')];
  }
  const reports = node('div', '', 'mod-list');
  for (const r of m.reports) {
    const card = node('div', '', 'report');
    const head = node('div', '', 'who');
    head.append(
      node('b', `${r.author ?? '?'} reported ${r.target ?? '?'}`),
      node('small', `${reportTypes[r.type] ?? 'Report'} · ${ago(r.at)}`),
    );
    card.append(
      head,
      node('p', r.description || 'No details.'),
      button('Resolve', () => mod('resolve', { id: r.id }), 'chip'),
    );
    reports.append(card);
  }
  if (!m.reports.length) reports.append(node('p', 'No open reports.', 'hint'));
  const audit = node('div', '', 'audit');
  audit.dataset.scroll = 'mod-audit';
  for (const a of m.audit) {
    const row = node('div', '', 'entry');
    row.title = new Date(a.at).toLocaleString();
    row.append(
      node('small', ago(a.at)),
      node('b', a.actor),
      node('span', a.action, 'act'),
      node('span', a.detail, 'detail'),
    );
    audit.append(row);
  }
  if (!m.audit.length) audit.append(node('p', 'Nothing yet.', 'hint'));
  return [
    node('h3', `Reports · ${m.reports.length}`),
    reports,
    node('h3', 'Administrator actions'),
    audit,
    clientButton('Refresh', () => mod('list'), 'blue'),
  ];
}

// The Server tab: live world rates, the ticker and server rules.
type SettingKey = keyof Settings['values'];
function setting(key: SettingKey, value: number | string | boolean) {
  send({ type: 'server', key, value });
}
function serverTab(): HTMLElement[] {
  const st = adminState.settings;
  if (!st) {
    send({ type: 'server' });
    return [node('p', 'Loading settings…', 'hint')];
  }
  const v = st.values;
  const head = node('div', '', 'srv-head');
  head.append(
    node('b', st.name),
    node(
      'small',
      st.saved
        ? 'Changes apply at once and are saved to the settings file.'
        : 'Changes apply at once until the server restarts.',
    ),
  );
  const rates = node('div', '', 'rates');
  for (const [key, name] of [
    ['ExperienceRate', 'EXP'],
    ['MesoRate', 'Mesos'],
    ['DropRate', 'Drops'],
    ['SpawnRate', 'Spawns'],
  ] as const) {
    const r = node('div', '', 'rate');
    const n = node('input');
    n.type = 'number';
    n.min = '0';
    n.max = '1000';
    n.step = '0.1';
    n.value = String(v[key]);
    n.setAttribute('aria-label', name + ' rate');
    n.onchange = () => {
      const x = Number(n.value);
      if (n.value !== '' && Number.isFinite(x)) setting(key, x);
    };
    const field = node('label', '', 'val');
    field.append(n, node('span', '×'));
    const presets = node('div', '', 'presets');
    for (const x of [1, 2, 5, 10, 50]) {
      const b = button(x + '×', () => setting(key, x), 'chip');
      b.classList.toggle('on', v[key] === x);
      presets.append(b);
    }
    r.append(node('b', name), field, presets);
    rates.append(r);
  }
  // What one NX of Cash Shop points costs, in mesos.
  {
    const r = node('div', '', 'rate');
    const n = node('input');
    n.type = 'number';
    n.min = '1';
    n.max = '1000000';
    n.step = '1';
    n.value = String(v.NxPrice);
    n.setAttribute('aria-label', 'Mesos per NX');
    n.onchange = () => {
      const x = Math.round(Number(n.value));
      if (n.value !== '' && x >= 1) setting('NxPrice', x);
    };
    const field = node('label', '', 'val');
    field.append(n, node('span', 'mesos'));
    const presets = node('div', '', 'presets');
    for (const x of [10, 100, 1000]) {
      const b = button(x.toLocaleString(), () => setting('NxPrice', x), 'chip');
      b.classList.toggle('on', v.NxPrice === x);
      presets.append(b);
    }
    r.append(node('b', 'NX price'), field, presets);
    rates.append(r);
  }
  const all = node('div', '', 'line');
  all.append(node('span', 'EXP, mesos and drops', 'hint'));
  for (const x of [1, 2, 5, 10])
    all.append(
      clientButton(
        x + '×',
        () => {
          for (const k of ['ExperienceRate', 'MesoRate', 'DropRate'] as const) setting(k, x);
        },
        'blue',
      ),
    );
  const ticker = node('input');
  ticker.type = 'text';
  ticker.maxLength = 200;
  ticker.placeholder = 'Scrolling message for everyone in ' + st.name;
  ticker.value = String(v.TickerMessage);
  ticker.setAttribute('aria-label', 'Ticker message');
  ticker.onkeydown = (e) => {
    if (e.key === 'Enter') setting('TickerMessage', ticker.value);
  };
  const tick = node('div', '', 'line');
  tick.append(
    ticker,
    clientButton('Set', () => setting('TickerMessage', ticker.value)),
    clientButton('Clear', () => setting('TickerMessage', ''), 'blue'),
  );
  // Game master events on this channel: open one, then start or stop it.
  const command = (text: string) => send({ type: 'chat', text: '!' + text });
  const open = node('div', '', 'line');
  open.append(node('span', 'Open', 'hint'));
  for (const [kind, name] of [
    ['ola', 'Ola Ola'],
    ['fitness', 'Fitness Test'],
    ['ox', 'OX Quiz'],
    ['jewel', 'Find the Jewel'],
    ['coconut', 'Coconut Harvest'],
    ['snowball', 'Snowball'],
  ] as const)
    open.append(clientButton(name, () => command('event ' + kind), 'blue'));
  const run = node('div', '', 'line');
  run.append(
    node('span', 'Players join through Paul, Jean, Martin or Tony.', 'hint'),
    clientButton('Start', () => command('event start')),
    clientButton('Stop', () => command('event stop'), 'blue'),
  );
  const rules: HTMLElement[] = [];
  for (const [key, name, about] of [
    ['EnableCharacterCreation', 'Character creation', 'Players in this world can make new characters.'],
    ['EnableAutoRegister', 'Auto-registration', 'Signing in with a new name creates the account.'],
    ['EnableMultiLeveling', 'Multi-levelling', 'A big EXP gain can raise several levels at once.'],
    ['RequireJobTrials', 'Job trials', 'Job advancements need the instructor’s trial first.'],
  ] as const) {
    const t = node('label', '', 'toggle');
    const box = node('input');
    box.type = 'checkbox';
    box.checked = v[key] === true;
    box.onchange = () => setting(key, box.checked);
    const text = node('span');
    text.append(node('b', name), node('small', about));
    t.append(box, text);
    rules.push(t);
  }
  return [
    head,
    node('h3', 'Rates'),
    rates,
    all,
    node('h3', 'Ticker'),
    tick,
    node('h3', 'Events'),
    open,
    run,
    node('h3', 'Rules'),
    ...rules,
  ];
}
// The world's scrolling ticker across the top of the screen.
/** Why the server ended the session, shown when the connection closes. */
let kicked: string | undefined;
/** An administrator's announcement across the top of the screen for a while. */
let announceTimer = 0;
function announce(text: string) {
  const box = el('announce');
  box.textContent = text;
  box.hidden = false;
  box.classList.remove('show');
  void box.offsetWidth;
  box.classList.add('show');
  clearTimeout(announceTimer);
  announceTimer = window.setTimeout(() => (box.hidden = true), 9000);
}
function ticker(text: string) {
  const bar = el('ticker');
  bar.hidden = !text;
  const span = bar.querySelector('span')!;
  span.textContent = text;
  span.style.animationDuration = Math.max(12, text.length * 0.28) + 's';
}

// The shortcut menu above the status bar lists every window with its key.
function shortcutMenu() {
  const pop = el('sb-pop');
  if (pop.matches(':popover-open')) return pop.hidePopover();
  pop.replaceChildren(
    ...(Object.keys(keyset.winNames) as WinKey[])
      .filter((k) => k !== 'admin' || stats?.admin)
      .map((k) => {
        const b = button('', () => {
          pop.hidePopover();
          openWindow(k);
        });
        b.append(node('span', keyset.winNames[k]));
        const keys = boundKeys({ t: 'win', k });
        if (keys.length) b.append(node('kbd', keys[0]));
        return b;
      }),
  );
  if (desk.kinds().length) {
    const all = button('Close all windows', () => {
      pop.hidePopover();
      desk.closeAll();
    });
    all.classList.add('quiet');
    pop.append(all);
  }
  pop.showPopover();
  const r = el('sb-short').getBoundingClientRect();
  pop.style.left = Math.max(8, r.right - pop.offsetWidth) + 'px';
  pop.style.top = r.top - pop.offsetHeight - 8 + 'px';
}

function keyDown(e: KeyboardEvent) {
  if (!field || e.metaKey) return;
  // After "Set key", the next key press takes the binding.
  if (pending) {
    e.preventDefault();
    const b = pending;
    pending = undefined;
    if (e.code !== 'Escape') bind(e.code, b);
    else say('Cancelled binding ' + pendingName + '.');
    refreshWindows();
    return;
  }
  if (document.activeElement === message) {
    if (e.key === 'Escape') message.blur();
    return;
  }
  // Modal panels such as NPC chat and the menu handle their own keys.
  if (dialog.open) return;
  const target = e.target instanceof HTMLElement ? e.target : document.body;
  // Typing in a window's field, such as the admin search, stays in the field.
  if (target.closest('input, select, textarea')) {
    if (e.code === 'Escape') target.blur();
    return;
  }
  if (e.code === 'Tab' || e.altKey) return;
  // A control reached with Tab takes Enter and Space; Escape returns to the game.
  if (target.closest('.fw') && target.tagName === 'BUTTON' && (e.code === 'Enter' || e.code === 'Space'))
    return;
  e.preventDefault();
  if (e.repeat) return;
  keys.add(e.code);
  movement();
  switch (e.code) {
    case 'Enter':
    case 'NumpadEnter':
      reset();
      message.focus();
      return;
    case 'Escape':
      if (target.closest('.fw')) target.blur();
      else if (!desk.closeTop()) menu();
      return;
    case 'KeyW':
    case 'ArrowUp':
      action('portal');
      return;
  }
  const b = keymap.get(e.code);
  if (b) run(b);
}
window.addEventListener('keydown', keyDown);
window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  movement();
});
window.addEventListener('blur', reset);
// The game owns the right mouse button: the browser's own menu never opens, on
// the field, the windows, the chat or the sign-in screens. It is caught before
// anything else, so controls with their own right-click action (key caps clear
// their binding) still get it.
window.addEventListener('contextmenu', (e) => e.preventDefault(), { capture: true });
// Held attack, pick-up and skill keys repeat, as in the client. Pick-up
// repeats fastest, so walking over a floor of loot with it held takes it all.
let repeatTick = 0;
setInterval(() => {
  repeatTick++;
  for (const code of keys) {
    const b = keymap.get(code);
    if (!b) continue;
    if (b.t === 'act' && b.k === 'loot') action('loot');
    else if (b.t === 'act' && b.k === 'attack' && repeatTick % 2 === 0) action('attack');
    else if (b.t === 'skill' && repeatTick % 4 === 0) run(b);
  }
}, 95);
// Chat goes to the map by default. The button beside the box picks the party,
// guild or buddies instead, and /p, /g, /b, /a, /w name and /r (reply to the
// last whisper) pick for one line.
let chatTo: Exclude<ChatTarget, 'whisper'> = 'all';
let lastWhisper = '';
const chatNames: Record<Exclude<ChatTarget, 'all' | 'whisper'>, string> = {
  party: 'Party',
  guild: 'Guild',
  buddy: 'Buddy',
};
const chatOrder = ['all', 'party', 'guild', 'buddy'] as const;
const chatButton = el('sb-target');
chatButton.onclick = () => {
  chatTo = chatOrder[(chatOrder.indexOf(chatTo) + 1) % chatOrder.length]!;
  showChatTarget();
};
function showChatTarget() {
  chatButton.textContent = chatTo === 'all' ? 'All' : chatNames[chatTo];
  chatButton.className = 'c-' + chatTo;
}
el('chat').onsubmit = (e) => {
  e.preventDefault();
  let text = message.value.trim();
  message.value = '';
  message.blur();
  if (!text) return;
  let to: ChatTarget = chatTo;
  let name: string | undefined;
  const m = /^\/(p|g|b|a|w|r)(?:\s+|$)(.*)$/i.exec(text);
  if (m) {
    const key = m[1]!.toLowerCase();
    text = m[2]!.trim();
    if (key === 'w') {
      const w = /^(\S+)\s+(.+)$/.exec(text);
      if (!w) return log('Whisper with /w name message.');
      [name, text] = [w[1]!, w[2]!];
      to = 'whisper';
    } else if (key === 'r') {
      if (!lastWhisper) return log('Nobody has whispered to you yet.');
      [name, to] = [lastWhisper, 'whisper'];
    } else
      to = ({ p: 'party', g: 'guild', b: 'buddy', a: 'all' } as const)[key as 'p' | 'g' | 'b' | 'a'];
    if (!text) return;
  }
  send({ type: 'chat', text, ...(to !== 'all' && { to }), ...(name && { name }) });
};
message.onfocus = reset;
// An item dragged out of the bag and let go over the field is dropped there.
el('world').addEventListener('dragover', (e) => {
  if (!e.dataTransfer?.types.includes(itemDrag)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
});
el('world').addEventListener('drop', (e) => {
  const uid = e.dataTransfer?.getData(itemDrag);
  if (!uid) return;
  e.preventDefault();
  dropItem(Number(uid));
});
el('world').addEventListener('pointerup', (e) => {
  const sign = scene.signAt(e.clientX, e.clientY);
  if (sign)
    return send(
      sign.kind === 'stall'
        ? { type: 'stall', op: 'visit', id: sign.owner }
        : { type: 'game', op: 'visit', id: sign.owner },
    );
  const npc = scene.npcAt(e.clientX, e.clientY);
  if (npc) return send({ type: 'npc', id: npc });
  const who = scene.playerAt(e.clientX, e.clientY);
  if (who) playerMenu(who.id, e.clientX, e.clientY);
});

el('close').onclick = close;
// Clicking a window's button hands the keys back to the game, so Space jumps
// instead of pressing the button again.
el('desk').addEventListener('pointerup', () =>
  queueMicrotask(() => {
    const a = document.activeElement as HTMLElement | null;
    if (a && el('desk').contains(a) && !a.closest('input, select')) a.blur();
  }),
);
// In modal panels the arrows move between buttons, and 1 to 9 pick an NPC's options.
dialog.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).tagName === 'INPUT') return;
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
// ---- The countdown for timed maps and party quests ----
let clockEnd = 0,
  clockTimer = 0;
function clock(seconds: number) {
  const box = document.getElementById('clock')!;
  clearInterval(clockTimer);
  box.hidden = seconds <= 0;
  if (seconds <= 0) return;
  clockEnd = performance.now() + seconds * 1000;
  const draw = () => {
    const left = Math.max(0, Math.ceil((clockEnd - performance.now()) / 1000));
    box.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    box.classList.toggle('low', left <= 30);
    if (!left) clearInterval(clockTimer);
  };
  draw();
  clockTimer = window.setInterval(draw, 250);
}

// Everything the login screens and windows use is defined by now.
void setupLobby();
