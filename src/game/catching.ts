// Catching items, such as the Pheromone Perfume that tames a Tamable Hog into
// a mount: used near the monster their data names, they take it and leave
// the item they make. The code is our own.
import type { Player } from './player.ts';
import type { ItemInfo } from './data.ts';

/** Use a catching item on the nearest monster it can take; false when none is in reach. */
export function catchMob(p: Player, spec: NonNullable<ItemInfo['Catch']>) {
  const { x, y } = p.body.position;
  const [left, top, right, bottom] = spec.Box;
  const facingLeft = !!(p.body.stance & 1);
  const [x1, x2] = facingLeft ? [x + left, x + right] : [x - right, x - left];
  let best: { oid: number; d: number } | undefined;
  for (const m of p.field.mobs.values()) {
    if (m.spawn.MapleId !== spec.Mob || m.hp <= 0) continue;
    const { x: mx, y: my } = m.position;
    if (mx < x1 || mx > x2 || my < y + top || my > y + bottom) continue;
    const d = Math.abs(mx - x);
    if (!best || d < best.d) best = { oid: m.oid, d };
  }
  if (!best) {
    p.notice('Get closer to the monster first.');
    return false;
  }
  if (spec.Create && !p.give(spec.Create, 1)) {
    p.notice('Make room in your inventory first.');
    return false;
  }
  const m = p.field.mobs.get(best.oid)!;
  p.field.kill(m);
  p.notice(`You caught it! You received ${p.data.names.Items[spec.Create] ?? 'an item'}.`);
  return true;
}
