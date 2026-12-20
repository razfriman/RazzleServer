import type { Field, Mob } from './field.ts';
import { Writer, type Reader } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';
import type { Player } from './player.ts';
import { award } from './combat.ts';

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

export class FieldEvent {
  private end = 0;
  private teams = new Map<number, number>();
  private hitPoints = new Map<number, number>();
  private scores = [0, 0];
  private f: Field;
  constructor(f: Field) {
    this.f = f;
  }
  start(p: Player) {
    if (!p.admin || this.end || ![109080000, 109080001, 109080002].includes(p.c.map)) return;
    this.end = p.channel.now() + 180000;
    for (const q of this.f.players.values()) {
      const team = this.teams.size % 2;
      this.teams.set(q.c.id, team);
      q.send(new Writer(Out.EventTeam).u8(team));
    }
    this.f.broadcast(new Writer(Out.MapClock).u8(2).i32(180));
    for (let id = 0; id < 10; id++) this.f.broadcast(new Writer(Out.CoconutHit).i16(id).i16(0).u8(0));
  }
  hit(p: Player, r: Reader) {
    const id = r.i16(),
      stance = r.i16(),
      team = this.teams.get(p.c.id);
    if (
      team === undefined ||
      p.channel.now() >= this.end ||
      id < 0 ||
      id >= 10 ||
      !p.ready('coconut', 400)
    )
      return;
    const hp = this.hitPoints.get(id) ?? 5;
    if (!hp) return;
    this.hitPoints.set(id, hp - 1);
    this.f.broadcast(
      new Writer(Out.CoconutHit)
        .i16(id)
        .i16(stance)
        .u8(hp === 1 ? 2 : 1),
    );
    if (hp === 1) {
      this.scores[team]!++;
      this.f.broadcast(new Writer(Out.CoconutScore).i16(this.scores[0]!).i16(this.scores[1]!));
      if (this.hitPoints.size === 10 && [...this.hitPoints.values()].every((n) => !n)) this.stop(true);
    }
  }
  stop(reward: boolean) {
    if (!this.end) return;
    this.end = 0;
    for (const p of this.f.players.values()) {
      const team = this.teams.get(p.c.id);
      if (reward && team !== undefined && this.scores[team]! > this.scores[1 - team]!) {
        award(p, 500);
        p.flush();
      }
      p.notice('Coconut Season ended. ' + this.scores.join(' - '));
    }
    this.scores = [0, 0];
    this.hitPoints.clear();
    this.teams.clear();
  }
  tick(now: number) {
    if (this.end && now >= this.end) this.stop(true);
  }
}
