// Monster attacks and skills, from the client's own data. A monster with a
// player to fight (one that hit it, or anyone near for a monster that attacks
// on sight) picks a skill when one is ready and worth using, or else an attack
// whose range holds that player. It stands to play the action, and the blow or
// spell lands when the client's attackAfter or effectAfter says. Run by the
// field, many times a second. Our own code, after v55's Mob.img and
// Skill/MobSkill.img.
import type { Field, Mob } from './field.ts';
import type { Player } from './player.ts';
import type { MobAttack, MobSkill } from './data.ts';
import { guardianFactor } from './guardian.ts';
import { hurt } from './combat.ts';
import { equipped } from './equipment.ts';

/** An attack or skill a monster is playing. */
export interface Busy {
  act: string;
  left: boolean;
  /** It stands still until then, while the action plays. */
  still: number;
  /** When the blow or spell lands, and when the monster is done with it. */
  at: number;
  until: number;
  attack?: MobAttack;
  skill?: number;
  level?: number;
  target?: number;
  done?: boolean;
}
/** What players' browsers draw for a monster's attack or skill. */
export interface MobShow {
  type: 'mob';
  id: number;
  template: number;
  act: string;
  left: boolean;
  /** The image the monster's art comes from, following a link. */
  art?: string;
  /** Milliseconds until the blow or spell lands; 0 when this is the landing. */
  at: number;
  attack?: number;
  ball?: boolean;
  skill?: number;
  level?: number;
  /** The player a thrown ball flies at, and how long it flies before landing. */
  target?: number;
  flight?: number;
  /** On landing: the players hit and the damage each took (-1 for a miss). */
  hits?: { id: number; damage: number }[];
  /** On landing: the monsters a skill strengthened or healed. */
  mobs?: number[];
}
/** A monster template's action lengths and art, from the client archive when it is there. */
export type Look = (template: number) => { spans: Record<string, number>; art: string } | undefined;
/** The same with how it moves. */
export type MobLook = (template: number) =>
  | {
      spans: Record<string, number>;
      art: string;
      speed: number;
      flySpeed: number;
      actions: string[];
    }
  | undefined;

type Box = {
  lt?: { X?: number; Y?: number };
  rb?: { X?: number; Y?: number };
  sp?: { X?: number; Y?: number };
  r?: number;
};

/** A monster stays angry this long after its last hit. */
const angerTime = 20000,
  /** A monster that attacks on sight looks this far for someone. */
  sight = 500,
  /** Lengths for actions whose art the server can't see. */
  attackSpan = 1200,
  skillSpan = 900;

// The client draws ranges for a monster facing left; facing right mirrors them.
export function within(m: Mob, left: boolean, box: Box, at: { x: number; y: number }, slack = 0) {
  const dx = at.x - m.position.x,
    dy = at.y - m.position.y;
  const x = left ? dx : -dx;
  if (box.r) {
    const sx = box.sp?.X ?? 0,
      sy = box.sp?.Y ?? 0;
    return Math.hypot(x - sx, dy - sy) <= Math.abs(box.r) + slack;
  }
  if (!box.lt && !box.rb) return false;
  return (
    x >= (box.lt?.X ?? 0) - slack &&
    x <= (box.rb?.X ?? 0) + slack &&
    dy >= (box.lt?.Y ?? 0) - slack - 10 &&
    dy <= (box.rb?.Y ?? 0) + slack + 10
  );
}
const attackBox = (a: MobAttack): Box => ({ lt: a.RangeLt, rb: a.RangeRb, sp: a.RangeSp, r: a.RangeR });
const skillBox = (s: MobSkill): Box => ({ lt: s.Lt, rb: s.Rb });
const alive = (q: Player) => q.c.hp > 0;

