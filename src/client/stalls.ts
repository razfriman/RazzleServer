// Player stalls.
import type { Stats } from '../browser/messages.ts';
import { crowd } from './friends.ts';
import { desk, my } from './state.ts';
import { refreshWindows, signature, signatures } from './windows.ts';
import { node } from './page.ts';
import { clientButton, frame, mesos } from './parts.ts';
import { nameForm } from './panel.ts';
import { send } from './controls.ts';
import { mine, tradeRow, tradeTabs } from './shops.ts';
import { tabOf } from './bag.ts';
import { isPermit } from './cashitems.ts';

// A seller with a store permit sets up a stall in a Free Market room: names it,
// puts goods up in bundles at a price, then opens it. Shoppers click the sign to
// come in, buy and chat. The same window serves both.

export function nameStall() {
  if (crowd?.stall) return;
  my.naming = true;
  signatures.set('stall', signature('stall'));
  if (desk.has('stall')) refreshWindows('stall');
  else desk.show('stall', { build: () => stallWindow(my.stats!), at: [0.3, 0.22] });
}

export function numberBox(label: string, max: number, value = 1) {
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
export function captioned(caption: string, input: HTMLInputElement) {
  const l = node('label', '', 'cap');
  l.append(node('small', caption), input);
  return l;
}

export function stallWindow(s: Stats) {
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
