// The Cash Shop.
import { cards, hiredMerchants, merchantSlots, schedule, treats } from './benefits.ts';
import type { Stats } from '../browser/messages.ts';
import { clientButton, frame } from './parts.ts';
import { my } from './state.ts';
import { node } from './page.ts';
import { send } from './controls.ts';
import { refreshWindows } from './windows.ts';
import { tradeRow } from './shops.ts';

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

export function cashWindow(s: Stats) {
  const w = frame('w-trade w-cash', 'Cash Shop');
  const shop = my.cashData;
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
    const card = cards.get(p.id);
    if (!card?.hours) note.append(' · ' + (p.days ? `${p.days} days` : 'Permanent'));
    if (hiredMerchants.has(p.id)) note.append(' · +' + merchantSlots + ' Trading Post slots (once)');
    if (card) note.append(' · ' + schedule(card));
    if (treats.has(p.id)) note.append(' · All pets, +100 closeness');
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
    const hours = i.expires ? Math.max(0, Math.ceil((i.expires - Date.now()) / 3600000)) : 0;
    const left = Math.ceil(hours / 24);
    kept.append(
      tradeRow(
        i.id,
        i.name,
        [
          i.quantity > 1 ? '× ' + i.quantity : '',
          i.expires
            ? hours < 24
              ? `${hours}h left`
              : `${left} day${left === 1 ? '' : 's'} left`
            : 'Ready',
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
