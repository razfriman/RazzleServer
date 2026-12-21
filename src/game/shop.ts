import { type Reader, Writer } from '../protocol/packet.ts';
import { In, Out } from '../protocol/opcodes.ts';
import { itemData, permanent, update } from '../protocol/character.ts';
import type { Store } from '../server/store.ts';
import { newUid, tab, type Item, type Character } from './character.ts';
import type { Data } from './data.ts';
import { grant, remove } from './inventory.ts';
import { permits, specials } from './data.ts';
import type { Player } from './player.ts';

export interface Wallet {
  points: number;
  wishlist: number[];
  items: Item[];
}
/** A product the shop sells: its item, how many, price in NX and days it lasts (0 for ever). */
export interface Offer {
  item: number;
  count: number;
  cost: number;
  days?: number;
  gender: number;
  priority: number;
}
/** Products of our own, beside v55's: the Baby Dragon Garnox's quests need. */
const extras = new Map<number, Offer>([
  [90000001, { item: 5000029, count: 1, cost: 4900, gender: 2, priority: 9 }],
]);
/**
 * What the shop sells: equipment the game lets a character wear (hats through
 * capes, and the pet's hats and skill pieces; not rings, whose name tags,
 * chat balloons and couple effects aren't drawn, or cash weapons), and the cash
 * items that do something here.
 */
const sellable = (id: number) => {
  const kind = Math.floor(id / 10000);
  return (
    (tab(id) === 1 && ((kind >= 100 && kind <= 110) || kind === 180 || kind === 181)) ||
    specials.has(id) ||
    permits.includes(id) ||
    (id >= 5000000 && id < 5010000) ||
    id === 5380000 ||
    id === 5460000
  );
};
const catalogs = new WeakMap<Data, Map<number, Offer>>();
/** v55's catalogue (Etc/Commodity.img), by serial number, kept to what works here. */
export function catalogue(data: Data) {
  let found = catalogs.get(data);
  if (!found) {
    found = new Map();
    for (const p of data.cashShop.products)
      if (sellable(p.item) && data.items.get(p.item)?.IsCash)
        found.set(p.sn, {
          item: p.item,
          count: p.count,
          cost: p.price,
          ...(p.days && { days: p.days }),
          gender: p.gender,
          priority: p.priority,
        });
    for (const [sn, offer] of extras) if (data.items.has(offer.item)) found.set(sn, offer);
    catalogs.set(data, found);
  }
  return found;
}
const packet = (code: number) => new Writer(Out.CashShopOperation).u8(code);
const failure = (code: number) => [packet(33).u8(code).i32(0)];
const balance = (w: Wallet) => new Writer(Out.CashShopAmounts).i32(0).i32(w.points);
function cashItem(w: Writer, c: Character, i: Item) {
  return w
    .i64(BigInt(i.uid))
    .i32(c.account)
    .i32(0)
    .i32(i.id)
    .i32(i.product ?? 0)
    .i16(i.quantity)
    .string(i.pet?.name ?? '', 13)
    .i64(i.expires ? BigInt(i.expires) : permanent)
    .i32(0);
}
function wish(wallet: Wallet, changed = false) {
  const w = packet(changed ? 32 : 30);
  for (let i = 0; i < 10; i++) w.i32(wallet.wishlist[i] ?? 0);
  return w;
}
function current(store: Store, c: Character, now: number) {
  const wallet = store.wallet(c.world, c.account);
  wallet.items = wallet.items.filter((i) => !i.expires || i.expires > now);
  return wallet;
}
function buy(
  store: Store,
  data: Data,
  c: Character,
  wallet: Wallet,
  sn: number,
  now: number,
  recipient = c.account,
) {
  const product = catalogue(data).get(sn);
  if (!product || !data.items.get(product.item)?.IsCash || wallet.points < product.cost) return;
  const destination = recipient === c.account ? wallet : store.wallet(c.world, recipient);
  destination.items = destination.items.filter((i) => !i.expires || i.expires > now);
  if (destination.items.length >= 50) return;
  const item: Item = {
    id: product.item,
    quantity: product.count,
    product: sn,
    slot: 0,
    uid: newUid(),
    cash: true,
  };
  if (product.days) item.expires = now + product.days * 86400000;
  wallet.points -= product.cost;
  destination.items.push(item);
  store.saveWallet(
    c,
    wallet,
    destination === wallet ? undefined : { account: recipient, wallet: destination },
  );
  return item;
}
function withdraw(store: Store, data: Data, c: Character, wallet: Wallet, item: Item) {
  const copy = structuredClone(c);
  const changes = grant(copy, data, item.id, item.quantity, item);
  if (!changes) return;
  wallet.items.splice(wallet.items.indexOf(item), 1);
  store.saveWallet(copy, wallet);
  c.items = copy.items;
  return changes;
}
export function shopAction(store: Store, data: Data, c: Character, op: number, r: Reader): Writer[] {
  const now = Date.now(),
    wallet = current(store, c, now);
  if (op === In.ShopBalance) return [balance(wallet)];
  if (op === In.ShopCharge || op === In.ShopCoupon) return failure(0x58);
  if (op !== In.ShopAction) return [];
  const code = r.u8();
  if (code === 2) {
    r.u8();
    const i = buy(store, data, c, wallet, r.i32(), now);
    return i ? [cashItem(packet(34), c, i), balance(wallet)] : failure(0x53);
  }
  if (code === 4) {
    wallet.wishlist = Array.from({ length: 10 }, () => r.i32()).filter((n) => catalogue(data).has(n));
    store.saveWallet(c, wallet);
    return [wish(wallet, true)];
  }
  if (code !== 10 && code !== 11) return failure(0x60);
  const uid = Number(r.bytes(8).readBigInt64LE()),
    type = r.u8();
  if (code === 10) {
    r.i16();
    const item = wallet.items.find((i) => i.uid === uid && tab(i.id) === type);
    if (!item || !withdraw(store, data, c, wallet, item)) return failure(0x5d);
    const moved = c.items.find((i) => i.uid === uid)!;
    return [
      itemData(
        packet(47)
          .i16(moved.slot)
          .u8(moved.pet ? 5 : 2),
        moved,
        data,
      ),
    ];
  }
  const copy = structuredClone(c);
  const item = copy.items.find((i) => i.uid === uid && tab(i.id) === type && i.slot > 0);
  if (!item || wallet.items.length >= 50) return failure(0x5d);
  copy.items.splice(copy.items.indexOf(item), 1);
  wallet.items.push(item);
  store.saveWallet(copy, wallet);
  c.items = copy.items;
  return [cashItem(packet(49), c, item)];
}

