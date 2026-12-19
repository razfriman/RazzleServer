import type { Field, Mob } from './field.ts';
import { near } from './field.ts';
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
  if ((m.frozenUntil ?? 0) > now || !m.damage.size || !m.info.Skills?.length || (m.nextSkill ?? 0) > now)
    return;
  const ability = m.info.Skills[Math.floor(f.channel.random() * m.info.Skills.length)]!;
  const id = ability.MapleId,
    skill = f.channel.data.mobSkills.get(id)?.[ability.Level];
  m.nextSkill = now + 10000;
  if (!skill || m.hp * 100 > m.info.MaxHealth * (skill.PercentageLimitHp ?? 100)) return;
  m.nextSkill = now + Math.max(5, skill.Cooldown ?? 15) * 1000;
  const until = now + 1000 * Math.min(60, skill.Duration ?? 10);
  if (id === 114) {
    const hp = Math.min(m.info.MaxHealth - m.hp, Math.max(0, skill.ParameterA ?? 0));
    m.hp += hp;
    f.broadcast(new Writer(Out.MobChangeHealth).i32(m.oid).u8(0).i32(-hp).zeros(16));
  } else if (id === 200) {
    for (const mob of skill.Summons) f.summon(mob, m.position, m.foothold);
  } else if (id === 140 || id === 141) {
    m.guard = id;
    m.guardUntil = until;
  } else
    for (const q of f.players.values()) {
      if (!q.c.hp || !near(m.position, q.body.position, 500)) continue;
      if (id === 120) q.silencedUntil = until;
      else if (id === 121) q.blindUntil = until;
      else if (id === 125) q.poisonUntil = until;
      else continue;
      q.notice(id === 120 ? 'Silenced!' : id === 121 ? 'Blinded!' : 'Poisoned!');
    }
}

export class FieldEvent {
  private end = 0;
  private teams = new Map<number, number>();
  private hitPoints = new Map<number, number>();
  private scores = [0, 0];
  private reactor = 0;
  private resetAt = 0;
  private f: Field;
  constructor(f: Field) {
    this.f = f;
  }
  join(p: Player) {
    if (p.c.map === 280030000 && !this.resetAt)
      p.send(new Writer(Out.ReactorEnterField).i16(0).u8(this.reactor).i16(-300).i16(-221).i16(514));
  }
  activate(p: Player, index: number, stance: number) {
    const f = this.f;
    if (
      p.c.map !== 280030000 ||
      index !== 0 ||
      p.c.level < 50 ||
      this.resetAt ||
      f.mobs.size ||
      !near(p.body.position, { x: -300, y: -221 }, 350) ||
      !p.ready('reactor', 500)
    )
      return false;
    this.reactor++;
    f.broadcast(
      new Writer(Out.ReactorChangeState)
        .i16(0)
        .u8(this.reactor)
        .i16(-300)
        .i16(-221)
        .i16(stance)
        .u8(0)
        .u8(4),
    );
    if (this.reactor === 3) {
      this.resetAt = f.channel.now() + 1800000;
      f.broadcast(new Writer(Out.ReactorLeaveField).i16(0));
      for (let i = 0; i < 8; i++)
        f.summon(8800003 + i, { x: i < 4 ? -95 : 95, y: -560 + (i % 4) * 90 }, 0);
    }
    return true;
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
    if (this.resetAt && now >= this.resetAt && !this.f.mobs.size) {
      this.resetAt = this.reactor = 0;
      for (const p of this.f.players.values()) this.join(p);
    }
  }
}
