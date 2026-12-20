import { randomBytes } from 'node:crypto';
import { type Reader, Writer } from '../protocol/packet.ts';
import { In, Out } from '../protocol/opcodes.ts';
import { itemData, permanent, update } from '../protocol/character.ts';
import type { Store } from '../server/store.ts';
import { tab, type Item, type Character } from './character.ts';
import type { Data } from './data.ts';
import { grant, remove } from './inventory.ts';
import type { Player } from './player.ts';

export interface Wallet {
  points: number;
  wishlist: number[];
  items: Item[];
}
// Local commodity IDs until the client's own catalogue (Etc/Commodity.img) is read.
// Prices and item IDs always come from this catalogue.
export const catalog = new Map<number, { item: number; cost: number; days?: number }>([
  [1, { item: 5071000, cost: 5 }],
  [2, { item: 5120000, cost: 10 }],
  [3, { item: 5040000, cost: 20 }],
  [4, { item: 5050000, cost: 50 }],
  [5, { item: 5000000, cost: 100, days: 90 }],
  [6, { item: 5000001, cost: 100, days: 90 }],
  [7, { item: 5000002, cost: 100, days: 90 }],
  [8, { item: 5140000, cost: 200 }],
  [9, { item: 5072000, cost: 15 }],
  // Garnox's dragon evolutions and Bartos's lesson ask for these.
  [10, { item: 5000029, cost: 150, days: 90 }],
  [11, { item: 5380000, cost: 40 }],
  [12, { item: 5460000, cost: 10 }],
]);
const packet = (code: number) => new Writer(Out.CashShopOperation).u8(code);
const failure = (code: number) => [packet(33).u8(code).i32(0)];
const balance = (w: Wallet) => new Writer(Out.CashShopAmounts).i32(0).i32(w.points);
function cashItem(w: Writer, c: Character, i: Item) {
  return w
    .i64(BigInt(i.serial!))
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
  const product = catalog.get(sn);
  if (!product || !data.items.get(product.item)?.IsCash || wallet.points < product.cost) return;
  const destination = recipient === c.account ? wallet : store.wallet(c.world, recipient);
  destination.items = destination.items.filter((i) => !i.expires || i.expires > now);
  if (destination.items.length >= 50) return;
  const item: Item = {
    id: product.item,
    quantity: 1,
    product: sn,
    slot: 0,
    serial: (randomBytes(8).readBigUInt64LE() >> 1n).toString(),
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
    wallet.wishlist = Array.from({ length: 10 }, () => r.i32()).filter((n) => catalog.has(n));
    store.saveWallet(c, wallet);
    return [wish(wallet, true)];
  }
  if (code !== 10 && code !== 11) return failure(0x60);
  const serial = r.bytes(8).readBigInt64LE().toString(),
    type = r.u8();
  if (code === 10) {
    r.i16();
    const item = wallet.items.find((i) => i.serial === serial && tab(i.id) === type);
    if (!item || !withdraw(store, data, c, wallet, item)) return failure(0x5d);
    const moved = c.items.find((i) => i.serial === serial)!;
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
  const item = copy.items.find((i) => i.serial === serial && tab(i.id) === type && i.slot > 0);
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
    for (const [id, product] of catalog)
      p.notice(id + ' · ' + data.names.Items[product.item] + ' (' + product.cost + ' points)');
    return;
  }
  if (cmd === 'points')
    return p.notice(wallet.points + ' points, ' + wallet.items.length + ' locker items.');
  if (!Number.isSafeInteger(n) || n <= 0) return p.notice('Enter a positive number.');
  if (cmd === 'exchange') {
    if (n > 100000 || c.meso < n * 1000 || wallet.points + n > 2147483647)
      return p.notice('Exchange costs 1000 mesos per point.');
    wallet.points += n;
    store.saveWallet({ ...c, meso: c.meso - n * 1000 }, wallet);
    c.meso -= n * 1000;
    p.send(update(c, 'meso'));
    return p.notice('Balance is now ' + wallet.points + ' points.');
  }
  if (cmd === 'claim') {
    const item = wallet.items[n - 1];
    const changes = item && withdraw(store, data, c, wallet, item);
    if (!changes) return p.notice('Check locker position and inventory space.');
    for (const w of changes) p.send(w);
    return;
  }
  const recipient = cmd === 'gift' ? store.identity(c.world, name ?? '')?.account : c.account;
  if (!recipient || !buy(store, data, c, wallet, n, now, recipient))
    return p.notice('Check the product, recipient, balance and locker space.');
  p.notice('Delivered to the locker.');
}
/** What the Cash Shop window shows: points, the catalogue and the locker. */
export function cashView(p: Player) {
  const { c, store, data } = p;
  const wallet = current(store, c, p.channel.now());
  return {
    points: wallet.points,
    rate: 1000,
    catalog: [...catalog].map(([sn, product]) => ({
      sn,
      id: product.item,
      name: data.names.Items[product.item] ?? 'Item ' + product.item,
      cost: product.cost,
      ...(product.days && { days: product.days }),
    })),
    locker: wallet.items.map((i) => ({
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