export function shopCommand(p: Player, cmd: string, arg?: string, name?: string) {
  const { c, store, data } = p,
    now = p.channel.now(),
    wallet = current(store, c, now);
  const n = Number(arg);
  if (cmd === 'catalog') {
    // Up to ten products whose name has the words given.
    const words = (arg ?? '').toLowerCase();
    const found = [...catalogue(data)].filter(([, o]) =>
      (data.names.Items[o.item] ?? '').toLowerCase().includes(words),
    );
    for (const [sn, o] of found.slice(0, 10))
      p.notice(`${sn} · ${data.names.Items[o.item]}${o.count > 1 ? ' ×' + o.count : ''} (${o.cost} NX)`);
    if (!found.length) p.notice('No product by that name.');
    else if (found.length > 10) p.notice(`${found.length - 10} more: add words to narrow it down.`);
    return;
  }
  if (cmd === 'points')
    return p.notice(wallet.points + ' NX, ' + wallet.items.length + ' locker items.');
  if (!Number.isSafeInteger(n) || n <= 0) return p.notice('Enter a positive number.');
  if (cmd === 'exchange') {
    const price = p.channel.world.NxPrice;
    if (n > 100000 || c.meso < n * price || wallet.points + n > 2147483647)
      return p.notice(`Exchange costs ${price.toLocaleString()} mesos per NX.`);
    wallet.points += n;
    store.saveWallet({ ...c, meso: c.meso - n * price }, wallet);
    c.meso -= n * price;
    p.send(update(c, 'meso'));
    return p.notice('Balance is now ' + wallet.points.toLocaleString() + ' NX.');
  }
  if (cmd === 'claim') {
    // The !claim command counts places from 1; the window names the item itself.
    const item = wallet.items.find((i) => i.uid === n) ?? wallet.items[n - 1];
    const changes = item && withdraw(store, data, c, wallet, item);
    if (!changes) return p.notice('Check the locker and your inventory space.');
    for (const w of changes) p.send(w);
    return;
  }
  const recipient = cmd === 'gift' ? store.identity(c.world, name ?? '')?.account : c.account;
  if (!recipient || !buy(store, data, c, wallet, n, now, recipient))
    return p.notice('Check the product, recipient, balance and locker space.');
  p.notice('Delivered to the locker.');
}
/**
 * What the Cash Shop window shows: NX, the mesos one NX costs and the locker;
 * with full, also the shop's tabs and every product for the character's gender.
 */
export function cashView(p: Player, full = false) {
  const { c, store, data } = p;
  const wallet = current(store, c, p.channel.now());
  const shown = full
    ? [...catalogue(data)].filter(([, o]) => o.gender === 2 || o.gender === c.gender)
    : undefined;
  return {
    points: wallet.points,
    rate: p.channel.world.NxPrice,
    ...(shown && {
      tabs: data.cashShop.categories,
      catalog: shown.map(([sn, o]) => ({
        sn,
        id: o.item,
        name: data.names.Items[o.item] ?? 'Item ' + o.item,
        cost: o.cost,
        ...(o.count > 1 && { count: o.count }),
        ...(o.days && { days: o.days }),
        ...(o.priority && { priority: o.priority }),
      })),
    }),
    locker: wallet.items.map((i) => ({
      uid: i.uid,
      id: i.id,
      name: data.names.Items[i.id] ?? 'Item ' + i.id,
      quantity: i.quantity,
      ...(i.expires && { expires: i.expires }),
    })),
  };
}
export function expireItems(p: Player, now: number) {
  for (const i of p.c.items)
    if (i.expires && i.expires <= now) {
      p.closeInteraction();
      p.send(remove(p.c, i, i.quantity));
      p.dirty = true;
      p.notice('Expired item ' + i.id + '.');
      return;
    }
}
