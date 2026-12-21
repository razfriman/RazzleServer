import type { Player } from './player.ts';
import { Writer, type Reader } from '../protocol/packet.ts';
import { In, Out } from '../protocol/opcodes.ts';
import { itemData, appearance } from '../protocol/character.ts';
import { canTrade, find, grant, move, quantityChange, remove } from './inventory.ts';
import { readBook } from './jobs.ts';
import { feedMount } from './mounts.ts';
import { catchMob } from './catching.ts';
import { maxMeso, split, tab } from './character.ts';
import type { NpcInfo, Offer } from './data.ts';
import { near, type Drop } from './field.ts';

export function inventory(p: Player, op: number, r: Reader) {
  const { c, field, data } = p;
  switch (op) {
    case In.InventoryChangeSlot: {
      const type = r.u8(),
        from = r.i16(),
        to = r.i16(),
        amount = r.i16();
      const item = find(c, type, from);
      if (!item) return p.stats();
      if (to === 0) {
        if (
          item.cash ||
          from < 0 ||
          amount <= 0 ||
          amount > item.quantity ||
          !field.drop(0, c.id, p.body.position, item.id, amount, split(item, amount), undefined, true)
        )
          return p.stats();
        p.send(remove(c, item, amount));
      } else {
        const changes = move(c, data, item, to);
        if (!changes) return p.stats();
        for (const change of changes) p.send(change);
        if (from < 0 || to < 0)
          field.broadcast(
            appearance(new Writer(Out.RemotePlayerChangeEquips).i32(c.id).bool(true), c).zeros(3),
            p,
          );
      }
      p.dirty = true;
      break;
    }
    case In.MesoDrop: {
      const n = r.i32();
      if (
        n < 10 ||
        n > 50000 ||
        c.meso < n ||
        !field.drop(0, c.id, p.body.position, 0, n, undefined, undefined, true)
      )
        return p.stats();
      p.money(-n);
      break;
    }
    case In.DropPickup: {
      r.skip(4);
      const d = field.drops.get(r.i32());
      if (!d || !near(d.position, p.body.position, 250) || !takeDrop(p, d)) return p.stats();
      break;
    }
    case In.UseReturnScroll:
    case In.UseItem: {
      const slot = r.i16(),
        id = r.i32(),
        item = find(c, 2, slot),
        ref = data.items.get(id);
      if (!item || item.id !== id || !ref) return p.stats();
      if (op === In.UseReturnScroll) {
        if (field.info.IsScrollDisable || p.instance || p.inTransit || ref.CMoveTo === undefined)
          return p.stats();
        const map = ref.CMoveTo === 999999999 ? (field.info.ReturnMapId ?? 0) : ref.CMoveTo;
        if (!data.maps.has(map)) return p.stats();
        p.send(remove(c, item, 1));
        p.warp(map);
      } else if (ref.PetFood) {
        if (!p.companions.feed(ref)) return p.stats();
        p.send(remove(c, item, 1));
      } else if (ref.MountFood) {
        if (!feedMount(p, ref.MountFood)) {
          p.notice('Only a tired mount you are wearing will eat that.');
          return p.stats();
        }
        p.send(remove(c, item, 1));
      } else if (ref.Catch) {
        if (!catchMob(p, ref.Catch)) return p.stats();
        p.send(remove(c, item, 1));
      } else if (ref.Book) {
        if (!readBook(p, ref.Book)) return p.stats();
        p.send(remove(c, item, 1));
      } else {
        const hp = (ref.CHealth ?? 0) + Math.floor((p.buffs.maxHp * (ref.CHealthPercentage ?? 0)) / 100);
        const mp = (ref.CMana ?? 0) + Math.floor((p.buffs.maxMp * (ref.CManaPercentage ?? 0)) / 100);
        const buff = p.buffs.consume(ref);
        if (hp <= 0 && mp <= 0 && !buff) return p.stats();
        c.hp = Math.min(p.buffs.maxHp, c.hp + hp);
        c.mp = Math.min(p.buffs.maxMp, c.mp + mp);
        p.send(remove(c, item, 1));
        p.stats('hp', 'mp');
      }
    }
  }
}

/**
 * Give a player a drop from the floor, as their own pickup or their pet's.
 * Drops stay their owner's for 15 seconds. False when it can't be taken.
 */
export function takeDrop(p: Player, d: Drop) {
  const { c, field } = p;
  if (!field.drops.has(d.oid) || (d.owner && d.owner !== c.id && p.channel.now() - d.created < 15000))
    return false;
  const w = new Writer(Out.Message).u8(0).bool(!d.item);
  // An item used as it's picked up, such as a Carnival's points, goes to its instance.
  if (d.item && p.data.items.get(d.item)?.OnPickup && p.instance?.picked?.(p, d.item)) {
    field.removeDrop(d.oid, c.id);
    return true;
  }
  if (d.item) {
    if (!p.give(d.item, d.amount, d.instance)) return false;
    w.i32(d.item).i32(d.amount).zeros(8);
  } else {
    if (!p.money(d.amount)) return false;
    w.i32(d.amount).i16(0);
  }
  field.removeDrop(d.oid, c.id);
  p.send(w);
  return true;
}