/** The player a monster fights: who hit it lately, or for a monster that attacks on sight, whoever is near. */
function quarry(f: Field, m: Mob, now: number) {
  if (m.hitBy !== undefined && now - (m.hitAt ?? 0) < angerTime)
    for (const q of f.players.values())
      if (q.c.id === m.hitBy && alive(q) && Math.abs(q.body.position.x - m.position.x) < 1200) return q;
  if (!m.info.IsFirstAttack) return;
  let best: Player | undefined,
    gap = sight;
  for (const q of f.players.values()) {
    if (!alive(q)) continue;
    const d = Math.hypot(q.body.position.x - m.position.x, q.body.position.y - m.position.y);
    if (d < gap) [best, gap] = [q, d];
  }
  return best;
}
// Facing its prey, unless it never turns, as Zakum doesn't.
const facing = (m: Mob, q: Player) =>
  m.info.IsNoFlip ? (m.stance & 1) === 1 : q.body.position.x < m.position.x;

/** Drive every monster's attacks and skills on the field. */
export function mobMind(f: Field, now: number, look: Look = () => undefined) {
  if (!f.players.size) return;
  mists(f, now);
  for (const m of f.mobs.values()) {
    if (m.friendly || m.hp <= 0) continue;
    m.mp ??= m.info.MaxMana ?? m.info.Mana ?? 0;
    const b = m.busy;
    if (b) {
      if (!b.done && now >= b.at) {
        b.done = true;
        land(f, m, b, now, look);
      }
      if (now < b.until) continue;
      m.busy = undefined;
    }
    if ((m.frozenUntil ?? 0) > now) continue;
    const prey = quarry(f, m, now);
    if (!prey) continue;
    if (m.info.Skills?.length && now >= (m.nextSkill ?? 0) && cast(f, m, prey, now, look)) continue;
    if (now >= (m.nextAttack ?? 0)) strike(f, m, prey, now, look);
  }
}

function strike(f: Field, m: Mob, prey: Player, now: number, look: Look) {
  const left = facing(m, prey);
  const seen = look(m.spawn.MapleId);
  const ready = Object.values(m.info.Attacks ?? {}).filter(
    (a) =>
      (a.MpConsume ?? 0) <= (m.mp ?? 0) &&
      (!seen || seen.spans[`attack${a.Id}`]) &&
      within(m, left, attackBox(a), prey.body.position),
  );
  if (!ready.length) {
    m.nextAttack = now + 300;
    return;
  }
  const a = ready[Math.floor(f.channel.random() * ready.length)]!;
  m.mp = (m.mp ?? 0) - (a.MpConsume ?? 0);
  const act = `attack${a.Id}`;
  const span = seen?.spans[act] ?? attackSpan;
  const ball = !!a.IsBall || a.Type === 2;
  // A thrown ball takes time to cross the gap.
  const flight = ball
    ? (Math.abs(prey.body.position.x - m.position.x) / Math.max(200, a.BulletSpeed ?? 600)) * 1000
    : 0;
  const at = now + Math.min(span, a.AttackAfter ?? span * 0.6) + flight;
  m.busy = {
    act,
    left,
    still: now + span,
    at,
    until: Math.max(now + span, at),
    attack: a,
    target: prey.c.id,
  };
  // Bosses, with many parts, pause longer between blows.
  m.nextAttack =
    m.busy.until + (m.info.IsBoss ? 3000 + f.channel.random() * 4000 : 800 + f.channel.random() * 1700);
  f.show({
    type: 'mob',
    id: m.oid,
    template: m.spawn.MapleId,
    act,
    left,
    art: seen?.art,
    at: at - now,
    attack: a.Id,
    ...(ball && { ball: true, target: prey.c.id, flight: Math.round(flight) }),
  });
}

