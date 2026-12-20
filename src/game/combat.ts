import { levelGrowth } from './ability.ts';
import { Reader, Writer } from '../protocol/packet.ts';
import { In, Out } from '../protocol/opcodes.ts';
import { gainExp } from './character.ts';
import { near, type Field, type Mob } from './field.ts';
import { find, remove, quantityChange } from './inventory.ts';
import {
  afterAttack,
  attackLimit,
  attackRefusal,
  cooling,
  damageBuffs,
  inflict,
  onHit,
  snipe,
  startCooldown,
  summons,
  venom,
} from './skills.ts';
import { Effect } from './buffs.ts';
import { onKill } from './quests.ts';
import { rollEquipment } from './equipment.ts';
import { rollLoot } from './loot.ts';
import { autoStart, wantsItem } from './questbook.ts';
import type { Player } from './player.ts';

export function award(p: Player, amount: number) {
  const { c, field } = p;
  const level = c.level;
  gainExp(c, amount, p.config.EnableMultiLeveling, (x) => levelGrowth(x, p.data, p.channel.random));
  if (c.level !== level) {
    p.stats('level', 'hp', 'maxHp', 'mp', 'maxMp', 'exp', 'ap', 'sp');
    field.broadcast(new Writer(Out.RemotePlayerEffect).i32(c.id).u8(0), p);
    p.send(new Writer(Out.Effect).u8(0));
    autoStart(p);
  } else p.stats('exp');
  p.send(new Writer(Out.Message).u8(3).bool(true).i32(amount).bool(false).zeros(12));
}
function defeat(finalHit: Player, m: Mob) {
  const { field, channel } = finalHit;
  field.kill(m);
  finalHit.instance?.kill(finalHit, m.spawn.MapleId);
  // A taunted monster is worth its Taunt's share more EXP and drops.
  const taunted = (m.tauntUntil ?? 0) > channel.now() ? 1 + (m.taunt ?? 0) / 100 : 1;
  const shares = new Map<Player, number>();
  let owner = finalHit,
    best = 0;
  for (const [id, dealt] of m.damage) {
    const p = field.players.get(id);
    if (!p) continue;
    if (dealt > best) {
      owner = p;
      best = dealt;
    }
    const amount =
      (dealt / m.info.MaxHealth) * (m.info.Experience ?? 0) * channel.world.ExperienceRate * taunted;
    const group = p.social
      .nearby(p)
      .filter((q) => q === p || q.c.level >= Math.min(p.c.level, m.info.Level) - 5);
    if (group.length < 2) {
      shares.set(p, (shares.get(p) ?? 0) + amount);
    } else {
      const total = group.reduce((n, q) => n + q.c.level, 0);
      for (const q of group)
        shares.set(q, (shares.get(q) ?? 0) + amount * ((q === p ? 0.2 : 0) + (0.8 * q.c.level) / total));
    }
  }
  for (const [p, share] of shares) {
    // A monster's curse halves what the player earns.
    const amount = Math.floor(share * (1 + p.buffs.active(2311003) / 100) * (p.ailing(124) ? 0.5 : 1));
    if (amount > 0) award(p, Math.min(2147483647, amount));
    if (p !== finalHit) p.flush();
  }
  owner.c.kills++;
  onKill(owner, m.spawn.MapleId);
  owner.dirty = true;
  if (owner !== finalHit) owner.flush();
  // A party quest stage may hold back its monsters' loot.
  if (!field.loot) return;
  const drops = rollLoot(
    channel.loot,
    m.spawn.MapleId,
    channel.world.DropRate * taunted,
    channel.world.MesoRate,
    channel.random,
    (quest, item) => wantsItem(owner, quest, item),
  );
  for (const [index, d] of drops.entries()) {
    // The client spreads drops 25 units apart, alternating right and left.
    const offset = (index % 2 === 0 ? 1 : -1) * Math.ceil(index / 2) * 25;
    const position = { x: Math.max(-32768, Math.min(32767, m.position.x + offset)), y: m.position.y };
    field.drop(
      owner.c.id,
      m.oid,
      position,
      d.item,
      d.quantity,
      rollEquipment(owner, d.item),
      m.position,
    );
  }
}

