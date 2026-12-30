import { isPet, safetyCharm, treats } from '../client/benefits.ts';
import { faceOf } from '../client/faces.ts';
import { bagSize, newUid, tab, type Character, type Item } from './character.ts';
import { permits, specials, type Data, type ItemInfo } from './data.ts';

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

/**
 * Put items in a bag, filling stacks first. Every stack is planned before any
 * changes, so a bag without room for all of it is left alone, and the answer is false.
 */
export function grant(c: Character, data: Data, id: number, quantity: number, source?: Item) {
  const ref = data.items.get(id);
  if (
    !ref ||
    (!canTrade(ref) &&
      !specials.has(id) &&
      !permits.includes(id) &&
      faceOf(id) === undefined &&
      !source?.cash &&
      !(id >= 5000000 && id <= 5000002)) ||
    !Number.isInteger(quantity) ||
    quantity <= 0
  )
    return false;
  // Keep each pack together, never merging cash purchases with different expirations.
  const limit =
    id === safetyCharm || treats.has(id)
      ? quantity
      : tab(id) === 1 || ref.IsCash
        ? 1
        : (ref.MaxPerStack ?? 1);
  if (limit < 1 || limit > 32767) return false;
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
  if (quantity) return false;
  for (const { item, amount } of changes) {
    item.quantity += amount;
    if (c.items.includes(item)) continue;
    if (isPet(id))
      item.pet ??= {
        level: 1,
        name: (data.names.Items[id] ?? 'Pet').slice(0, 13),
        closeness: 0,
        fullness: 100,
      };
    if (ref.IsCash) item.cash = true;
    c.items.push(item);
  }
  return true;
}
/** Turn an item into another of the same kind in place, as a pet that evolves; it keeps its slot and record. */
export function transform(item: Item, id: number) {
  if (tab(id) !== tab(item.id)) throw Error('An item can only become one of its own tab');
  item.id = id;
}
export function remove(c: Character, item: Item, quantity: number) {
  if (quantity <= 0 || quantity > item.quantity || !c.items.includes(item))
    throw Error('Invalid inventory removal');
  item.quantity -= quantity;
  if (!item.quantity) c.items.splice(c.items.indexOf(item), 1);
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
/** Move an item to a slot, swapping with or stacking onto what is there. False when it can't go there. */
export function move(c: Character, data: Data, item: Item, to: number) {
  const from = item.slot;
  if (to === 0 || to === from || to > bagSize || !from || (from < 0 && to < 0)) return false;
  const ref = data.items.get(item.id)!;
  const other = find(c, tab(item.id), to);
  if (to < 0 && !wearable(c, ref, to)) return false;
  if (from < 0 && other && !wearable(c, data.items.get(other.id)!, from)) return false;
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
    if (n <= 0) return false;
    other.quantity += n;
    remove(c, item, n);
    return true;
  }
  item.slot = to;
  if (other) other.slot = from;
  return true;
}
