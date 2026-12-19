import { Reader, Writer } from '../protocol/packet.ts';
import { In, Out } from '../protocol/opcodes.ts';
import { gainExp } from './character.ts';
import { near, type Mob } from './field.ts';
import { find, remove, quantityChange } from './inventory.ts';
import { rollLoot } from './loot.ts';
import type { Player } from './player.ts';

function award(p: Player, amount: number) {
  const { c, field } = p;
  const level = c.level;
  gainExp(c, amount, p.config.EnableMultiLeveling);
  if (c.level !== level) {
    p.stats('level', 'hp', 'maxHp', 'mp', 'maxMp', 'exp', 'ap', 'sp');
    field.broadcast(new Writer(Out.RemotePlayerEffect).i32(c.id).u8(0), p);
    p.send(new Writer(Out.Effect).u8(0));
  } else p.stats('exp');
  p.send(new Writer(Out.Message).u8(3).bool(true).i32(amount).bool(false).zeros(12));
}
function defeat(finalHit: Player, m: Mob) {
  const { field, channel } = finalHit;
  field.kill(m);
  let owner = finalHit,
    best = 0;
  for (const [id, dealt] of m.damage) {
    const p = field.players.get(id);
    if (!p) continue;
    if (dealt > best) {
      owner = p;
      best = dealt;
    }
    const amount = Math.floor(
      (dealt / m.info.MaxHealth) * (m.info.Experience ?? 0) * channel.world.ExperienceRate,
    );
    if (amount > 0) award(p, Math.min(2147483647, amount));
    if (p !== finalHit) p.flush();
  }
  owner.c.kills++;
  owner.dirty = true;
  if (owner !== finalHit) owner.flush();
  const drops = rollLoot(channel.loot, m.spawn.MapleId, channel.world.DropRate, channel.world.MesoRate);
  for (const [index, d] of drops.entries()) {
    const offset = (index % 2 === 0 ? 1 : -1) * Math.ceil(index / 2) * 20;
    const position = { x: Math.max(-32768, Math.min(32767, m.position.x + offset)), y: m.position.y };
    field.drop(owner.c.id, m.oid, position, d.item, d.quantity);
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
  const ammo = ranged ? find(c, 2, r.i16()) : undefined;
  if (ranged) r.u8();
  const level = c.skills[id] ?? 0,
    skill = data.skills.get(id)?.[level];
  if (id && (!level || !skill || (!skill.Damage && !skill.MagicAttack))) return p.stats();
  if (
    magic !== !!skill?.MagicAttack ||
    targets > (skill?.MobCount ?? 1) ||
    hits > (skill?.HitCount ?? skill?.CostBullet ?? 1) ||
    (!hits && targets)
  )
    return p.stats();
  const weapon = find(c, 1, -11);
  if (!weapon || !p.ready('attack', 240)) return;
  if (ranged) {
    const projectile = ammo && data.items.get(ammo.id);
    if (
      !ammo ||
      (!projectile?.IsArrow && !projectile?.IsThrowingStar) ||
      ammo.quantity < (skill?.CostBullet ?? 1)
    )
      return p.stats();
  }
  if (c.mp < (skill?.CostMp ?? 0) || c.hp <= (skill?.CostHp ?? 0)) return p.stats();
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
  const damage = new Map<Mob, number>();
  // Client damage rolls are advisory. Bound each by the equipped weapon, stats and learned skill.
  const power = (data.items.get(weapon.id)?.WeaponAttack ?? 1) + p.buffs.value(1);
  const cap = Math.ceil(
    ((c.str + c.dex + c.luk + c.int) *
      Math.max(power, skill?.MagicAttack ?? 0) *
      0.09 *
      (skill?.Damage ?? 100)) /
      100,
  );
  for (let i = 0; i < targets; i++) {
    const oid = r.i32(),
      m = field.mobs.get(oid);
    if (!m || damage.has(m) || !near(p.body.position, m.position, magic || ranged ? 900 : 450)) return;
    r.skip(14);
    w.i32(oid).u8(6);
    let total = 0;
    for (let j = 0; j < hits; j++) {
      const hit = Math.min(cap, r.u32() & 0x7fffffff);
      w.i32(hit);
      total += hit;
    }
    damage.set(m, total);
  }
  r.skip(4);
  p.buffs.cancel(4001003);
  if (ammo) {
    const cost = skill?.CostBullet ?? 1;
    if (data.items.get(ammo.id)?.IsRechargeable) {
      ammo.quantity -= cost;
      p.send(quantityChange(ammo));
    } else p.send(remove(c, ammo, cost));
    p.dirty = true;
  }
  if (skill) {
    c.mp -= skill.CostMp ?? 0;
    c.hp -= skill.CostHp ?? 0;
    p.stats('mp', 'hp');
  }
  field.broadcast(w.zeros(24), p);
  for (const [mob, total] of damage) {
    if (!total) continue;
    mob.damage.set(c.id, (mob.damage.get(c.id) ?? 0) + Math.min(mob.hp, total));
    mob.hp -= total;
    if (mob.hp <= 0) defeat(p, mob);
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
  if (!m || m.spawn.MapleId !== id || !near(p.body.position, m.position, 900) || !p.ready('damage', 500))
    return;
  if (p.buffs.value(0x400)) return;
  const incoming = Math.min(amount, Math.max(10, (m.info.WeaponAttack ?? 100) * 3));
  const absorbed = Math.min(p.c.mp, Math.floor((incoming * p.buffs.value(0x200)) / 100));
  if (absorbed) {
    p.c.mp -= absorbed;
    p.stats('mp');
  }
  const damage = incoming - absorbed;
  p.c.hp = Math.max(0, p.c.hp - damage);
  p.stats('hp');
  p.field.broadcast(
    new Writer(Out.RemotePlayerGetDamage)
      .i32(p.c.id)
      .u8(type)
      .i32(damage)
      .i32(oid)
      .i32(id)
      .u8(stance)
      .bool(false)
      .i32(damage),
    p,
  );
  if (!p.c.hp) {
    p.closeInteraction();
    p.buffs.clear();
  }
}
