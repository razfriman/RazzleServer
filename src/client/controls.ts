// Moving and acting: keys, touch buttons and clicks on the world.
import type { Action, Command } from '../browser/messages.ts';
import type { MoveKind } from './predict.ts';
import type { Binding } from './keys.ts';
import { desk, keymap, keys, minimap, my, scene } from './state.ts';
import { sfx, tone } from './sound.ts';
import { openWindow, refreshWindows } from './windows.ts';
import { runMacro } from './macrowindow.ts';
import { specialKind } from './cashitems.ts';
import { isScroll } from './scrolls.ts';
import { useItem } from './special.ts';
import { dialog, el, log, message, say } from './page.ts';
import * as keyset from './keys.ts';
import { bind, pendingName } from './keyboard.ts';
import { menu } from './menu.ts';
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

export function reset() {
  keys.clear();
  if (my.direction) {
    my.direction = 0;
    move('walk');
  }
  if (my.vertical) {
    my.vertical = 0;
    move('climb');
  }
}

export function movement() {
  const next =
    keys.has('ArrowLeft') || keys.has('KeyA') ? -1 : keys.has('ArrowRight') || keys.has('KeyD') ? 1 : 0;
  if (next !== my.direction) {
    my.direction = next;
    move('walk', next);
  }
  // Up and down climb ladders and ropes from the client data.
  const climb =
    keys.has('ArrowUp') || keys.has('KeyW') ? -1 : keys.has('ArrowDown') || keys.has('KeyS') ? 1 : 0;
  if (climb !== my.vertical) {
    my.vertical = climb;
    move('climb', climb);
  }
}

const downward = () => keys.has('ArrowDown') || keys.has('KeyS');

export function run(b: Binding) {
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

function keyDown(e: KeyboardEvent) {
  if (!my.field || e.metaKey) return;
  // After "Set key", the next key press takes the binding.
  if (my.pending) {
    e.preventDefault();
    const b = my.pending;
    my.pending = undefined;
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
