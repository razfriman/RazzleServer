import assert from 'node:assert/strict';
import test from 'node:test';
import { attackLimit, attackRefusal, cast, damageBonus, onHit, snipe } from '../src/game/skills.ts';
import { Effect } from '../src/game/buffs.ts';
import { In } from '../src/protocol/opcodes.ts';
import { Writer } from '../src/protocol/packet.ts';
import type { Player } from '../src/game/player.ts';
import type { Mob } from '../src/game/field.ts';
import { handle, world } from './world.ts';

/** A world on a clock the test moves, where every roll comes up 0. */
async function hero(t: Parameters<typeof world>[0], name: string, job: number) {
  const clock = { now: 1_000_000 };
  const { add } = await world(
    t,
    ':memory:',
    () => clock.now,
    () => 0,
  );
  const p = await add(name);
  Object.assign(p.c, { job, level: 150, hp: 9000, maxHp: 9000, mp: 9000, maxMp: 9000 });
  assert(p.warp(40000));
  const mob = () => {
    const m = p.field.mobs.values().next().value!;
    m.hp = 1_000_000;
    return m;
  };
  /** Swing at the first monster with a skill (0 for a plain attack). */
  const swing = (id: number, damage = 1) => {
    clock.now += 1000;
    const m = mob();
    p.body.position = { ...m.position };
    handle(
      p,
      new Writer(In.AttackMelee)
        .u8(17)
        .i32(id)
        .u8(2)
        .u8(1)
        .u8(0)
        .i32(m.oid)
        .zeros(14)
        .u32(damage)
        .point(m.position),
    );
    return m;
  };
  /** Take a touch from the first monster. */
  const hurt = (amount = 5) => {
    clock.now += 1000;
    const m = mob();
    p.body.position = { ...m.position };
    handle(
      p,
      new Writer(In.TakeDamage)
        .u8(255)
        .i32(amount)
        .bool(false)
        .i32(m.oid)
        .i32(m.spawn.MapleId)
        .u8(1)
        .bool(false),
    );
    return m;
  };
  const use = (id: number, level: number) => {
    clock.now += 1000;
    p.c.skills[id] = level;
    cast(p, id, level);
  };
  return { p, clock, mob, swing, hurt, use };
}
const weapon = (p: Player, id: number) => (p.c.items.find((i) => i.slot === -11)!.id = id);

test('Combo Attack gathers orbs, Panic spends them, and Advanced Combo holds ten', async (t) => {
  const { p, swing, use } = await hero(t, 'Crusade', 111);
  p.c.skills[1111003] = 30;
  assert.match(attackRefusal(p, 1111003)!, /combo orb/);
  use(1111002, 30);
  assert.equal(p.buffs.value(Effect.combo), 1);
  for (let i = 0; i < 7; i++) swing(0);
  // Five orbs at most, each adding a share by the skill's level.
  assert.equal(p.buffs.value(Effect.combo), 6);
  assert.equal(damageBonus(p, 0), (120 + Math.floor((5 * 30) / 6)) / 100);
  const before = swing(1111003).hp;
  assert(before < 1_000_000);
  assert.equal(p.buffs.value(Effect.combo), 1);
  // Advanced Combo: two at a time by its chance, up to ten.
  p.c.job = 112;
  p.c.skills[1120003] = 30;
  for (let i = 0; i < 6; i++) swing(0);
  assert.equal(p.buffs.value(Effect.combo), 11);
});

test('a charge needs its weapon; Charged Blow spends it unless Advanced Charge keeps it', async (t) => {
  const { p, swing, use } = await hero(t, 'Knight', 121);
  p.c.skills[1211002] = 30;
  assert.match(attackRefusal(p, 1211002)!, /Charge your weapon/);
  // The starter sword takes a sword charge, not a blunt weapon's.
  use(1211004, 30);
  assert.equal(p.buffs.value(Effect.charge), 0);
  use(1211003, 30);
  assert.equal(p.buffs.source(Effect.charge), 1211003);
  assert.equal(damageBonus(p, 0), 1.2);
  swing(1211002);
  assert.equal(p.buffs.value(Effect.charge), 0);
  p.c.job = 122;
  p.c.skills[1220010] = 10;
  use(1211003, 30);
  assert.equal(damageBonus(p, 1211002), 1.2 * (350 / 250));
  swing(1211002);
  assert.equal(p.buffs.source(Effect.charge), 1211003);
  weapon(p, 1322000);
  use(1211004, 30);
  assert.equal(p.buffs.source(Effect.charge), 1211004);
});

