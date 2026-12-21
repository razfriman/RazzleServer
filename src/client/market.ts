// The Trading Post.
import type { Command, Event as Message, Stats } from '../browser/messages.ts';
import { send } from './controls.ts';
import { clientButton, frame, iconOf, mesos } from './parts.ts';
import { my } from './state.ts';
import { button, node } from './page.ts';
import { refreshWindows } from './windows.ts';
import { mine, tradeRow, tradeTabs } from './shops.ts';
import { attachTip, detail } from './tooltip.ts';
import { tabNames, tabOf } from './bag.ts';
import { nameForm } from './panel.ts';
import { captioned, numberBox } from './stalls.ts';

// The world's market: browse what others sell by tab and name, list your own
// items at a price, and collect your mesos or take back what didn't sell.
export type MarketMsg = Extract<Message, { type: 'market' }>;

export let marketMode: 'browse' | 'sell' | 'mine' = 'browse';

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

export function marketWindow(s: Stats) {
  const w = frame('w-trade w-market', 'Trading Post');
  const m = my.marketData;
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
    attachTip(pic, { ...l.item, name: l.name }, () => my.stats, iconOf);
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
