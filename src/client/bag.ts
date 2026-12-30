// Equipment and inventory, and what can be done with an item in them.
import { petSprite } from './sprites.ts';
import type { Stats } from '../browser/messages.ts';
import { button, content, log, node, say } from './page.ts';
import { clientButton, drawPortrait, frame, iconOf } from './parts.ts';
import { isPermit } from './cashitems.ts';
import { isGameSet } from './minigames.ts';
import { isScroll, scrollFits } from './scrolls.ts';
import { boundKeys, send } from './controls.ts';
import { bindNext, carry } from './keyboard.ts';
import { attachTip, detail } from './tooltip.ts';
import { my } from './state.ts';
import { useItem } from './special.ts';
import { scrollWindow } from './scrollwindow.ts';
import { close, panel } from './panel.ts';
import { refreshWindows } from './windows.ts';
import * as art from './art.ts';

export type Item = Stats['items'][number];

/** Closeness a pet needs to reach each level after the first. */
const petCloseness = [
  0, 1, 3, 6, 14, 31, 60, 108, 181, 287, 434, 632, 891, 1224, 1642, 2161, 2793, 3557, 4467, 5542, 6801,
  8263, 9950, 11882, 14084, 16578, 19391, 22547, 26074, 30000,
];

export const tabNames = ['Equip', 'Use', 'Setup', 'Etc', 'Cash'];

export const tabOf = (item: Item) => Math.floor(item.id / 1000000);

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
  attachTip(b, item, () => my.stats, iconOf);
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
export const reportTypes = ['Other', 'Hacking', 'Abuse', 'Scamming', 'Botting'];

export const itemDrag = 'application/x-razzle-item';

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
export const itemOf = (uid: number) => my.stats?.items.find((i) => i.uid === uid);

/** Drop an item from the bag, asking how many when it is a stack. */
export function dropItem(uid: number) {
  const item = itemOf(uid);
  if (!item || item.slot <= 0) return;
  if (item.quantity <= 1) return send({ type: 'dropItem', uid, quantity: 1 });
  askAmount('Drop ' + item.name, 'How many do you want to drop?', 1, item.quantity, item.quantity, (n) =>
    send({ type: 'dropItem', uid, quantity: n }),
  );
}

function dropMesos() {
  const have = my.stats?.meso ?? 0;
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

export let bagTab = 2;

// The mount's side: the mount and its saddle.
const mountSlots: [number, number, number, string][] = [
  [-18, 1, 1, 'Mount'],
  [-19, 1, 2, 'Saddle'],
];

let equipTab: 'character' | 'pet' | 'mount' = 'character';

export function equipWindow(s: Stats) {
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
  const followers = s.items
    .filter((it) => it.pet?.out)
    .sort((a, b) => (a.pet?.order ?? 0) - (b.pet?.order ?? 0));
  const pet = followers[0];
  const steed = s.items.find((it) => it.slot === -18);
  if (equipTab === 'pet') {
    if (pet) drawPet(face, pet.id, s.items.find((it) => it.slot === -14)?.id);
  } else if (equipTab === 'mount') {
    if (steed) drawMount(face, steed.id, s.items.find((it) => it.slot === -19)?.id);
  } else {
    if (my.looks) drawPortrait(face, my.looks);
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
  if (equipTab === 'pet' && pet?.pet) {
    if (followers.length > 1) {
      const team = node('div', '', 'petwords');
      team.append(node('small', 'Choose who leads, eats and wears the hat'));
      for (const it of followers) {
        const info = it.pet!;
        const choose = button(
          (it === pet ? '★ ' : '') + info.name + ' · ' + info.fullness + '%',
          () => send({ type: 'petLead', uid: it.uid }),
          'chip',
        );
        choose.disabled = it === pet;
        choose.title = 'Level ' + info.level + ' · Closeness ' + info.closeness;
        team.append(choose);
      }
      equip.append(team);
    }
    equip.append(petWords(pet.id, pet.pet));
  }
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
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, canvas.width, canvas.height);
  petSprite(c, pet, canvas.width / 2, canvas.height * 0.83, 10);
  if (!art.available) return;
  if (attempt < 40) setTimeout(() => canvas.isConnected && drawPet(canvas, pet, hat, attempt + 1), 100);
}

export function inventoryWindow(s: Stats) {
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
