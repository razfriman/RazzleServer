import type { Action, Command, Event as Message, Stats, MapView } from '../browser/messages.ts';
import { hero } from './sprites.ts';
import { Scene } from './scene.ts';
import { tone, toggle } from './sound.ts';

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const dialog = document.querySelector('dialog')!,
  content = el('content'),
  message = el<HTMLInputElement>('message');
const game = el('game'),
  home = el('home'),
  scene = new Scene(el('world'));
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
let direction = 0;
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
}
function close() {
  if (modal === 'dialogue' || modal === 'shop') action('cancel');
  dialog.close();
  modal = '';
}
function panel(title: string, kind = 'menu', canClose = true) {
  reset();
  modal = kind;
  el('close').hidden = !canClose;
  dialog.querySelector('h1')!.textContent = title;
  content.replaceChildren();
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
function drawAvatar(canvas: HTMLCanvasElement, style: number) {
  const c = canvas.getContext('2d')!;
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
    drawAvatar(view, c.style);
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
    drawAvatar(canvas, i);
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
  content.append(node('p', stats.meso.toLocaleString() + ' mesos'));
  stats.items.forEach((item, index) => {
    const row = node('div', '', 'row');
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
function receive(msg: Message) {
  switch (msg.type) {
    case 'hello':
      hello = msg;
      el('status').classList.add('online');
      el('server').textContent = msg.world + '  ·  Online';
      play.disabled = signin.disabled = false;
      el('register').hidden = !msg.register;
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
      } else if (!msg.characters.length && msg.create) create();
      else choose();
      break;
    case 'field':
      modal = '';
      close();
      home.hidden = true;
      game.hidden = false;
      reset();
      el('toast').textContent = '';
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
      if (me && el('avatar').dataset.style !== String(me.style)) {
        drawAvatar(el('avatar'), me.style);
        el('avatar').dataset.style = String(me.style);
      }
      break;
    }
    case 'stats':
      update(msg);
      break;
    case 'strike':
      scene.strike(msg.id);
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
}
function keyDown(e: KeyboardEvent) {
  if (!field || dialog.open || e.altKey || e.metaKey) return;
  if (document.activeElement === message) {
    if (e.key === 'Escape') message.blur();
    return;
  }
  if (e.code === 'Tab') return;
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
      bag();
      break;
    case 'KeyK':
      skills();
      break;
    case 'KeyV':
      cast();
      break;
    case 'KeyC':
      attributes();
      break;
    case 'Escape':
      menu();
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
el('audio').onclick = () => el('audio').setAttribute('aria-pressed', String(toggle()));
el('fullscreen').onclick = () => {
  void (
    document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
  ).catch(() => say('Fullscreen is unavailable.'));
};
if (!document.fullscreenEnabled) el('fullscreen').hidden = true;
el('help').onclick = help;
document.addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('button')) tone(740);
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
