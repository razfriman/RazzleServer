// Mounts, as v55 had them: a mount and a saddle worn in their own slots, and
// the Monster Rider skill (1004) to ride. Riding tires the mount a point a
// minute; at 100 it can't be ridden until fed a Revitalizer, which also earns
// it EXP towards its next level. Rules follow the game of the v55
// client's day; the code is our own.
import type { Player } from './player.ts';
import { Effect } from './buffs.ts';

export const monsterRider = 1004;
export const mountSlot = -18;
export const saddleSlot = -19;
/** The total EXP a mount needs to pass each level, from level 1. */
const mountExp = [
  24, 50, 105, 134, 196, 254, 263, 315, 367, 430, 543, 587, 679, 725, 897, 1146, 1394, 1701, 2247, 2543,
  2898, 3156, 3313, 3584, 3923, 4150, 4305, 4550,
];
export const maxMountLevel = mountExp.length + 1;
/**
 * How fast each mount carries its rider. v55's data gives no speed for its
 * mounts, so these are our own reading: the Hog a little faster than a
 * hasted walk, the Silver Mane and Red Draco faster again.
 */
const mountSpeed: Record<number, number> = { 1: 130, 2: 150, 3: 170 };

/** The worn mount and saddle, when the saddle fits the mount. */
export function wornMount(p: Player) {
  const mount = p.c.items.find((i) => i.slot === mountSlot);
  const saddle = p.c.items.find((i) => i.slot === saddleSlot);
  if (!mount || !saddle) return undefined;
  const kind = p.data.items.get(mount.id)?.Mount;
  if (!kind || !p.data.items.get(saddle.id)?.SaddleFor?.includes(mount.id)) return undefined;
  return { mount: mount.id, saddle: saddle.id, kind };
}
/** The mount being ridden: its item, saddle and speed. */
export function riding(p: Player) {
  if (!p.buffs.active(monsterRider)) return undefined;
  const worn = wornMount(p);
  return worn && { ...worn, speed: mountSpeed[worn.kind] ?? 130 };
}
/** The mount's level, EXP and tiredness, as saved with the character. */
export function mountState(p: Player) {
  const f = p.c.flags;
  return { level: f.mountLevel ?? 1, exp: f.mountExp ?? 0, tiredness: f.mountTired ?? 0 };
}
/** Total EXP for the mount's next level, or 0 at the top. */
export const mountNeed = (level: number) => (level >= maxMountLevel ? 0 : (mountExp[level - 1] ?? 0));

/** Mount up, or say why not. */
export function mount(p: Player, duration: number): string | undefined {
  const worn = wornMount(p);
  if (!worn) return 'You need a mount and a saddle that fits it.';
  if (mountState(p).tiredness >= 100) return 'Your mount is too tired. Feed it first.';
  if (!p.buffs.apply(monsterRider, duration, { [Effect.riding]: worn.kind }))
    return 'You cannot ride here.';
  p.nextTire = p.channel.now() + 60_000;
  return undefined;
}
export function dismount(p: Player) {
  if (p.buffs.active(monsterRider)) p.buffs.cancel(monsterRider);
}

/** A minute's riding: one point of tiredness, and off at 100. */
export function tire(p: Player, now: number) {
  if (!p.buffs.active(monsterRider) || now < p.nextTire) return;
  p.nextTire = now + 60_000;
  if (!wornMount(p)) return dismount(p);
  const f = p.c.flags;
  f.mountTired = Math.min(100, (f.mountTired ?? 0) + 1);
  p.dirty = true;
  if (f.mountTired >= 100) {
    dismount(p);
    p.notice('Your mount is too tired to carry you. Feed it a Revitalizer.');
  }
}

/** Feed the worn mount: false when there's none, or it isn't tired. */
export function feedMount(p: Player, food: number) {
  if (!p.c.items.some((i) => i.slot === mountSlot)) return false;
  const f = p.c.flags;
  const tired = f.mountTired ?? 0;
  const eased = Math.min(tired, food);
  if (!eased) return false;
  f.mountTired = tired - eased;
  // A full feed earns 2 × level + 6 EXP; a partial one its share.
  let level = f.mountLevel ?? 1;
  f.mountExp = (f.mountExp ?? 0) + Math.ceil((eased / food) * (2 * level + 6));
  while (level < maxMountLevel && f.mountExp >= mountNeed(level)) {
    level++;
    p.notice(`Your mount reached level ${level}!`);
  }
  f.mountLevel = level;
  p.dirty = true;
  return true;
}