function cast(f: Field, m: Mob, prey: Player, now: number, look: Look) {
  const list = m.info.Skills!;
  const ability = list[Math.floor(f.channel.random() * list.length)]!;
  const id = ability.MapleId,
    level = ability.Level;
  const s = f.channel.data.mobSkills.get(id)?.[level];
  m.nextSkill = now + 2000;
  m.skillReady ??= new Map();
  if (
    !s ||
    (m.skillReady.get(id) ?? 0) > now ||
    (s.PercentageLimitHp && m.hp * 100 > m.info.MaxHealth * s.PercentageLimitHp) ||
    (s.MpCost ?? 0) > (m.mp ?? 0)
  )
    return false;
  const left = facing(m, prey);
  if (!worthwhile(f, m, id, s, left, now)) return false;
  m.mp = (m.mp ?? 0) - (s.MpCost ?? 0);
  m.skillReady.set(id, now + (s.Cooldown ?? 10) * 1000);
  m.nextSkill = now + (m.info.IsBoss ? 6000 : 3000) + f.channel.random() * 4000;
  const seen = look(m.spawn.MapleId);
  const named = `skill${ability.Action ?? 1}`;
  const act = !seen || seen.spans[named] ? named : 'stand';
  const span = seen?.spans[named] ?? skillSpan;
  const at = now + Math.min(span, ability.EffectDelay || span * 0.6);
  m.busy = {
    act,
    left,
    still: now + span,
    at,
    until: Math.max(now + span, at),
    skill: id,
    level,
    target: prey.c.id,
  };
  f.show({
    type: 'mob',
    id: m.oid,
    template: m.spawn.MapleId,
    act,
    left,
    art: seen?.art,
    at: at - now,
    skill: id,
    level,
  });
  return true;
}

/** Whether a skill would do anything now. */
function worthwhile(f: Field, m: Mob, id: number, s: MobSkill, left: boolean, now: number) {
  const players = () =>
    [...f.players.values()].some((q) => alive(q) && within(m, left, skillBox(s), q.body.position));
  if (id >= 100 && id <= 103) return !boosted(m, id, now);
  if (id >= 110 && id <= 113) return !boosted(m, id - 10, now);
  if (id === 114)
    return [...f.mobs.values()].some(
      (o) => o.hp < o.info.MaxHealth && (o === m || within(m, left, skillBox(s), o.position)),
    );
  // A poison mist's area runs mostly behind the monster in the client's data, so either side will do.
  if (id === 131)
    return [...f.players.values()].some(
      (q) =>
        alive(q) &&
        (within(m, left, skillBox(s), q.body.position) ||
          within(m, !left, skillBox(s), q.body.position)),
    );
  if (id >= 120 && id <= 129) return players();
  if (id === 140 || id === 141) return (m.guardUntil ?? 0) <= now;
  if (id === 200) {
    const mine = [...f.mobs.values()].filter((o) => o.summoner === m.oid).length;
    return mine < (s.SummonLimit ?? 10) && s.Summons.length > 0;
  }
  // 150 to 157 belong to the Monster Carnival.
  return false;
}
const boosted = (m: Mob, id: number, now: number) => (m.boosts?.get(id)?.until ?? 0) > now;

