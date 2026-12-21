// Trading with another player.
import type { Community, Stats } from '../browser/messages.ts';
import { node } from './page.ts';
import { clientButton, frame, iconOf, mesos, qtyBox } from './parts.ts';
import { attachTip } from './tooltip.ts';
import { my } from './state.ts';
import { crowd } from './friends.ts';
import { send } from './controls.ts';
import { mine, tradeRow, tradeTabs } from './shops.ts';
import { tabOf } from './bag.ts';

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
      attachTip(slot, { id: i.id, name: i.name, quantity: i.quantity }, () => my.stats, iconOf);
      if (i.quantity > 1) slot.append(node('span', String(i.quantity), 'qty'));
    }
    grid.append(slot);
  }
  const purse = node('div', '', 'purse');
  purse.append(node('small', me ? 'You offer' : 'They offer'), mesos(o?.meso ?? 0));
  side.append(head, grid, purse);
  return side;
}

export function swapWindow(s: Stats) {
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