export function attack(p: Player, r: Reader, op: number) {
  const { field, c, data } = p;
  const packed = r.u8(),
    targets = packed >> 4,
    hits = packed & 15,
    id = r.i32();
  r.u8();
  const display = r.u8(),
    animation = r.u8();
  const ranged = op === In.AttackRanged,
    magic = op === In.AttackMagic;
  const slot = ranged ? r.i16() : 0;
  const weapon = find(c, 1, -11);
  if (!weapon) return p.stats();
  const kind = Math.trunc(weapon.id / 10000);
  const soul = (kind === 145 && p.buffs.active(3101004)) || (kind === 146 && p.buffs.active(3201004));
  const ammo = ranged && !soul ? find(c, 2, slot) : undefined;
  if (ranged) r.u8();
  const level = c.skills[id] ?? 0,
    skill = data.skills.get(id)?.[level];
  if (
    id &&
    (Math.trunc(id / 1000) % 10 === 0 ||
      p.silencedUntil > p.channel.now() ||
      summons.has(id) ||
      damageBuffs.has(id) ||
      !level ||
      !skill ||
      (!skill.Damage && !skill.MagicAttack && id !== 3101005 && id !== snipe) ||
      attackRefusal(p, id) ||
      cooling(p, id))
  )
    return p.stats();
  if (
    magic !== !!skill?.MagicAttack ||
    targets > (skill?.MobCount ?? 1) ||
    hits > (skill?.HitCount ?? skill?.CostBullet ?? 1) * (p.buffs.active(4111002) ? 2 : 1) ||
    (!hits && targets)
  )
    return p.stats();
  const speed = (data.items.get(weapon.id)?.AttackSpeed ?? 5) + p.buffs.speedBonus(kind);
  if (!p.ready('attack', Math.max(210, 120 + speed * 30))) return;
  if (ranged && !soul) {
    const projectile = ammo && data.items.get(ammo.id);
    if (
      !ammo ||
      !(kind === 145
        ? projectile?.IsArrowForBow
        : kind === 146
          ? projectile?.IsArrowForCrossbow
          : kind === 147 && projectile?.IsThrowingStar) ||
      ammo.quantity < (skill?.CostBullet ?? 1)
    )
      return p.stats();
  }
  const infinite = p.buffs.value(Effect.infinity) > 0;
  if ((!infinite && c.mp < (skill?.CostMp ?? 0)) || c.hp <= (skill?.CostHp ?? 0)) return p.stats();
  const w = new Writer(
    magic
      ? Out.RemotePlayerMagicAttack
      : ranged
        ? Out.RemotePlayerRangedAttack
        : Out.RemotePlayerMeleeAttack,
  );
  w.i32(c.id).u8(packed).u8(level);
  if (id) w.i32(id);
  w.u8(display)
    .u8(animation)
    .u8(0)
    .i32(ammo?.id ?? 0);
  const shadow = p.buffs.value(0x4000000);
  const shadowPercent = id ? shadow & 255 : shadow >> 8;
  const damage = new Map<Mob, number>();
  for (let i = 0; i < targets; i++) {
    const oid = r.i32(),
      m = field.mobs.get(oid);
    if (
      !m ||
      m.friendly ||
      damage.has(m) ||
      !near(p.body.position, m.position, magic || ranged ? 900 : 450)
    )
      return;
    r.skip(14);
    w.i32(oid).u8(6);
    const cap = attackLimit(p, weapon, id, skill, m, false);
    let total = 0;
    for (let j = 0; j < hits; j++) {
      const raw = r.u32(),
        critical = raw > 0x7fffffff;
      const bound = critical && cap ? attackLimit(p, weapon, id, skill, m, true) : cap;
      const limit =
        j >= Math.ceil(hits / 2) && shadowPercent ? Math.ceil((bound * shadowPercent) / 100) : bound;
      const hit = Math.min(limit, raw & 0x7fffffff);
      w.i32(critical && bound > cap ? hit | 0x80000000 : hit);
      total += hit;
    }
    damage.set(m, total);
  }
  r.skip(4);
  p.buffs.cancel(4001003);
  // Shadow Claw throws stars of shadow, leaving the real ones in the bag.
  if (ammo && !p.buffs.value(Effect.shadowClaw)) {
    const cost = skill?.CostBullet ?? 1;
    if (data.items.get(ammo.id)?.IsRechargeable) {
      ammo.quantity -= cost;
      p.send(quantityChange(ammo));
    } else p.send(remove(c, ammo, cost));
    p.dirty = true;
  }
  if (skill) {
    startCooldown(p, id, skill);
    if (!infinite) c.mp -= skill.CostMp ?? 0;
    c.hp -= skill.CostHp ?? 0;
    p.stats('mp', 'hp');
  }
  field.broadcast(w.zeros(24), p);
  const landed = [...damage.values()].some(Boolean);
  for (const [mob, total] of damage) {
    if (total) {
      inflict(p, mob, id, skill);
      venom(p, mob, kind);
      if (!magic) onHit(p, mob);
    }
    damageMob(p, mob, total);
  }
  if (landed && !magic) afterAttack(p, id);
}
/** Zakum's body shrugs off damage while any of its arms lives. */
export const shielded = (field: Field, mob: Mob) =>
  (mob.spawn.MapleId >= 8800000 &&
    mob.spawn.MapleId <= 8800002 &&
    [...field.mobs.values()].some((m) => m.spawn.MapleId >= 8800003 && m.spawn.MapleId <= 8800010)) ||
  // Horntail himself is hurt only through his parts.
  mob.spawn.MapleId === horntail;
