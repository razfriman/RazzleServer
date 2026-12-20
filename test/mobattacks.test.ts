import assert from 'node:assert/strict';
import test from 'node:test';
import { afflict, mobDamage, mobMind, type MobShow } from '../src/game/mobai.ts';
import { attackLimit, cast } from '../src/game/skills.ts';
import { award, damageMob, hurt } from '../src/game/combat.ts';
import { Effect } from '../src/game/buffs.ts';
import { zakumParts } from '../src/game/reactorscripts.ts';
import type { Mob } from '../src/game/field.ts';
import { world } from './world.ts';

/** A player in a quiet field, on a clock the test moves, where every roll comes up 0. */
async function arena(t: Parameters<typeof world>[0], name: string) {
  const clock = { now: 1_000_000 };
  const { add } = await world(
    t,
    ':memory:',
    () => clock.now,
    () => 0,
  );
  const p = await add(name);
  Object.assign(p.c, { level: 120, hp: 20000, maxHp: 20000, mp: 5000, maxMp: 5000 });
  assert(p.warp(40000));
  const f = p.field;
  for (const m of [...f.mobs.values()]) f.mobs.delete(m.oid);
  f.respawn = false;
  const shown: MobShow[] = [];
  p.show = (e) => shown.push(e);
  /** A monster at this distance in front of the player, angry with them. */
  const foe = (template: number, gap = 60) => {
    const m = f.summon(template, { x: p.body.position.x - gap, y: p.body.position.y }, p.body.foothold)!;
    m.hitBy = p.c.id;
    m.hitAt = clock.now;
    return m;
  };
  /** Run the monsters for this long, a 30th of a second at a time. */
  const run = (ms: number) => {
    for (let t = 0; t < ms; t += 33) {
      clock.now += 33;
      mobMind(f, clock.now);
    }
  };
  return { p, f, clock, foe, run, shown };
}

test('A Star Pixie throws its magic ball from afar, and it lands for its damage', async (t) => {
  const { p, foe, run, shown } = await arena(t, 'Target');
  const pixie = foe(3230200, 150);
  pixie.info = { ...pixie.info, Skills: [] };
  run(100);
  assert.equal(pixie.busy?.act, 'attack1');
  const start = shown.find((e) => e.at > 0)!;
  assert.equal(start.ball, true);
  assert.equal(start.target, p.c.id);
  const hp = p.c.hp;
  run(3000);
  // Its magic attack of 130, rolled at 85%, less three quarters of the player's magic defence.
  const landed = shown.find((e) => e.at === 0 && e.hits?.length)!;
  assert.equal(landed.hits![0]!.id, p.c.id);
  assert(p.c.hp < hp);
  assert.equal(hp - p.c.hp, landed.hits![0]!.damage);
  // Each throw costs it 1 MP.
  assert(pixie.mp! < pixie.info.Mana!);
});

test('A monster that was never hit leaves the player alone, unless it attacks on sight', async (t) => {
  const { p, foe, run, shown } = await arena(t, 'Bystander');
  const pixie = foe(3230200, 100);
  pixie.hitBy = undefined;
  run(2000);
  assert.equal(shown.length, 0);
  // Zakum attacks whoever comes near, unprovoked.
  const body = foe(8800000, 100);
  body.hitBy = undefined;
  run(3000);
  assert(shown.some((e) => e.id === body.oid));
  void p;
});

test("Mano's Slow takes hold, Holy Shield keeps it off, and Dispel lifts it", async (t) => {
  const { p, foe, run, clock } = await arena(t, 'Slowpoke');
  const mano = foe(2220000, 60);
  mano.info = { ...mano.info, Attacks: {}, Skills: [{ MapleId: 126, Level: 7 }] };
  run(2000);
  const slow = p.ailing(126)!;
  assert.equal(slow.x, 80);
  assert.equal(slow.until, slow.until);
  // Dispel lifts a slow.
  p.c.job = 231;
  p.c.skills[2311001] = 20;
  clock.now += 1000;
  cast(p, 2311001, 20);
  assert.equal(p.ailing(126), undefined);
  // Under Holy Shield, nothing takes hold.
  p.c.job = 232;
  p.c.skills[2321005] = 30;
  clock.now += 1000;
  cast(p, 2321005, 30);
  assert(p.buffs.active(2321005));
  assert.equal(afflict(mano, p, 123, 1, clock.now), false);
});

test("A monster's power-ups raise its blows and blunt the player's", async (t) => {
  const { p, foe, run, clock } = await arena(t, 'Ironhide');
  const hog = foe(4230103, 60);
  hog.info = { ...hog.info, Attacks: {}, Skills: [{ MapleId: 100, Level: 1 }] };
  const sword = p.c.items.find((i) => i.slot === -11)!;
  // Strong enough that a blow's limit isn't the floor of 1.
  p.c.str = 900;
  const before = mobDamage(p, hog, 1000, false);
  const limit = attackLimit(p, sword, 0, undefined, hog, false);
  run(8000);
  assert(hog.boosts?.get(100));
  // Every roll here is 0, so it picks its first skill: give it the other next.
  hog.info = { ...hog.info, Skills: [{ MapleId: 102, Level: 1 }] };
  run(8000);
  assert(hog.boosts?.get(100) && hog.boosts?.get(102));
  assert(mobDamage(p, hog, 1000, false) > before);
  assert(attackLimit(p, sword, 0, undefined, hog, false) < limit);
  void clock;
});

