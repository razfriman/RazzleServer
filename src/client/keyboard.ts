// What each key does, the dock that shows it, and the window to change it.
import type { Binding, WinKey } from './keys.ts';
import type { Stats } from '../browser/messages.ts';
import * as keyset from './keys.ts';
import { keymap, macros, my } from './state.ts';
import { macroFace, macroName } from './macrowindow.ts';
import { faceOf, faces, freeFaces } from './faces.ts';
import { refreshWindows } from './windows.ts';
import { button, el, node, say } from './page.ts';
import { clientButton, frame, iconOf, pngPath, skillPicture } from './parts.ts';
import * as art from './art.ts';
import { confirmThen } from './panel.ts';
import { boundKeys, run, reset } from './controls.ts';
import { timers } from './hud.ts';
import { tabOf } from './bag.ts';

// Every key outside movement and the system keys runs its binding: an action,
// a window, a skill or an item. Bindings are dragged onto keys or set by
// pressing a key after "Set key".

export let pendingName = '',
  dragging = false;

/** The key or palette entry picked in the Key setting window, waiting for its pair. */
export let keyPick: { code?: string; binding?: Binding } = {};

export function nameOf(b: Binding) {
  switch (b.t) {
    case 'act':
      return keyset.actNames[b.k];
    case 'win':
      return keyset.winNames[b.k];
    case 'skill':
      return my.stats?.skills.find((k) => k.id === b.id)?.name ?? 'Skill';
    case 'item':
      return my.stats?.items.find((i) => i.id === b.id)?.name ?? b.name ?? 'Item ' + b.id;
    case 'macro':
      return macroName(b.n);
    case 'face':
      return faceName(b.n);
  }
}

const faceName = (n: number) => faces[n - 1]!.replace(/^./, (l) => l.toUpperCase());

function bound() {
  reset();
  my.keyVersion++;
  refreshDock();
  refreshWindows();
}

export function bind(code: string, b: Binding | undefined) {
  if (code in keyset.fixed)
    return say(keyset.label(code) + ' is kept for ' + (keyset.fixed[code] || 'the game') + '.');
  if (!keyset.bindable(code)) return say('Choose another key.');
  const old = keymap.get(code);
  const owner = my.field?.self;
  const apply = () => {
    if (my.field?.self !== owner || old !== keymap.get(code)) return;
    keymap.set(code, b);
    if (b) say(nameOf(b) + ' → ' + keyset.label(code));
    bound();
  };
  if (old && b && !keyset.same(old, b))
    confirmThen(
      'Replace ' + nameOf(old) + ' on ' + keyset.label(code) + ' with ' + nameOf(b) + '?',
      apply,
    );
  else apply();
}

/** Wait for the next key press and bind it. */
export function bindNext(b: Binding, name: string) {
  my.pending = b;
  pendingName = name;
  say('Press a key for ' + name + ' · Esc to cancel');
  refreshWindows();
}

// Drag and drop between inventory, skills, quick slots and key caps.
export const dragType = 'application/x-razzle-binding';

export function carry(source: HTMLElement, b: Binding, from?: string) {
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
    if (!dragging) return;
    const { b, from } = JSON.parse(data) as { b: Binding; from?: string };
    if (from === code || !keyset.isBinding(b)) return;
    if (from) {
      // Moving a binding swaps it with whatever the key held.
      keymap.set(from, keymap.get(code));
      keymap.set(code, b);
      bound();
    } else bind(code, b);
  };
}

const shortWin: Partial<Record<WinKey, string>> = { equip: 'Equip', keys: 'Keys' };

/** The picture for a binding: an item or skill icon, or a short label. */
function face(b: Binding | undefined, into: HTMLElement) {
  if (!b) return;
  if (b.t === 'item') {
    iconOf(b.id, into);
    const n =
      my.stats?.items.filter((i) => i.id === b.id && i.slot > 0).reduce((t, i) => t + i.quantity, 0) ??
      0;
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
  const sprite = my.looks?.look && art.faces(my.looks.look)?.[faces[n - 1]!]?.[0];
  if (!sprite) return into.append(node('em', faceName(n)));
  const img = node('img', '', 'expression');
  img.src = pngPath(sprite.src);
  img.alt = '';
  img.draggable = false;
  into.append(img);
}

/** A key cap: shows and runs its binding, takes drops, and drags its binding away. */
export function keyCap(code: string, where: 'dock' | 'board') {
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

export function refreshDock() {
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

let pad = false;
function exportLayout() {
  const a = node('a');
  const url = URL.createObjectURL(new Blob([keymap.serialize()], { type: 'application/json' }));
  a.download = 'razzle-keys.json';
  a.href = url;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function importLayout() {
  const picker = node('input');
  picker.type = 'file';
  picker.accept = '.json';
  const owner = my.field?.self;
  picker.onchange = async () => {
    const file = picker.files?.[0];
    if (!file || file.size > 65536) return say('Choose a layout smaller than 64 KB.');
    const text = await file.text().catch(() => '');
    if (my.field?.self !== owner) return;
    confirmThen('Replace this character’s keyboard and controller layout?', () => {
      if (my.field?.self !== owner) return;
      if (!keymap.restore(text)) return say('Invalid layout. Your current bindings are unchanged.');
      keyPick = {};
      bound();
      say('Layout imported.');
    });
  };
  picker.click();
}

// The Key setting window: a keyboard of caps over a palette of everything
// that can be bound. Drag between them, or click one and then the other.
export function keyWindow(s: Stats) {
  const w = frame('w-keys', 'Key setting');
  const bar = node('div', '', 'key-tools');
  for (const [i, title] of ['Keyboard', 'Controller'].entries()) {
    const selected = pad === !!i;
    const pick = clientButton(
      title,
      () => {
        pad = !!i;
        keyPick = {};
        refreshWindows('keys');
      },
      selected ? 'orange' : 'blue',
    );
    pick.setAttribute('aria-pressed', String(selected));
    bar.append(pick);
  }
  bar.append(clientButton('Import', importLayout, 'blue'), clientButton('Export', exportLayout, 'blue'));
  const board = node('div', '', 'board');
  if (pad) board.append(node('b', 'Standard controller · Left stick uses the D-pad bindings.'));
  for (const row of pad ? keyset.padLayout : keyset.layout) {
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
      const keys = boundKeys(b);
      chip.classList.toggle('used', keys.length > 0);
      const pic = node('span', '', 'pic');
      draw(pic);
      chip.append(pic, node('span', name, 'name'));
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
  w.append(bar, board, palette, foot);
  return w;
}
