import { bagSize, newUid, tab, type Character, type Item } from './character.ts';
import { permits, specials, type Data, type ItemInfo } from './data.ts';
import { Writer } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';
import { itemData } from '../protocol/character.ts';

function operation(mode: number, item: Item) {
  return new Writer(Out.InventoryOperation).bool(true).u8(1).u8(mode).u8(tab(item.id)).i16(item.slot);
}
export function quantityChange(item: Item) {
  return operation(1, item).i16(item.quantity);
}
export function find(c: Character, type: number, slot: number) {
  return c.items.find((i) => tab(i.id) === type && i.slot === slot);
}
/** An item in the bag (never one being worn) by its identity. */
export function held(c: Character, uid: number | undefined) {
  return c.items.find((i) => i.uid === uid && i.slot > 0);
}

export function canTrade(info: ItemInfo | undefined): info is ItemInfo {
  return !!info && !info.IsCash && tab(info.MapleId) >= 1 && tab(info.MapleId) <= 4;
}

// Plan every stack before modifying the inventory. Full bags have no partial effects.
export function grant(
  c: Character,
  data: Data,
  id: number,
  quantity: number,
  source?: Item,
): Writer[] | undefined {
  const ref = data.items.get(id);
  if (
    !ref ||
    (!canTrade(ref) &&
      !specials.has(id) &&
      !permits.includes(id) &&
      !source?.cash &&
      !(id >= 5000000 && id <= 5000002)) ||
    !Number.isInteger(quantity) ||
    quantity <= 0
  )
    return;
  const limit = tab(id) === 1 || ref.IsCash ? 1 : (ref.MaxPerStack ?? 1);
  if (limit < 1 || limit > 32767) return;
  const changes: { item: Item; amount: number }[] = [];
  for (const item of c.items) {
    if (item.id !== id || item.slot <= 0 || item.quantity >= limit || ref.IsRechargeable || ref.IsCash)
      continue;
    const amount = Math.min(limit - item.quantity, quantity);
    changes.push({ item, amount });
    quantity -= amount;
    if (!quantity) break;
  }
  for (let slot = 1, fresh = 0; quantity && slot <= bagSize; slot++) {
    if (find(c, tab(id), slot)) continue;
    const amount = Math.min(limit, quantity);
    // What moves here keeps its identity; when it fills several slots, the rest are new items.
    const uid = source && !fresh++ ? source.uid : newUid();
    const made = source ?? (tab(id) === 1 ? { slots: ref.UpgradesAvailable ?? 0 } : undefined);
    changes.push({ item: { ...made, uid, id, slot, quantity: 0 }, amount });
    quantity -= amount;
  }
  if (quantity) return;
  return changes.map(({ item, amount }) => {
    const existing = c.items.includes(item);
    item.quantity += amount;
    if (existing) return quantityChange(item);
    if (tab(id) === 5)
      item.pet ??= {
        level: 1,
        name: (data.names.Items[id] ?? 'Pet').slice(0, 13),
        closeness: 0,
        fullness: 100,
      };
    if (ref.IsCash) item.cash = true;
    c.items.push(item);
    return itemData(operation(0, item), item, data);
  });
}
/** Turn an item into another of the same kind in place, as a pet that evolves; it keeps its slot and record. */
export function transform(data: Data, item: Item, id: number) {
  if (tab(id) !== tab(item.id)) throw Error('An item can only become one of its own tab');
  const gone = operation(3, item);
  item.id = id;
  return [gone, itemData(operation(0, item), item, data)];
}
export function remove(c: Character, item: Item, quantity: number) {
  if (quantity <= 0 || quantity > item.quantity || !c.items.includes(item))
    throw Error('Invalid inventory removal');
  item.quantity -= quantity;
  if (item.quantity) return quantityChange(item);
  c.items.splice(c.items.indexOf(item), 1);
  return operation(3, item);
}
/**
 * The body slots a piece of equipment can go in: one for most, four for rings,
 * the pendant's, the pet's hat, and one each for the pet's skill pieces (the
 * Meso Magnet at -21 to the Magic Scales at -27).
 */
export function bodySlots(ref: ItemInfo): number[] {
  const kind = Math.floor(ref.MapleId / 10000);
  if (ref.IsWeapon) return [-11];
  if (kind === 111) return [-12, -13, -15, -16];
  if (kind === 112) return [-17];
  if (kind === 180) return [-14];
  // A mount and its saddle.
  if (kind === 190) return [-18];
  if (kind === 191) return [-19];
  if (kind === 181) return [-21 - (ref.MapleId % 10)];
  const slot = [1, 2, 3, 4, 5, 5, 6, 7, 8, 10, 9][kind - 100];
  return slot ? [-slot] : [];
}
/** What the worn pet skill pieces let a pet do, such as 'pickupMeso'. */
export function petSkills(c: Character, data: Data) {
  const out = new Set<string>();
  for (const i of c.items)
    if (i.slot <= -21 && i.slot >= -27)
      for (const s of data.items.get(i.id)?.PetSkills ?? []) out.add(s);
  return out;
}
function wearable(c: Character, ref: ItemInfo, slot: number) {
  const kind = Math.floor(ref.MapleId / 10000);
  // A pet's hat fits only the pets its art was drawn for.
  if (kind === 180 && !c.items.some((i) => i.pet && ref.PetsWorn?.includes(i.id))) return false;
  const family = Math.trunc(c.job / 100);
  if (kind === 105 && find(c, 1, -6)) return false;
  if (kind === 106 && Math.trunc((find(c, 1, -5)?.id ?? 0) / 10000) === 105) return false;
  if (ref.IsTwoHanded && find(c, 1, -10)) return false;
  if (ref.IsShield && Math.trunc((find(c, 1, -11)?.id ?? 0) / 10000) >= 140) return false;
  if (
    ([145, 146].includes(kind) && family !== 3) ||
    (kind === 147 && family !== 4) ||
    ([137, 138].includes(kind) && family !== 2)
  )
    return false;
  return (
    bodySlots(ref).includes(slot) &&
    c.level >= (ref.RequiredLevel ?? 0) &&
    c.str >= (ref.RequiredStrength ?? 0) &&
    c.dex >= (ref.RequiredDexterity ?? 0) &&
    c.int >= (ref.RequiredIntelligence ?? 0) &&
    c.luk >= (ref.RequiredLuck ?? 0)
  );
}
export function move(c: Character, data: Data, item: Item, to: number) {
  const from = item.slot;
  if (to === 0 || to === from || to > bagSize || !from || (from < 0 && to < 0)) return;
  const ref = data.items.get(item.id)!;
  const other = find(c, tab(item.id), to);
  if (to < 0 && !wearable(c, ref, to)) return;
  if (from < 0 && other && !wearable(c, data.items.get(other.id)!, from)) return;
  if (
    other &&
    item.id === other.id &&
    from > 0 &&
    to > 0 &&
    !ref.IsRechargeable &&
    !ref.IsCash &&
    tab(item.id) !== 1
  ) {
    const n = Math.min(item.quantity, (ref.MaxPerStack ?? 1) - other.quantity);
    if (n <= 0) return;
    other.quantity += n;
    return [remove(c, item, n), quantityChange(other)];
  }
  const w = operation(2, item).i16(to);
  if (from < 0 || to < 0) w.u8(1);
  item.slot = to;
  if (other) other.slot = from;
  return [w];
}
