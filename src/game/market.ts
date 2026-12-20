// The Trading Post: a world-wide market in the spirit of the client's MTS.
// A seller lists an item at a price; it leaves their bag and waits in the
// database, so it can sell while they are away. Buyers anywhere in the world
// pay the price; the seller collects it, less the commission, next visit.
// Unsold items come back after a week. Every step is one transaction, so an
// item is never both sold and returned, or bought twice.
import type { Listing } from '../server/store.ts';
import { maxMeso, tab, type Item } from './character.ts';
import { canTrade, grant, remove } from './inventory.ts';
import type { Player } from './player.ts';
import { update } from '../protocol/character.ts';

export const market = {
  /** Kept from each sale, as a meso sink. */
  commission: 0.05,
  days: 7,
  /** Open listings a character may have at once. */
  limit: 10,
  page: 12,
};

const detail = (i: Item) => ({
  id: i.id,
  quantity: i.quantity,
  ...(i.bonus && { bonus: i.bonus }),
  ...(i.slots !== undefined && { slots: i.slots }),
  ...(i.successes !== undefined && { successes: i.successes }),
});
const now = (p: Player) => p.channel.now();

/** What the Trading Post window shows: one page of a tab, and your own listings. */
export function marketView(p: Player, tabIndex: number, query: string, page: number) {
  const { store, c } = p;
  const found = store.marketSearch(c.world, now(p), tabIndex, query, page, market.page);
  const row = (l: Listing) => ({
    id: l.id,
    item: detail(l.item),
    name: l.name,
    price: l.price,
    seller: l.sellerName,
    expires: l.expires,
    mine: l.seller === c.id,
  });
  return {
    tab: tabIndex,
    query,
    page,
    pages: Math.max(1, Math.ceil(found.total / market.page)),
    results: found.listings.map(row),
    mine: store.marketMine(c.id, now(p)).map((l) => ({
      ...row(l),
      status: l.status,
      buyer: l.buyerName,
      proceeds: l.proceeds,
    })),
    rules: { commission: market.commission, days: market.days, limit: market.limit },
  };
}

/** Put some of an inventory item up for sale. Returns why not, or nothing. */
export function sell(p: Player, item: Item | undefined, quantity: number, price: number) {
  const { c, data, store } = p;
  if (!item || item.slot <= 0 || !c.items.includes(item)) return 'Pick an item from your bag.';
  const ref = data.items.get(item.id);
  if (!canTrade(ref) || item.serial) return 'That item cannot be sold on the Trading Post.';
  if (!Number.isInteger(price) || price < 1 || price > maxMeso)
    return 'Set a price from 1 to 2,147,483,647 mesos.';
  const n = tab(item.id) === 1 || ref.IsRechargeable ? item.quantity : quantity;
  if (!Number.isInteger(n) || n < 1 || n > item.quantity) return 'You do not have that many.';
  if (store.marketMine(c.id, now(p)).filter((l) => l.status === 'open').length >= market.limit)
    return `You can have ${market.limit} items for sale at once.`;
  const copy = structuredClone(c);
  const own = copy.items.find((i) => i.slot === item.slot && tab(i.id) === tab(item.id))!;
  const sold = { ...structuredClone(own), quantity: n };
  const change = remove(copy, own, n);
  store.listForSale(
    copy,
    sold,
    data.names.Items[item.id] ?? 'Item ' + item.id,
    price,
    now(p),
    market.days,
  );
  Object.assign(c, copy);
  p.send(change);
}

/** Buy a listing. Returns why not, or nothing. */
export function buy(p: Player, id: number) {
  const { c, data, store } = p;
  const l = store.marketListing(id);
  if (!l || l.status !== 'open' || l.expires <= now(p) || l.item.id === undefined)
    return 'That item has already sold.';
  if (l.seller === c.id) return 'That is your own listing. Take it back from My listings.';
  if (c.meso < l.price) return "You don't have enough mesos.";
  const copy = structuredClone(c);
  const changes = grant(copy, data, l.item.id, l.item.quantity, l.item);
  if (!changes) return 'Make room in your inventory first.';
  copy.meso -= l.price;
  const proceeds = l.price - Math.floor(l.price * market.commission);
  if (!store.buyListing(id, copy, proceeds, now(p))) return 'That item has already sold.';
  Object.assign(c, copy);
  for (const w of changes) p.send(w);
  p.send(update(c, 'meso'));
  p.social.online
    .get(l.seller)
    ?.notice(
      `Your ${l.name} sold on the Trading Post for ${l.price.toLocaleString('en')} mesos. Collect them there.`,
    );
}

/** Collect a sale's mesos, or take back an unsold or returned item. Returns why not, or nothing. */
export function settle(p: Player, id: number) {
  const { c, data, store } = p;
  const l = store.marketListing(id);
  if (!l || l.seller !== c.id || l.status === 'done') return 'Nothing to collect there.';
  const copy = structuredClone(c);
  if (l.status === 'sold') {
    if (copy.meso + l.proceeds > maxMeso) return 'You are carrying too many mesos to collect that.';
    copy.meso += l.proceeds;
    if (!store.settleListing(id, copy, ['sold'], now(p))) return 'Nothing to collect there.';
    Object.assign(c, copy);
    p.send(update(c, 'meso'));
    return;
  }
  const changes = grant(copy, data, l.item.id, l.item.quantity, l.item);
  if (!changes) return 'Make room in your inventory first.';
  if (!store.settleListing(id, copy, ['open', 'returned'], now(p))) return 'That item has already sold.';
  Object.assign(c, copy);
  for (const w of changes) p.send(w);
}