test('blows knock the player back; Power Stance, Guardian and Smokescreen stand against them', async (t) => {
  const { p, hurt, use } = await hero(t, 'Stalwart', 112);
  let knocked = 0;
  const pops: string[] = [];
  p.knock = () => knocked++;
  p.pop = (text) => pops.push(text);
  hurt();
  assert.equal(knocked, 1);
  assert(p.c.hp < 9000);
  use(1121002, 30);
  hurt();
  assert.equal(knocked, 1);
  // Guardian needs a shield.
  p.c.skills[1120005] = 30;
  const hp = p.c.hp;
  hurt();
  assert(p.c.hp < hp);
  p.c.items.push({ ...p.c.items.find((i) => i.slot === -11)!, id: 1092000, slot: -10 });
  const m = hurt();
  assert.equal(pops.at(-1), 'BLOCK');
  assert((m.frozenUntil ?? 0) > p.channel.now());
});

test('Smokescreen shields its caster, then waits out its cooldown', async (t) => {
  const { p, hurt, use, mob } = await hero(t, 'Smoky', 422);
  p.body.position = { ...mob().position };
  use(4221006, 30);
  assert.equal(p.field.mists.size, 1);
  const hp = p.c.hp;
  hurt();
  assert.equal(p.c.hp, hp);
  p.field.mists.clear();
  use(4221006, 30);
  assert.equal(p.field.mists.size, 0);
});

test('Monster Magnet pulls, Taunt provokes, Hamstring slows and Blind blinds', async (t) => {
  const { p, mob, hurt, use } = await hero(t, 'Hunter', 112);
  const m: Mob = mob();
  p.body.position = { x: m.position.x - 300, y: m.position.y };
  p.body.stance = 0;
  use(1121001, 30);
  // The nearest monster ahead now stands just in front.
  assert([...p.field.mobs.values()].some((n) => n.position.x === p.body.position.x + 40));
  p.c.job = 412;
  use(4121003, 30);
  assert([...p.field.mobs.values()].some((n) => n.taunt === 40));
  p.c.job = 312;
  use(3121007, 30);
  onHit(p, m);
  assert.equal(m.slowness, 40);
  p.c.job = 322;
  use(3221006, 30);
  onHit(p, m);
  assert.equal(m.blindness, 30);
  const pops: string[] = [];
  p.pop = (text) => pops.push(text);
  const hp = p.c.hp;
  hurt();
  assert.deepEqual([p.c.hp, pops], [hp, ['MISS']]);
});

test('Berserk, Snipe, Power Guard and the Beholder', async (t) => {
  const { p, clock, hurt, use, mob } = await hero(t, 'Dread', 132);
  p.c.skills[1320006] = 30;
  assert.equal(damageBonus(p, 0), 1);
  p.c.hp = 3000;
  assert.equal(damageBonus(p, 0), 2);
  p.c.hp = 9000;
  const sword = p.c.items.find((i) => i.slot === -11)!;
  assert.equal(attackLimit(p, sword, snipe, undefined, mob(), false), 199999);
  // Power Guard returns part of the blow and takes it off.
  p.c.job = 111;
  use(1101007, 30);
  const tough = mob();
  tough.info = { ...tough.info, MaxHealth: 1_000_000 };
  const m = hurt(30);
  assert(m.hp < 1_000_000);
  // The Beholder heals its Dark Knight every few seconds.
  p.c.job = 132;
  p.c.skills[1320008] = 25;
  use(1321007, 10);
  assert.equal(p.companions.summonId, 1321007);
  p.c.hp = 5000;
  clock.now += 5000;
  p.companions.follow(1 / 30, []);
  assert.equal(p.c.hp, 5500);
});