function land(f: Field, m: Mob, b: Busy, now: number, look: Look) {
  const show: MobShow = {
    type: 'mob',
    id: m.oid,
    template: m.spawn.MapleId,
    act: b.act,
    left: b.left,
    art: look(m.spawn.MapleId)?.art,
    at: 0,
  };
  if (b.attack) {
    const a = b.attack;
    const ball = !!a.IsBall || a.Type === 2;
    // A ball strikes the one it was thrown at, if it is still close to where it flew; other attacks, everyone in range.
    const struck = [...f.players.values()].filter(
      (q) =>
        alive(q) &&
        (!ball || q.c.id === b.target) &&
        within(m, b.left, attackBox(a), q.body.position, ball ? 40 : 10),
    );
    show.attack = a.Id;
    show.hits = struck.map((q) => ({ id: q.c.id, damage: blow(f, m, q, a, now) }));
    if (show.hits.length) f.show(show);
    return;
  }
  const id = b.skill!,
    level = b.level ?? 1;
  const s = f.channel.data.mobSkills.get(id)?.[level];
  if (!s) return;
  show.skill = id;
  show.level = level;
  const box = skillBox(s);
  const until = now + (s.Duration ?? 10) * 1000;
  const touched = (o: Mob) => o === m || within(m, b.left, box, o.position);
  if (id >= 100 && id <= 103) {
    boost(m, id, s.ParameterA ?? 100, until);
    show.mobs = [m.oid];
  } else if (id >= 110 && id <= 113) {
    show.mobs = [];
    for (const o of f.mobs.values())
      if (touched(o)) {
        boost(o, id - 10, s.ParameterA ?? 100, until);
        show.mobs.push(o.oid);
      }
  } else if (id === 114) {
    show.mobs = [];
    for (const o of f.mobs.values())
      if (touched(o) && o.hp < o.info.MaxHealth) {
        o.hp = Math.min(
          o.info.MaxHealth,
          o.hp + (s.ParameterA ?? 0) + Math.floor(f.channel.random() * (s.ParameterB ?? 0)),
        );
        show.mobs.push(o.oid);
      }
  } else if (id === 140 || id === 141) {
    m.guard = id;
    m.guardUntil = until;
    show.mobs = [m.oid];
  } else if (id === 200) {
    const mine = [...f.mobs.values()].filter((o) => o.summoner === m.oid).length;
    let room = (s.SummonLimit ?? 10) - mine;
    for (const template of s.Summons) {
      if (room-- <= 0) break;
      const x = m.position.x + Math.round((f.channel.random() - 0.5) * 120);
      const made = f.summon(template, { x, y: m.position.y }, m.foothold);
      if (made) made.summoner = m.oid;
    }
  } else if (id === 131) {
    // A poison mist on the ground in front of it.
    const lt = s.Lt ?? { X: -100, Y: -100 },
      rb = s.Rb ?? { X: 100, Y: 0 };
    // It lies on the side its target stands.
    const prey = [...f.players.values()].find((q) => q.c.id === b.target);
    const side = prey && !within(m, b.left, box, prey.body.position) ? !b.left : b.left;
    const [x1, x2] = side ? [lt.X ?? 0, rb.X ?? 0] : [-(rb.X ?? 0), -(lt.X ?? 0)];
    f.mists.set(-m.oid, {
      x: m.position.x + Math.round((x1 + x2) / 2),
      y: m.position.y,
      left: Math.round((x1 - x2) / 2),
      right: Math.round((x2 - x1) / 2),
      top: lt.Y ?? -100,
      bottom: rb.Y ?? 0,
      until,
      poison: s.ParameterA ?? 1,
      level,
    });
  } else {
    show.hits = [];
    for (const q of f.players.values()) {
      // An administrator in god mode is out of reach of every skill.
      if (!alive(q) || q.invulnerable || !within(m, b.left, box, q.body.position)) continue;
      if (id === 129) {
        banish(f, m, q);
        continue;
      }
      if (id === 127) {
        if (f.channel.random() * 100 < (s.Chance ?? 100) && !q.buffs.active(2321005)) q.buffs.clear();
        continue;
      }
      if (afflict(m, q, id, level, now)) show.hits.push({ id: q.c.id, damage: 0 });
    }
  }
  f.show(show);
}

/** One attack's blow on one player: its damage, then what else it does. */
function blow(f: Field, m: Mob, q: Player, a: MobAttack, now: number) {
  const magic = !!a.Magic;
  const base = a.PaDamage ?? (magic ? m.info.MagicAttack : m.info.WeaponAttack) ?? 1;
  const taken = hurt(q, m, mobDamage(q, m, base, magic), !!a.IsKnockback || !magic, magic);
  if (taken < 0 || !q.c.hp) return taken;
  if (a.IsDeadly) {
    q.c.hp = 1;
    q.c.mp = Math.min(q.c.mp, 1);
    q.stats('hp', 'mp');
  }
  if (a.MpBurn) {
    q.c.mp = Math.max(0, q.c.mp - a.MpBurn);
    q.stats('mp');
  }
  if (a.SkillId) afflict(m, q, a.SkillId, a.SkillLevel ?? 1, now);
  void f;
  return taken;
}

