import type { Player } from './player.ts';
import { canTrade, grant, move, remove } from './inventory.ts';
import { readBook } from './jobs.ts';
import { feedMount } from './mounts.ts';
import { catchMob } from './catching.ts';
import { sack } from './equipment.ts';
import { maxMeso, split, type Item } from './character.ts';
import type { ItemInfo, NpcInfo } from './data.ts';
import { near, type Drop } from './field.ts';
import type { ShopResult, StorageProblem } from './signals.ts';

/** Drop some of a bag item on the floor. */
export function dropItem(p: Player, item: Item, amount: number) {
  if (
    !item.cash &&
    item.slot > 0 &&
    amount > 0 &&
    amount <= item.quantity &&
    p.field.drop(0, p.c.id, p.body.position, item.id, amount, split(item, amount), undefined, true)
  ) {
    remove(p.c, item, amount);
    p.dirty = true;
  }
  p.stats();
}
/** Move an item to another place in the bag, or on or off the body. */
export function moveItem(p: Player, item: Item, to: number) {
  if (move(p.c, p.data, item, to)) p.dirty = true;
  p.stats();
}
export function dropMeso(p: Player, n: number) {
  if (
    n < 10 ||
    n > 50000 ||
    p.c.meso < n ||
    !p.field.drop(0, p.c.id, p.body.position, 0, n, undefined, undefined, true)
  )
    return p.stats();
  p.money(-n);
}
/** Pick up a drop the player stands by. */
export function pickUp(p: Player, oid: number) {
  const d = p.field.drops.get(oid);
  if (!d || !near(d.position, p.body.position, 250) || !takeDrop(p, d)) p.stats();
}

/** Whether using this item did anything, so that one of it is used up. */
function consume(p: Player, ref: ItemInfo) {
  const { c } = p;
  if (ref.PetFood) return p.companions.feed(ref);
  if (ref.MountFood) {
    if (feedMount(p, ref.MountFood)) return true;
    p.notice('Only a tired mount you are wearing will eat that.');
    return false;
  }
  if (ref.Catch) return catchMob(p, ref.Catch);
  if (ref.Book) return readBook(p, ref.Book);
  const hp = (ref.CHealth ?? 0) + Math.floor((p.buffs.maxHp * (ref.CHealthPercentage ?? 0)) / 100);
  const mp = (ref.CMana ?? 0) + Math.floor((p.buffs.maxMp * (ref.CManaPercentage ?? 0)) / 100);
  const buff = p.buffs.consume(ref);
  if (hp <= 0 && mp <= 0 && !buff) return false;
  c.hp = Math.min(p.buffs.maxHp, c.hp + hp);
  c.mp = Math.min(p.buffs.maxMp, c.mp + mp);
  return true;
}
/** Use one of a stack from the Use tab: a potion, food, book, net or return scroll. */
export function useItem(p: Player, item: Item) {
  const { c, field, data } = p;
  const ref = data.items.get(item.id);
  if (!ref) return p.stats();
  if (ref.Summons?.length) return sack(p, item);
  if (ref.CMoveTo === undefined) {
    if (consume(p, ref)) {
      remove(c, item, 1);
      p.dirty = true;
    }
    return p.stats();
  }
  if (field.info.IsScrollDisable || p.instance || p.inTransit) return p.stats();
  const map = ref.CMoveTo === 999999999 ? (field.info.ReturnMapId ?? 0) : ref.CMoveTo;
  if (!data.maps.has(map)) return p.stats();
  remove(c, item, 1);
  p.warp(map);
}

/**
 * Give a player a drop from the floor, as their own pickup or their pet's.
 * Drops stay their owner's for 15 seconds. False when it can't be taken.
 */
export function takeDrop(p: Player, d: Drop) {
  const { c, field } = p;
  if (!field.drops.has(d.oid) || (d.owner && d.owner !== c.id && p.channel.now() - d.created < 15000))
    return false;
  // An item used as it's picked up, such as a Carnival's points, goes to its instance.
  const used = d.item && p.data.items.get(d.item)?.OnPickup && p.instance?.picked?.(p, d.item);
  if (!used && !(d.item ? p.give(d.item, d.amount, d.instance) : p.money(d.amount))) return false;
  field.removeDrop(d.oid, c.id);
  return true;
}

