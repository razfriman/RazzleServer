import type { Field, Mob } from './field.ts';
import { Writer } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';

// Simulation advances only for occupied fields. A long pause never causes a
// burst of accumulated monster casts on the first tick after a player joins.
export function tickMonster(f: Field, m: Mob, now: number) {
  if ((m.lastTick ?? 0) > now) return;
  m.lastTick = now + 1000;
  if (m.hp > 1 && (m.poisonUntil ?? 0) > now) {
    const damage = Math.min(m.hp - 1, m.poisonDamage ?? 0);
    m.hp -= damage;
    f.broadcast(new Writer(Out.MobChangeHealth).i32(m.oid).u8(0).i32(damage).zeros(16));
  }
  // Its MP comes back by its recovery every ten seconds.
  if (
    m.info.ManaRecovery &&
    (m.mp ?? 0) < (m.info.MaxMana ?? m.info.Mana ?? 0) &&
    Math.floor(now / 1000) % 10 === 0
  )
    m.mp = Math.min(m.info.MaxMana ?? m.info.Mana ?? 0, (m.mp ?? 0) + m.info.ManaRecovery);
}