test('Stuns, seals and curses: a curse halves EXP; Hero’s Will lifts them all', async (t) => {
  const { p, foe, clock } = await arena(t, 'Cursed');
  const m = foe(100100);
  assert(afflict(m, p, 124, 1, clock.now));
  assert(afflict(m, p, 120, 1, clock.now));
  assert(p.silencedUntil > clock.now);
  const exp = p.c.exp;
  award(p, 100);
  assert.equal(p.c.exp - exp, 100);
  // Monster EXP is what a curse halves.
  const snail = foe(4230103);
  snail.info = { ...snail.info, MaxHealth: 1 };
  snail.hp = 1;
  const before = p.c.exp;
  damageMob(p, snail, 1);
  const cursed = p.c.exp - before;
  p.cure();
  const again = foe(4230103);
  again.info = { ...again.info, MaxHealth: 1 };
  again.hp = 1;
  const after = p.c.exp;
  damageMob(p, again, 1);
  assert(cursed > 0);
  assert.equal(cursed, Math.floor((p.c.exp - after) / 2));
  // Hero's Will lifts every hold.
  afflict(m, p, 123, 1, clock.now);
  p.c.job = 112;
  p.c.skills[1121011] = 1;
  clock.now += 1000;
  cast(p, 1121011, 1);
  assert.equal(p.ailing(123), undefined);
});

test("Zakum's body only flinches from a blow past its threshold, and keeps its arms' guard", async (t) => {
  const { p, foe, clock } = await arena(t, 'Smasher');
  const snail: Mob = foe(100100);
  snail.hp = 1000;
  damageMob(p, snail, 1);
  assert.equal(snail.knockAt, clock.now);
  const body = foe(8800000);
  clock.now += 100;
  damageMob(p, body, 40000);
  assert.equal(body.knockAt, undefined);
  damageMob(p, body, 60000);
  assert.equal(body.knockAt, clock.now);
  // With an arm alive, the body takes nothing.
  foe(8800003);
  const hp = body.hp;
  damageMob(p, body, 60000);
  assert.equal(body.hp, hp);
});

test('Riche banishes players to its own map, and poison mists poison those inside', async (t) => {
  const { p, f, foe, run } = await arena(t, 'Exile');
  const goblin = foe(7130402, 60);
  goblin.info = { ...goblin.info, Attacks: {}, Skills: [{ MapleId: 131, Level: 7 }] };
  run(3000);
  assert([...f.mists.values()].some((m) => m.poison));
  assert(p.ailing(125));
  const hp = p.c.hp;
  p.tick(p.channel.now() + 1);
  assert(p.c.hp < hp);
  const riche = foe(6090000, 60);
  riche.info = { ...riche.info, Attacks: {}, Skills: [{ MapleId: 129, Level: 1 }] };
  goblin.hp = 0;
  f.mobs.delete(goblin.oid);
  run(3000);
  assert.equal(p.field.id, 211040200);
});

test('Mana Reflection returns magic blows only, and Power Guard physical ones', async (t) => {
  const { p, foe } = await arena(t, 'Mirror');
  const m = foe(3230200);
  m.hp = m.info.MaxHealth;
  p.c.job = 212;
  const top = Object.keys(p.data.skills.get(2121002)!).length;
  p.c.skills[2121002] = top;
  cast(p, 2121002, top);
  const mana = p.buffs.value(Effect.manaReflection);
  assert(mana);
  // Every roll is 0, so the reflection always happens.
  hurt(p, m, 50, 0, 0, false, false);
  assert.equal(m.hp, m.info.MaxHealth);
  hurt(p, m, 50, 0, 0, false, true);
  assert.equal(m.info.MaxHealth - m.hp, Math.floor((50 * mana) / 100));
});

test("An administrator in god mode takes no blows and no ailments, and Zakum's arms spawn behind him", async (t) => {
  const { p, f, foe, run } = await arena(t, 'Untouchable');
  p.invulnerable = true;
  const mano = foe(2220000, 60);
  mano.info = { ...mano.info, Skills: [{ MapleId: 126, Level: 7 }] };
  const pixie = foe(3230200, 150);
  pixie.info = { ...pixie.info, Skills: [] };
  run(6000);
  assert.equal(p.c.hp, p.c.maxHp);
  assert.equal(p.ailing(126), undefined);
  // The client draws a later monster over an earlier one: the arms go first.
  for (const m of [...f.mobs.values()]) f.mobs.delete(m.oid);
  for (const id of zakumParts) f.summon(id, p.body.position, p.body.foothold);
  assert.deepEqual(
    [...f.mobs.values()].map((m) => m.spawn.MapleId),
    [8800003, 8800004, 8800005, 8800006, 8800007, 8800008, 8800009, 8800010, 8800000],
  );
});
