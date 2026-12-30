// Moving and acting: keys, touch buttons and clicks on the world.
import type { Action, Command } from '../browser/messages.ts';
import type { MoveKind } from './predict.ts';
import type { ActKey, Binding } from './keys.ts';
import { Input, padButtons } from './input.ts';
import { timers } from './hud.ts';
import { desk, keymap, minimap, my, scene } from './state.ts';
import { sfx, tone } from './sound.ts';
import { openWindow, refreshWindows } from './windows.ts';
import { runMacro } from './macrowindow.ts';
import { specialKind } from './cashitems.ts';
import { isScroll } from './scrolls.ts';
import { useItem } from './special.ts';
import { dialog, el, log, message, say } from './page.ts';
import * as keyset from './keys.ts';
import { bind, pendingName } from './keyboard.ts';
import { menu, padDialog } from './menu.ts';
import { dropItem, itemDrag } from './bag.ts';
import { playerMenu } from './friends.ts';

export function send(msg: Command) {
  if (msg.type === 'login') my.credentials = msg;
  // Nothing pressed while the connection is down should happen when it is back.
  if (my.socket?.readyState === WebSocket.OPEN) my.socket.send(JSON.stringify(msg));
}

/** Press a movement key: here first, then on the server, which checks it. */
function move(kind: MoveKind, dir: -1 | 0 | 1 = 0) {
  const done = my.predictor?.input(kind, dir, performance.now());
  const n = done && { n: done.n };
  if (kind === 'walk' || kind === 'climb') send({ type: kind, dir, ...n });
  else {
    send({ type: 'action', key: kind, ...n });
    if (done?.jumped) sfx('Game/Jump');
  }
}

export function action(key: Action) {
  if (key === 'jump' || key === 'drop') move(key);
  else send({ type: 'action', key });
  if (key === 'jump') tone(530, 0.13);
  if (key === 'attack') tone(160, 0.08);
}

const input = new Input({
  move: movement,
  run: perform,
  cooldown: (id, now) => timers.remaining(id, now),
  waiting: (ms) => say('Skill ready in ' + (ms / 1000).toFixed(1) + 's.'),
  falling: (now) => keymap.bufferJumps && !!my.predictor?.falling(now),
});
let timer: number | undefined;
function schedule() {
  clearTimeout(timer);
  const due = input.next;
  if (due === Infinity) return;
  timer = window.setTimeout(
    () => {
      input.tick(performance.now());
      schedule();
    },
    Math.max(1, Math.min(2147483647, Math.ceil(due - performance.now()))),
  );
}

function press(source: string, b: Binding) {
  if (!my.field || dialog.open || my.socket?.readyState !== WebSocket.OPEN) return;
  input.press(source, b, performance.now());
  schedule();
}
function release(source: string) {
  input.release(source);
  schedule();
}
/** Quick slot clicks and keyboard/pointer activations share the same timing. */
export function run(b: Binding) {
  press('click', b);
  release('click');
}

export function reset() {
  input.clear();
  schedule();
  movement();
}

/** Keep walking across a portal, but discard old buffered inputs. */
export function enteredField() {
  input.clear(true);
  schedule();
  movement();
}

function movement() {
  const next = input.has('left') ? -1 : input.has('right') ? 1 : 0;
  if (next !== my.direction) {
    my.direction = next;
    move('walk', next);
  }
  // Up and down climb ladders and ropes from the client data.
  const climb = input.has('up') ? -1 : input.has('down') ? 1 : 0;
  if (climb !== my.vertical) {
    my.vertical = climb;
    move('climb', climb);
  }
}

function perform(b: Binding) {
  switch (b.t) {
    case 'act':
      if (b.k === 'map') return toggleMap();
      if (b.k === 'left' || b.k === 'right' || b.k === 'up' || b.k === 'down') return;
      return action(b.k);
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
        const item = my.stats?.items.find((i) => i.id === b.id && i.slot > 0);
        return item ? useItem(item) : log('None left.');
      }
      return send({ type: 'use', id: b.id });
    }
  }
}

scene.minimap = minimap;