export function openShop(p: Player, npc: NpcInfo) {
  p.shop = npc.ShopItems.filter(
    (o) =>
      canTrade(p.data.items.get(o.MapleId)) && ((o.Price ?? 0) > 0 || (o.UnitRechargeRate ?? 0) > 0),
  );
  p.send({ type: 'shop', npc: npc.MapleId });
}
const told = (p: Player, result: ShopResult) => p.send({ type: 'shopResult', result });
/** Buy some of what the open shop offers at this place in its list. */
export function buy(p: Player, index: number, n: number) {
  const offer = p.shop?.[index];
  const ref = offer && p.data.items.get(offer.MapleId);
  if (!offer?.Price || offer.Price <= 0 || !canTrade(ref) || n <= 0 || n > (ref.MaxPerStack ?? 1))
    return told(p, 'full');
  const cost = offer.Price * (ref.IsRechargeable ? 1 : n);
  if (cost > p.c.meso) return told(p, 'poor');
  if (!p.give(offer.MapleId, ref.IsRechargeable ? (ref.MaxPerStack ?? 1) : n)) return told(p, 'full');
  p.money(-cost);
  told(p, 'bought');
}
/** Sell some of a bag item to the open shop. */
export function sell(p: Player, item: Item, n: number) {
  const ref = p.data.items.get(item.id);
  if (
    !canTrade(ref) ||
    item.cash ||
    item.slot <= 0 ||
    n <= 0 ||
    n > item.quantity ||
    !ref.SalePrice ||
    (ref.IsRechargeable && n !== item.quantity) ||
    !p.money(ref.SalePrice * (ref.IsRechargeable ? 1 : n))
  )
    return told(p, 'unsellable');
  remove(p.c, item, n);
  told(p, 'sold');
}
/** Fill a set of throwing stars up again, for what its missing stars cost. */
export function recharge(p: Player, item: Item) {
  const offer = p.shop?.find((o) => o.MapleId === item.id);
  const ref = p.data.items.get(item.id);
  if (!offer?.UnitRechargeRate || !ref?.IsRechargeable || !ref.MaxPerStack)
    return told(p, 'unrechargeable');
  const cost = Math.ceil(offer.UnitRechargeRate * (ref.MaxPerStack - item.quantity));
  if (cost <= 0 || !p.money(-cost)) return told(p, 'poor');
  item.quantity = ref.MaxPerStack;
  told(p, 'recharged');
}

export const vaultSlots = 16;
export function openVault(p: Player, npc: NpcInfo) {
  p.storageFee = npc.StorageCost;
  p.send({ type: 'storage', npc: npc.MapleId });
}
const refuse = (p: Player, problem: StorageProblem) => p.send({ type: 'storage', problem });
function stored(p: Player) {
  p.dirty = p.vaultDirty = true;
  p.send({ type: 'storage' });
}
/** Put some of a bag item into storage, for the storekeeper's fee. */
export function deposit(p: Player, item: Item, quantity: number) {
  const { c, vault } = p;
  if (item.slot <= 0 || item.cash || quantity < 1 || quantity > item.quantity) return refuse(p, 'stuck');
  if (vault.items.length >= vaultSlots) return refuse(p, 'full');
  if (!p.money(-(p.storageFee ?? 0))) return refuse(p, 'poor');
  vault.items.push({ ...split(item, quantity), slot: 0 });
  remove(c, item, quantity);
  stored(p);
}
export function withdraw(p: Player, item: Item) {
  const { c, vault } = p;
  if (!vault.items.includes(item) || !grant(c, p.data, item.id, item.quantity, item))
    return refuse(p, 'stuck');
  vault.items.splice(vault.items.indexOf(item), 1);
  stored(p);
}
/** Take mesos out of storage, or put some in when the amount is below zero. */
export function moveMesos(p: Player, n: number) {
  const { vault } = p;
  if (n > vault.meso || vault.meso - n > maxMeso || !p.money(n)) return refuse(p, 'poor');
  vault.meso -= n;
  stored(p);
}
