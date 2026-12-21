// Item hand-ins for NPC scripts: count what a player carries and swap items
// all at once, so a full inventory never leaves a trade half done.
import { grant, remove } from '../game/inventory.ts';
import type { Player } from '../game/player.ts';

/** How many of an item the player carries, over every stack. */
export const held = (p: Player, id: number) =>
  p.c.items.reduce((n, i) => n + (i.id === id && i.slot > 0 ? i.quantity : 0), 0);

/** Take every [id, count] in `take` and give every one in `give`, or change nothing. */
export function exchange(p: Player, take: [number, number][], give: [number, number][] = []) {
  const c = structuredClone(p.c);
  for (const [id, count] of take) {
    let needed = count;
    for (const item of [...c.items]) {
      if (item.id !== id || item.slot <= 0 || !needed) continue;
      const n = Math.min(item.quantity, needed);
      remove(c, item, n);
      needed -= n;
    }
    if (needed) return false;
  }
  for (const [id, count] of give) if (!grant(c, p.data, id, count)) return false;
  Object.assign(p.c, c);
  p.dirty = true;
  p.stats();
  return true;
}

/** Remove every carried copy of each item, as when leaving a mission. */
export function discard(p: Player, ids: number[]) {
  exchange(
    p,
    ids.map((id) => [id, held(p, id)] as [number, number]).filter(([, n]) => n > 0),
  );
}

/** Set a character flag and save it with the character. */
export function mark(p: Player, key: string, value: number) {
  p.c.flags[key] = value;
  p.dirty = true;
}