/**
 * Horntail: his heads, hands, wings, legs and tails share one health, the
 * Horntail monster's, which is exactly theirs added up in v55's data. It falls
 * with the last of them.
 */
export const horntail = 8810018;
const horntailPart = (id: number) => id >= 8810002 && id <= 8810009;
export function damageMob(p: Player, mob: Mob, total: number) {
  if (total <= 0 || !p.field.mobs.has(mob.oid) || shielded(p.field, mob)) return;
  const dealt = Math.min(mob.hp, total);
  mob.damage.set(p.c.id, (mob.damage.get(p.c.id) ?? 0) + dealt);
  mob.hp -= total;
  mob.hitAt = p.channel.now();
  mob.hitBy = p.c.id;
  if (total >= (mob.info.Pushed ?? 1)) mob.knockAt = mob.hitAt;
  const part = horntailPart(mob.spawn.MapleId);
  const body = part ? [...p.field.mobs.values()].find((m) => m.spawn.MapleId === horntail) : undefined;
  if (body) {
    body.damage.set(p.c.id, (body.damage.get(p.c.id) ?? 0) + dealt);
    body.hp = Math.max(1, body.hp - dealt);
    body.hitAt = mob.hitAt;
    body.hitBy = p.c.id;
  }
  if (mob.hp <= 0) defeat(p, mob);
  if (body && ![...p.field.mobs.values()].some((m) => horntailPart(m.spawn.MapleId))) {
    body.hp = 0;
    defeat(p, body);
  }
}
export function takeDamage(p: Player, r: Reader) {
  const type = r.u8(),
    amount = r.i32();
  // v40 encodes contact damage as signed -1. Values below -1 are mob skills.
  if ((type >= 0x80 && type !== 0xff) || amount <= 0) return;
  if (r.u8()) r.i32();
  const oid = r.i32(),
    id = r.i32(),
    stance = r.u8();
  const m = p.field.mobs.get(oid);
  if (
    !m ||
    m.friendly ||
    m.spawn.MapleId !== id ||
    !near(p.body.position, m.position, 900) ||
    !p.ready('damage', 500)
  )
    return;
  hurt(p, m, Math.min(amount, Math.max(10, (m.info.WeaponAttack ?? 100) * 3)), type, stance);
}
/**
 * A monster's blow or touch lands on the player: everything that dodges,
 * blocks, returns or softens it, then the damage and a knockback. The damage
 * taken, or -1 when the blow missed or was blocked.
 */
