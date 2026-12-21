import { scrollFits, whiteScroll } from '../client/scrolls.ts';
import { newUid, tab, type Item } from './character.ts';
import type { Bonus, Data } from './data.ts';
import { remove } from './inventory.ts';
import type { Player } from './player.ts';

export function rollEquipment(p: Player, id: number): Item | undefined {
  if (tab(id) !== 1) return;
  const ref = p.data.items.get(id)!;
  const bonus: Item['bonus'] = {};
  for (const k of ['WeaponAttack', 'MagicAttack', 'WeaponDefense', 'MagicDefense'] as const)
    if (ref[k]) bonus[k] = Math.floor(p.channel.random() * 3) - 1;
  return { id, uid: newUid(), quantity: 1, slot: 0, slots: ref.UpgradesAvailable ?? 0, bonus };
}
export function equipped(p: Player, key: Bonus) {
  let total = 0;
  for (const i of p.c.items)
    if (i.slot < 0) total += (p.data.items.get(i.id)?.[key] ?? 0) + (i.bonus?.[key] ?? 0);
  return total;
}
/** Why this scroll can't go on this piece of equipment, if it can't. */
function scrollRefusal(p: Player, paper: Item, gear: Item) {
  if (!p.data.items.get(paper.id)?.Scroll) return 'That is not an upgrade scroll.';
  if (gear.cash || !scrollFits(paper.id, gear.id)) return 'That scroll does not go on this item.';
  if (!slotsLeft(p.data, gear)) return 'This item has no upgrades left.';
}
/** How many more scrolls a piece of equipment takes. */
export const slotsLeft = (data: Data, gear: Item) =>
  gear.cash ? 0 : (gear.slots ?? data.items.get(gear.id)?.UpgradesAvailable ?? 0);
/**
 * Try an upgrade scroll on a piece of equipment, worn or in the bag. A failure
 * takes the slot too, unless a White Scroll goes with it, and a cursed scroll's
 * may destroy the item.
 */
export function scroll(p: Player, paper: Item, gear: Item, white?: Item) {
  const refusal = scrollRefusal(p, paper, gear);
  if (refusal) {
    p.notice(refusal);
    return p.stats();
  }
  const rule = p.data.items.get(paper.id)!.Scroll!;
  const guarded = white?.id === whiteScroll;
  const rolls = (chance: number) => p.channel.random() * 100 < chance;
  const success = rolls(rule.Success);
  const destroyed = !success && !!rule.Cursed && rolls(rule.Cursed);
  remove(p.c, paper, 1);
  if (guarded) remove(p.c, white, 1);
  if (destroyed) remove(p.c, gear, 1);
  else {
    if (success || !guarded) gear.slots = slotsLeft(p.data, gear) - 1;
    if (success) {
      const bonus = (gear.bonus ??= {});
      gear.successes = (gear.successes ?? 0) + 1;
      for (const [stat, n] of Object.entries(rule.Gains) as [Bonus, number][])
        bonus[stat] = (bonus[stat] ?? 0) + n;
    }
  }
  p.dirty = true;
  p.stats();
  p.field.broadcast({ type: 'scrolled', id: p.c.id, success });
  p.notice(
    destroyed
      ? 'The curse destroyed the item.'
      : success
        ? 'Upgrade successful!'
        : guarded
          ? 'The scroll failed, but the White Scroll kept the upgrade slot.'
          : 'The scroll failed.',
  );
}
/** Maps whose FieldLimit has this bit take no summoning sacks. */
const noSummons = 4;
/** Open a summoning sack: its monsters appear where the player stands. */
export function sack(p: Player, item: Item) {
  const mobs = p.data.items.get(item.id)?.Summons ?? [];
  const { info } = p.field;
  const refuse = (text: string) => {
    p.notice(text);
    p.stats();
  };
  if (info.IsTown || p.instance || (info.FieldLimit ?? 0) & noSummons)
    return refuse('You cannot summon monsters here.');
  if (!p.ready('sack', 5000)) return refuse('Wait a moment before opening another sack.');
  let came = false;
  for (const { MobId, Chance } of mobs)
    if (p.channel.random() * 100 < Chance)
      came = !!p.field.summon(MobId, p.body.position, p.body.foothold) || came;
  if (!came) return refuse('No monsters came. This map may be full.');
  remove(p.c, item, 1);
  p.dirty = true;
  p.stats();
}
