import type { Spawn } from './data.ts';
import type { Mob } from './field.ts';

// A spawn keeps its identity across deaths. Every monster sent by one party
// sees the same set of effects, including the instant a guardian breaks.
const auras = new WeakMap<Spawn, Map<number, number>>();

export function sentBy(spawn: Spawn, effects: Map<number, number>) {
  auras.set(spawn, effects);
}

export function guardianFactor(m: Mob, skill: number) {
  if (!m.info.CarnivalPoints) return 1;
  return 1 + (auras.get(m.spawn)?.get(skill) ?? 0) / 100;
}

export function cancels(m: Mob, magic: boolean, now: number) {
  const id = magic ? 141 : 140;
  return (
    ((m.guardUntil ?? 0) > now && m.guard === id) ||
    !!(m.info.CarnivalPoints && auras.get(m.spawn)?.has(id))
  );
}