export function toggleMap(show = el('where').classList.contains('nomap')) {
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

export function boundKeys(b: Binding) {
  return [...new Set(keymap.keysFor((x) => keyset.same(x, b)).map(keyset.label))];
}

function assign(code: string) {
  const b = my.pending;
  my.pending = undefined;
  if (code !== 'Escape') bind(code, b);
  else say('Cancelled binding ' + pendingName + '.');
  refreshWindows();
}

function keyDown(e: KeyboardEvent) {
  if (!my.field || e.metaKey) return;
  // After "Set key", the next key press takes the binding.
  if (my.pending) {
    e.preventDefault();
    if (!e.repeat) assign(e.code);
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
  }
  const arrow = Object.hasOwn(keyset.arrows, e.code) ? keyset.arrows[e.code] : undefined;
  const b = arrow ? { t: 'act' as const, k: arrow } : keymap.get(e.code);
  if (b) press(e.code, b);
}

window.addEventListener('keydown', keyDown);

window.addEventListener('keyup', (e) => {
  release(e.code);
});

window.addEventListener('blur', reset);

// The game owns the right mouse button: the browser's own menu never opens, on
// the field, the windows, the chat or the sign-in screens. It is caught before
// anything else, so controls with their own right-click action (key caps clear
// their binding) still get it.
window.addEventListener('contextmenu', (e) => e.preventDefault(), { capture: true });

document.addEventListener('visibilitychange', () => {
  if (document.hidden) reset();
});
document.addEventListener('focusin', (e) => {
  if (e.target instanceof HTMLElement && e.target.closest('input, select, textarea, [contenteditable]'))
    reset();
});

// Poll only while a standard controller is connected. Keep tracking its edges
// when a menu is open, so a held button cannot carry through to the field.
let padFrame = 0;
const pads = new Map<number, number>();
function pollPads() {
  padFrame = 0;
  const all = navigator.getGamepads();
  for (const pad of all) {
    if (!pad || pad.mapping !== 'standard') continue;
    const previous = pads.get(pad.index) ?? 0;
    const buttons = padButtons(pad, previous);
    pads.set(pad.index, buttons);
    if (previous === buttons) continue;
    const modal = dialog.open;
    const binding = my.pending;
    for (let i = 15; i >= 0; i--) {
      const bit = 1 << i;
      if (!((previous ^ buttons) & bit)) continue;
      const code = 'Pad' + i;
      const source = pad.index + ':' + code;
      if (!(buttons & bit)) release(source);
      else if (
        document.hasFocus() &&
        !document.activeElement?.closest('input, select, textarea, [contenteditable]')
      ) {
        if (modal) {
          if (dialog.open) padDialog(i);
        } else if (binding) {
          if (my.pending) assign(code);
        } else {
          const b = keymap.get(code);
          if (b) press(source, b);
        }
      }
    }
  }
  if (pads.size) padFrame = requestAnimationFrame(pollPads);
}
window.addEventListener('gamepadconnected', () => {
  if (!padFrame) padFrame = requestAnimationFrame(pollPads);
});
window.addEventListener('gamepaddisconnected', ({ gamepad }) => {
  pads.delete(gamepad.index);
  for (let i = 0; i < 16; i++) release(gamepad.index + ':Pad' + i);
});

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

// Clicking a window's button hands the keys back to the game, so Space jumps
// instead of pressing the button again.
el('desk').addEventListener('pointerup', () =>
  queueMicrotask(() => {
    const a = document.activeElement as HTMLElement | null;
    if (a && el('desk').contains(a) && !a.closest('input, select')) a.blur();
  }),
);

document.addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('button')) {
    sfx('UI/BtMouseClick');
    tone(740);
  }
});

for (const btn of document.querySelectorAll<HTMLButtonElement>('#touch button')) {
  const b: Binding = { t: 'act', k: (btn.dataset.action ?? btn.id) as ActKey };
  btn.onpointerdown = (e) => {
    if (e.button !== 0) return;
    btn.setPointerCapture(e.pointerId);
    press('pointer:' + e.pointerId, b);
  };
  btn.onlostpointercapture = (e) => release('pointer:' + e.pointerId);
  // Keyboard and assistive technology clicks have no pointer-down.
  btn.onclick = (e) => {
    if (e.detail === 0) run(b);
  };
}