/**
 * A monster's blow: its attack, raised by its power-ups, rolled from 85% to
 * all of it, less three quarters of the player's defence. The one published
 * formula we could find; v55's own isn't known.
 */
export function mobDamage(q: Player, m: Mob, base: number, magic: boolean) {
  const now = q.channel.now();
  base *= guardianFactor(m, magic ? 152 : 150);
  const up = m.boosts?.get(magic ? 101 : 100);
  const attack = up && up.until > now ? (base * up.x) / 100 : base;
  const roll = attack * (0.85 + q.channel.random() * 0.15);
  const defence = magic
    ? equipped(q, 'MagicDefense') + q.buffs.value(8)
    : equipped(q, 'WeaponDefense') + q.buffs.value(2);
  return Math.max(1, Math.floor(roll - defence * 0.75));
}
export function carnivalMiss(p: Player, m: Mob) {
  const accuracy = (m.info.Accuracy ?? 0) * guardianFactor(m, 154);
  const dodge =
    p.buffs.stat(p.c.dex) / 4 +
    p.buffs.stat(p.c.luk) / 2 +
    equipped(p, 'Avoidability') +
    p.buffs.value(32);
  return accuracy > 0 && dodge > 0 && p.channel.random() > accuracy / (accuracy + dodge);
}

export function mobGuard(m: Mob, magic: boolean, now: number) {
  const up = m.boosts?.get(magic ? 103 : 102);
  return up && up.until > now ? up.x / 100 : 1;
}

export function boost(m: Mob, id: number, x: number, until: number) {
  m.boosts ??= new Map();
  m.boosts.set(id, { x, until });
}

const words: Record<number, string> = {
  120: 'You are sealed: no skills.',
  121: 'Darkness falls over your eyes.',
  122: 'You feel weak: you cannot jump.',
  123: 'You are stunned.',
  124: 'You are cursed: you earn half the EXP.',
  125: 'You are poisoned.',
  126: 'You are slowed.',
  128: 'You are seduced!',
};
/** A monster's skill takes hold of a player, by its chance; Holy Shield keeps every one off. */
export function afflict(m: Mob, q: Player, id: number, level: number, now: number) {
  const s = q.channel.data.mobSkills.get(id)?.[level];
  if (!s || q.channel.random() * 100 >= (s.Chance ?? 100)) return false;
  return ail(q, id, level, now, m.position.x);
}
/** Lay a monster skill's ailment on a player, chance aside; Holy Shield keeps it off. */
export function ail(q: Player, id: number, level: number, now: number, from?: number) {
  const s = q.channel.data.mobSkills.get(id)?.[level];
  if (!s || !words[id] || q.buffs.active(2321005)) return false;
  q.ailments.set(id, {
    until: now + (s.Duration ?? 10) * 1000,
    level,
    x: s.ParameterA ?? 0,
    ...(id === 128 && { from: from ?? q.body.position.x }),
  });
  q.notice(words[id]!);
  return true;
}

function banish(f: Field, m: Mob, q: Player) {
  const to = m.info.BanMap ?? f.info.ReturnMapId;
  if (!to || to === 999999999 || q.instance) return;
  q.notice('A monster has sent you elsewhere.');
  q.warp(to, m.info.BanPortal);
}

/** Players in a monster's poison mist are poisoned while they stand in it. */
function mists(f: Field, now: number) {
  for (const [owner, mist] of f.mists) {
    if (!mist.poison) continue;
    if (mist.until <= now) {
      f.mists.delete(owner);
      continue;
    }
    for (const q of f.players.values()) {
      if (!alive(q) || q.invulnerable || q.buffs.active(2321005)) continue;
      const dx = q.body.position.x - mist.x,
        dy = q.body.position.y - mist.y;
      if (dx < mist.left || dx > mist.right || dy < mist.top || dy > mist.bottom + 10) continue;
      const had = q.ailing(125);
      q.ailments.set(125, { until: now + 1500, level: mist.level ?? 1, x: mist.poison });
      if (!had) q.notice(words[125]!);
    }
  }
}