export function hurt(
  p: Player,
  m: Mob,
  amount: number,
  type = 255,
  stance = 0,
  knock = true,
  magic = false,
) {
  if (p.buffs.value(0x400) || !p.c.hp || p.invulnerable) return -1;
  const now = p.channel.now();
  if (inSmoke(p, now)) return -1;
  // A blinded monster's touch often misses.
  if ((m.blindUntil ?? 0) > now && p.channel.random() * 100 < (m.blindness ?? 0)) return miss(p, 'MISS');
  const own = (id: number) => p.data.skills.get(id)?.[p.c.skills[id] ?? 0];
  // Shadow Shifter: a fourth-job thief sometimes slips the blow entirely.
  const shifter = own(p.c.job === 412 ? 4120002 : 4220002);
  if (shifter?.Probability && p.channel.random() * 100 < shifter.Probability) return miss(p, 'MISS');
  // Guardian: a Hero's or Paladin's shield sometimes blocks it, stunning the monster.
  const guardian = own(p.c.job === 112 ? 1120005 : 1220006);
  const shield = p.c.items.some((i) => i.slot === -10 && Math.trunc(i.id / 10000) === 109);
  if (guardian?.Probability && shield && p.channel.random() * 1000 < guardian.Probability) {
    if (!m.info.IsBoss)
      m.frozenUntil = Math.max(m.frozenUntil ?? 0, now + (guardian.BuffTime ?? 2) * 1000);
    return miss(p, 'BLOCK');
  }
  // Achilles: a fourth-job warrior takes a share less.
  const achilles = [1120004, 1220005, 1320005]
    .map((id) => p.data.skills.get(id)?.[p.c.skills[id] ?? 0]?.ParameterA)
    .find(Boolean);
  const incoming = Math.floor((amount * (achilles ?? 1000)) / 1000);
  // Power Guard turns part of a physical blow back on the monster, up to a
  // tenth of its HP, and takes that much off; Mana Reflection, by its chance,
  // returns a multiple of a magic one, up to a fifth.
  const guard = magic ? 0 : p.buffs.value(Effect.powerGuard);
  const bounced = guard
    ? Math.min(Math.floor((incoming * guard) / 100), Math.floor(m.info.MaxHealth / 10))
    : 0;
  const mana = magic ? p.buffs.value(Effect.manaReflection) : 0;
  const reflector = mana ? p.buffs.source(Effect.manaReflection) : undefined;
  const chance = reflector
    ? (p.data.skills.get(reflector)?.[p.c.skills[reflector] ?? 0]?.Probability ?? 100)
    : 0;
  const reflected =
    mana && p.channel.random() * 100 < chance
      ? Math.min(Math.floor((incoming * mana) / 100), Math.floor(m.info.MaxHealth / 5))
      : 0;
  if (bounced + reflected > 0) damageMob(p, m, bounced + reflected);
  const absorbed = Math.min(p.c.mp, Math.floor(((incoming - bounced) * p.buffs.value(0x200)) / 100));
  if (absorbed) {
    p.c.mp -= absorbed;
    p.stats('mp');
  }
  const damage = Math.floor((incoming - bounced - absorbed) * (1 - p.buffs.active(2301003) / 100));
  p.c.hp = Math.max(0, p.c.hp - damage);
  p.stats('hp');
  p.field.broadcast(
    new Writer(Out.RemotePlayerGetDamage)
      .i32(p.c.id)
      .u8(type)
      .i32(damage)
      .i32(m.oid)
      .i32(m.spawn.MapleId)
      .u8(stance)
      .bool(false)
      .i32(damage),
    p,
  );
  if (!p.c.hp) {
    p.closeInteraction();
    p.buffs.clear();
    p.companions.close();
    p.cure();
    return damage;
  }
  // The blow knocks the player back, unless Power Stance holds them.
  const held = p.buffs.value(Effect.powerStance);
  if (knock && !(held && p.channel.random() * 100 < held)) p.knock?.(m.position);
  return damage;
}
function miss(p: Player, word: string) {
  p.pop?.(word);
  return -1;
}
/** Whether the player stands in their own or their party's smokescreen. */
export function inSmoke(p: Player, now: number) {
  const party = p.social.party(p)?.id;
  const { x, y } = p.body.position;
  for (const [owner, mist] of p.field.mists) {
    if (mist.until <= now) {
      p.field.mists.delete(owner);
      continue;
    }
    const dx = x - mist.x,
      dy = y - mist.y;
    if (
      (owner === p.c.id || (party !== undefined && mist.party === party)) &&
      dx >= mist.left &&
      dx <= mist.right &&
      dy >= mist.top &&
      dy <= mist.bottom
    )
      return true;
  }
  return false;
}
