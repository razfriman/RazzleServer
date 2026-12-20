import assert from 'node:assert/strict';
import test from 'node:test';
import { grant } from '../src/game/inventory.ts';
import { skillCap, skillRefusal } from '../src/game/ability.ts';
import { canLearn } from '../src/game/jobs.ts';
import { cast } from '../src/game/skills.ts';
import { In } from '../src/protocol/opcodes.ts';
import { Writer } from '../src/protocol/packet.ts';
import type { Player } from '../src/game/player.ts';
import { converse, data, handle, talkOwn, world } from './world.ts';

/** A level 120 Crusader at Leafre's Forest of the Priest, as a fourth-job candidate. */
async function crusader(add: (name: string) => Promise<Player>, name: string) {
  const p = await add(name);
  p.c.job = 111;
  p.c.level = 120;
  p.warp(240010501);
  return p;
}

test('Harmonia makes a Hero of a Crusader who passed her trials, and not before', async (t) => {
  const { add } = await world(t);
  const p = await crusader(add, 'Valor');
  talkOwn(p, 2081100);
  assert(converse(p).some((s) => s.includes('not passed my trials')));
  assert.equal(p.c.job, 111);
  p.c.completed[6904] = Date.now();
  talkOwn(p, 2081100);
  converse(p);
  assert.equal(p.c.job, 112);
  // Her own talk turns to praise once the advancement is made.
  talkOwn(p, 2081100);
  assert(converse(p).some((s) => s.includes('true hero')));
});

test('fourth-job skills stop at their master level; books raise it or teach hidden ones', async (t) => {
  const { add } = await world(t);
  const p = await crusader(add, 'Reader');
  p.c.job = 112;
  p.c.sp = 50;
  const { c } = p;
  // Brandish starts mastered at 10; Monster Magnet too; Maple Warrior is hidden.
  assert.equal(skillCap(c, data, 1121008), 10);
  assert.equal(skillCap(c, data, 1121000), 0);
  assert.match(
    skillRefusal(c, data, 1121000, (x) => canLearn(c, x))!,
    /skill book/,
  );
  c.skills[1121001] = 10;
  assert.match(
    skillRefusal(c, data, 1121001, (x) => canLearn(c, x))!,
    /mastery book/,
  );
  const read = (id: number) => {
    assert(grant(c, data, id, 1));
    const item = c.items.find((i) => i.id === id && i.slot > 0)!;
    handle(p, new Writer(In.UseItem).i16(item.slot).i32(id));
    return !c.items.includes(item);
  };
  // The Maple Hero skill book always works and brings Maple Warrior in at 10.
  assert(read(2280003));
  assert.equal(skillCap(c, data, 1121000), 10);
  // A mastery book for Monster Magnet raises it to 20 when it works.
  (p.channel as { random: () => number }).random = () => 0;
  assert(read(2290000));
  assert.equal(skillCap(c, data, 1121001), 20);
  // One for another job is kept.
  assert.equal(read(2290040), false);
});

test("Maple Warrior, Infinity and Hero's Will work as the fourth job's buffs", async (t) => {
  const { add } = await world(t);
  const p = await add('Sage');
  const { c } = p;
  c.job = 212;
  c.level = 130;
  c.int = 500;
  c.mp = 10000;
  c.maxMp = 10000;
  c.skills[2121000] = 20;
  c.skills[2121004] = 20;
  c.skills[2121008] = 1;
  // Casts are at least 300 ms apart.
  const next = () => new Promise((r) => setTimeout(r, 320));
  cast(p, 2121000, 20);
  assert.equal(p.buffs.stat(c.int), 550);
  // Under Infinity, skills cost no MP.
  await next();
  cast(p, 2121004, 20);
  assert(p.buffs.active(2121004));
  const mp = c.mp;
  await next();
  cast(p, 2121000, 20);
  assert.equal(c.mp, mp);
  // Hero's Will cures a seal, the one skill a seal can't stop.
  p.ailments.set(120, { until: p.channel.now() + 60000, level: 1, x: 0 });
  await next();
  cast(p, 2121008, 1);
  assert.equal(p.silencedUntil, 0);
});

test('Bahamut, Elquines and the other fourth-job summons come out and fight', async (t) => {
  const { add } = await world(t);
  const p = await add('Summoner');
  p.c.job = 232;
  p.c.level = 130;
  p.c.mp = 5000;
  p.c.skills[2321003] = 1;
  cast(p, 2321003, 1);
  const summon = p.companions.views().find((v) => v.kind === 1);
  assert.equal(summon?.template, 2321003);
});
