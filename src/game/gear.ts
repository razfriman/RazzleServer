// The best equipment for a job, for administrators who want a character ready
// to play at once: one piece for every body slot, with the best stat roll the
// game allows and every upgrade slot open.
import { randomUUID } from 'node:crypto';
import type { Item } from './character.ts';
import { bonuses, type Data, type ItemInfo } from './data.ts';

/** The body slot each kind of equipment goes in, by its ID's first four digits. */
const slots: Record<number, number> = {
  100: -1,
  103: -4,
  104: -5,
  105: -5,
  106: -6,
  107: -7,
  108: -8,
  109: -10,
  110: -9,
};
/** The weapon kinds that suit a job, best first. */
export function weaponKinds(job: number): number[] {
  const family = Math.floor(job / 100),
    branch = Math.floor(job / 10) % 10;
  switch (family) {
    case 1:
      return branch === 3 ? [143, 144] : branch === 2 ? [140, 142, 130, 132] : [140, 141, 130, 131];
    case 2:
      return [138, 137];
    case 3:
      return branch === 2 ? [146] : [145];
    case 4:
      return branch === 2 ? [133] : [147];
    default:
      return [130];
  }
}
/** Whether a job family may wear an item: the client marks each family with a bit. */
function suits(ref: ItemInfo, job: number) {
  const need = ref.RequiredJob ?? 0;
  const family = Math.floor(job / 100);
  if (need <= 0 || family === 5) return need <= 0 || family === 5;
  return family >= 1 && family <= 4 && (need & (1 << (family - 1))) !== 0;
}
/** How much a piece helps: its level first, then its stats, attack counting most. */
function worth(ref: ItemInfo, magic: boolean) {
  const attack = magic ? (ref.MagicAttack ?? 0) : (ref.WeaponAttack ?? 0);
  const stats =
    (ref.Strength ?? 0) +
    (ref.Dexterity ?? 0) +
    (ref.Intelligence ?? 0) +
    (ref.Luck ?? 0) +
    3 * attack +
    ((ref.WeaponDefense ?? 0) + (ref.MagicDefense ?? 0)) / 20 +
    ((ref.Accuracy ?? 0) + (ref.Avoidability ?? 0) + (ref.Speed ?? 0) + (ref.Jump ?? 0)) / 2 +
    ((ref.Health ?? 0) + (ref.Mana ?? 0)) / 50;
  return (ref.RequiredLevel ?? 0) * 1000 + stats;
}
/**
 * The best piece for each body slot a job can fill, up to a level when one is
 * given. A two-handed weapon leaves the shield slot empty; an overall replaces
 * the top and bottom when it is worth more than the pair.
 */
export function bestGear(data: Data, job: number, level = 200): number[] {
  const magic = Math.floor(job / 100) === 2;
  const best = new Map<number, ItemInfo>();
  const kinds = weaponKinds(job);
  let weapon: ItemInfo | undefined;
  for (const [id, ref] of data.items) {
    if (id >= 2000000 || ref.IsCash || !data.names.Items[id] || (ref.RequiredLevel ?? 0) > level)
      continue;
    if (!suits(ref, job)) continue;
    const kind = Math.floor(id / 10000);
    if (ref.IsWeapon) {
      if (!kinds.includes(kind)) continue;
      // The listed kinds are in order of preference only when their attack ties.
      const score = worth(ref, magic) * 10 - kinds.indexOf(kind);
      if (
        !weapon ||
        score > worth(weapon, magic) * 10 - kinds.indexOf(Math.floor(weapon.MapleId / 10000))
      )
        weapon = ref;
      continue;
    }
    if (!(kind in slots)) continue;
    const held = best.get(kind);
    if (!held || worth(ref, magic) > worth(held, magic)) best.set(kind, ref);
  }
  const chosen: ItemInfo[] = [];
  if (weapon) chosen.push(weapon);
  const pair =
    (best.get(104) ? worth(best.get(104)!, magic) : 0) +
    (best.get(106) ? worth(best.get(106)!, magic) : 0);
  const overall = best.get(105);
  for (const [kind, ref] of best) {
    if (kind === 109 && weapon?.IsTwoHanded) continue;
    if (kind === 105 && pair >= worth(ref, magic)) continue;
    if ((kind === 104 || kind === 106) && overall && worth(overall, magic) > pair) continue;
    chosen.push(ref);
  }
  return chosen.map((r) => r.MapleId);
}
/** The body slot for a piece of equipment. */
export const bodySlot = (ref: ItemInfo) => (ref.IsWeapon ? -11 : slots[Math.floor(ref.MapleId / 10000)]);
/** A piece with the best roll the game allows: five more of every stat it has. */
export function perfect(data: Data, id: number): Item {
  const ref = data.items.get(id)!;
  const bonus: Item['bonus'] = {};
  for (const k of bonuses) if (ref[k]) bonus[k] = k === 'Health' || k === 'Mana' ? 25 : 5;
  return { id, uid: randomUUID(), quantity: 1, slot: 0, slots: ref.UpgradesAvailable ?? 0, bonus };
}
/**
 * The strongest ammunition a job uses, if any: stars for claws, arrows for bows
 * and crossbows. The data keeps no attack for ammunition, so its price stands in.
 */
export function bestAmmo(data: Data, job: number, level = 200): number | undefined {
  const kind = weaponKinds(job)[0];
  const prefix = kind === 147 ? 207 : kind === 145 ? 2060 : kind === 146 ? 2061 : 0;
  if (!prefix) return undefined;
  let pick: ItemInfo | undefined;
  for (const [id, ref] of data.items) {
    const head: number = prefix > 1000 ? Math.floor(id / 1000) : Math.floor(id / 10000);
    if (head !== prefix || ref.IsCash || !data.names.Items[id] || (ref.RequiredLevel ?? 0) > level)
      continue;
    if (!pick || (ref.SalePrice ?? 0) > (pick.SalePrice ?? 0)) pick = ref;
  }
  return pick?.MapleId;
}
