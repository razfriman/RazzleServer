import type { Mob } from './field.ts';

// Simulation advances only for occupied fields. A long pause never causes a
// burst of accumulated monster casts on the first tick after a player joins.
export function tickMonster(m: Mob, now: number) {
  if ((m.lastTick ?? 0) > now) return;
  m.lastTick = now + 1000;
  if (m.hp > 1 && (m.poisonUntil ?? 0) > now) {
    m.hp -= Math.min(m.hp - 1, m.poisonDamage ?? 0);
  }
  // Its MP comes back by its recovery every ten seconds.
  if (
    m.info.ManaRecovery &&
    (m.mp ?? 0) < (m.info.MaxMana ?? m.info.Mana ?? 0) &&
    Math.floor(now / 1000) % 10 === 0
  )
    m.mp = Math.min(m.info.MaxMana ?? m.info.Mana ?? 0, (m.mp ?? 0) + m.info.ManaRecovery);
}