export function openShop(p: Player, npc: NpcInfo) {
  const offers = npc.ShopItems.filter(
    (o) =>
      canTrade(p.data.items.get(o.MapleId)) && ((o.Price ?? 0) > 0 || (o.UnitRechargeRate ?? 0) > 0),
  );
  const w = new Writer(Out.NpcShopShow, 31 + offers.length * 10).i32(npc.MapleId).i16(offers.length);
  for (const o of offers) {
    const ref = p.data.items.get(o.MapleId)!;
    w.i32(o.MapleId).i32(o.Price ?? 0);
    if (ref.IsRechargeable) w.double(o.UnitRechargeRate ?? 0);
    w.i16(ref.MaxPerStack ?? 1);
  }
  p.shop = offers;
  p.send(w.zeros(24));
}
export function trade(p: Player, r: Reader, offers: Offer[]) {
  const { c, data } = p;
  const action = r.u8();
  if (action === 3) {
    p.shop = undefined;
    return;
  }
  const reply = (code: number) => p.send(new Writer(Out.NpcShopResult).u8(code));
  const slot = r.i16();
  if (action === 2) {
    const item = find(c, 2, slot);
    const offer = offers.find((o) => o.MapleId === item?.id);
    const ref = item && data.items.get(item.id);
    if (!item || !offer?.UnitRechargeRate || !ref?.IsRechargeable || !ref.MaxPerStack) return reply(11);
    const cost = Math.ceil(offer.UnitRechargeRate * (ref.MaxPerStack - item.quantity));
    if (cost <= 0 || !p.money(-cost)) return reply(10);
    item.quantity = ref.MaxPerStack;
    p.send(quantityChange(item));
    return reply(8);
  }
  const id = r.i32(),
    n = r.i16(),
    ref = data.items.get(id);
  if (!canTrade(ref) || n <= 0 || n > (ref.MaxPerStack ?? 1)) return reply(3);
  if (action === 0) {
    const offer = offers[slot];
    if (!offer?.Price || offer.Price <= 0 || offer.MapleId !== id) return reply(3);
    const cost = offer.Price * (ref.IsRechargeable ? 1 : n);
    if (cost > c.meso) return reply(2);
    if (!p.give(id, ref.IsRechargeable ? (ref.MaxPerStack ?? 1) : n)) return reply(3);
    p.money(-cost);
    reply(0);
  } else if (action === 1) {
    const item = find(c, tab(id), slot);
    if (slot <= 0 || !item || item.id !== id || n > item.quantity || !ref.SalePrice) return reply(6);
    if (ref.IsRechargeable && n !== item.quantity) return reply(6);
    if (!p.money(ref.SalePrice * (ref.IsRechargeable ? 1 : n))) return reply(6);
    p.send(remove(c, item, n));
    reply(4);
  } else reply(3);
}

const vaultSlots = 16;
const flag = (type: number) => (type === 4 ? 4 : 2 << type);
function storagePacket(p: Player, w: Writer, flags: number) {
  w.u8(vaultSlots).i16(flags);
  if (flags & 2) w.i32(p.vault.meso);
  for (let type = 1; type <= 5; type++) {
    if (!(flags & flag(type))) continue;
    const items = p.vault.items.filter((i) => tab(i.id) === type);
    w.u8(items.length);
    for (const item of items) itemData(w, item, p.data);
  }
  p.send(w.zeros(8));
}
export function openVault(p: Player, npc: NpcInfo) {
  p.storageFee = npc.StorageCost;
  storagePacket(p, new Writer(Out.StorageShow).i32(npc.MapleId), 0x5e);
}
export function storage(p: Player, r: Reader, fee: number) {
  const action = r.u8(),
    { c, vault } = p;
  const reply = (n: number) => new Writer(Out.StorageResult).u8(n);
  if (action === 6) {
    p.storageFee = undefined;
    return;
  }
  if (action === 5) {
    const n = r.i32();
    if (n > vault.meso || vault.meso - n > maxMeso || !p.money(n)) return p.send(reply(11));
    vault.meso -= n;
    storagePacket(p, reply(14), 2);
  } else if (action === 4) {
    const slot = r.i16(),
      id = r.i32(),
      quantity = r.i16();
    const item = find(c, tab(id), slot);
    if (slot <= 0 || !item || item.cash || item.id !== id || quantity < 1 || quantity > item.quantity)
      return p.send(reply(8));
    if (vault.items.length >= vaultSlots) return p.send(reply(12));
    if (!p.money(-fee)) return p.send(reply(11));
    vault.items.push({ ...split(item, quantity), slot: 0 });
    p.send(remove(c, item, quantity));
    storagePacket(p, reply(9), flag(tab(id)));
  } else if (action === 3) {
    const type = r.u8(),
      index = r.u8();
    const item = vault.items.filter((i) => tab(i.id) === type)[index];
    if (!item) return p.send(reply(8));
    const changes = grant(c, p.data, item.id, item.quantity, item);
    if (!changes) return p.send(reply(8));
    for (const change of changes) p.send(change);
    vault.items.splice(vault.items.indexOf(item), 1);
    storagePacket(p, reply(7), flag(type));
  } else return;
  p.dirty = p.vaultDirty = true;
}
