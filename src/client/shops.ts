// Shops and storage.
import type { Event as Message, Stats } from '../browser/messages.ts';
import { desk, my } from './state.ts';
import { action, send } from './controls.ts';
import { crowd } from './friends.ts';
import { refreshWindows, signature, signatures } from './windows.ts';
import { sfx } from './sound.ts';
import { button, node } from './page.ts';
import { tabNames, tabOf } from './bag.ts';
import { clientButton, frame, iconOf, mesos, qtyBox } from './parts.ts';
import { attachTip } from './tooltip.ts';

// Both open beside the inventory: what the NPC offers or keeps on the left,
// your own items on the right. Closing the window ends the conversation.
export type ShopMsg = Extract<Message, { type: 'shop' }>;

export type VaultMsg = Extract<Message, { type: 'storage' }>;

export let tradeTab = 2;

desk.onClose = (kind) => {
  if ((kind === 'shop' || kind === 'storage') && !my.quietClose) action('cancel');
  if (kind === 'trade' && !my.quietClose && crowd?.trade) send({ type: 'trade', op: 'cancel' });
  if (kind === 'messenger' && !my.quietClose && crowd?.messenger)
    send({ type: 'messenger', op: 'leave' });
  if (kind === 'game') {
    if (my.gameNaming !== undefined && !crowd?.game) my.gameNaming = undefined;
    if (!my.quietClose && crowd?.game) send({ type: 'game', op: 'leave' });
  }
  if (kind === 'stall') {
    my.naming = false;
    if (!my.quietClose && crowd?.stall) send({ type: 'stall', op: 'close' });
  }
};

export function openTrade(kind: 'shop' | 'storage') {
  closeTrade(kind);
  const first = !desk.has(kind);
  signatures.set(kind, signature(kind));
  desk.show(kind, {
    build: () => (kind === 'shop' ? shopWindow(my.stats!) : storageWindow(my.stats!)),
    at: [0.3, 0.2],
  });
  if (first) sfx('UI/DlgNotice');
}

/** Close shop and storage windows without ending a conversation the server already moved past. */
export function closeTrade(except = '') {
  my.quietClose = true;
  for (const k of ['shop', 'storage']) if (k !== except) desk.close(k);
  my.quietClose = false;
}

export function tradeTabs() {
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

export function tradeRow(
  id: number,
  name: string,
  note: HTMLElement | string,
  ...actions: HTMLElement[]
) {
  const r = node('div', '', 'trow');
  const pic = node('span', '', 'pic');
  iconOf(id, pic);
  pic.tabIndex = 0;
  attachTip(pic, { id, name }, () => my.stats, iconOf);
  const text = node('div', '', 'text');
  text.append(node('b', name), typeof note === 'string' ? node('small', note) : note);
  r.append(pic, text, ...actions);
  return r;
}

export function mine(s: Stats) {
  return s.items
    .filter((item) => item.slot > 0 && tabOf(item) === tradeTab)
    .sort((a, b) => a.slot - b.slot);
}

function shopWindow(s: Stats) {
  const shop = my.shopData!;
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
  const v = my.vaultData!;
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
