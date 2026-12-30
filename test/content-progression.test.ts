import test from 'node:test';
import assert from 'node:assert/strict';
import { Effect } from '../src/game/buffs.ts';
import { cast } from '../src/game/skills.ts';
import { skillCap } from '../src/game/ability.ts';
import {
  canFinish,
  canStart,
  finishQuest,
  held,
  startQuest,
  wantsItem,
  unplayable,
} from '../src/game/questbook.ts';
import { manageQuest } from '../src/game/quests.ts';
import { rollLoot } from '../src/game/loot.ts';
import { restoreQuestNpcs } from '../src/game/questsites.ts';
import { remove } from '../src/game/inventory.ts';
import { data, loot, talk, talkOwn, converse, world } from './world.ts';

test('all four instructors can advance a candidate through the introduction and trials', async (t) => {
  const { add } = await world(t);
  for (const [i, job] of [111, 211, 311, 411].entries()) {
    const p = await add('Adventurer' + i);
    Object.assign(p.c, { job, level: 120 });
    const first = 6900 + 10 * i;
    for (let step = 0; step <= 4; step++) {
      const q = data.quests.get(first + step)!;
      assert(canStart(p, q), q.name);
      assert(startQuest(p, q));
      if (step === 4) {
        assert(!canFinish(p, q));
        for (const id of [8180000, 8180001]) {
          const drops = rollLoot(
            loot,
            id,
            1,
            1,
            () => 0,
            (quest, item) => wantsItem(p, quest, item),
          );
          const relic = drops.find((d) => q.check[1].items!.some(([id]) => d.item === id))!;
          if (i > 0) assert(!drops.some((d) => d.item === 4031343 || d.item === 4031344));
          assert(p.give(relic.item, 1));
        }
      }
      assert(finishQuest(p, q), String(q.id));
    }
    assert(p.warp(240010501));
    talkOwn(p, 2081100 + 100 * i);
    converse(p);
    assert.equal(p.c.job, job + 1);
    for (const [id] of data.quests.get(first + 4)!.check[1].items!) assert.equal(held(p.c, id), 0);
  }
});

test('a zero-level quest reward unlocks a mastery cap, and later quests preserve spent points', async (t) => {
  const { add } = await world(t);
  const p = await add('Clerica');
  Object.assign(p.c, { job: 232, level: 130 });
  assert.equal(skillCap(p.c, data, 2321003), 0);
  for (const [quest, item, count, cap] of [
    [6120, 4031449, 20, 10],
    [6121, 4031482, 25, 15],
  ] as const) {
    const q = data.quests.get(quest)!;
    assert(canStart(p, q) && startQuest(p, q));
    assert(p.give(item, count));
    assert(finishQuest(p, q), String(q.id));
    assert.equal(skillCap(p.c, data, 2321003), cap);
    assert.equal(p.c.skills[2321003], quest === 6120 ? 0 : 6);
    p.c.skills[2321003] = 6;
  }
});

test('all 110 skill and mastery books have a drop or quest source, and quest loot is gated', () => {
  const items = new Set([...loot.values()].flatMap((rules) => rules.map((r) => r.item)));
  for (const quest of data.quests.values())
    for (const act of quest.act)
      for (const reward of act.items ?? []) if (reward.count > 0) items.add(reward.id);
  for (const [id, item] of data.items) if (item.Book) assert(items.has(id), data.names.Items[id]);
  for (const [mob, id, q] of [
    [9300091, 4031452, 6201],
    [9400561, 4031769, 4946],
    [9400562, 4031770, 4946],
    [9400560, 4000400, 4953],
  ] as const) {
    assert(!rollLoot(loot, mob, 1, 1, () => 0).some((r) => r.item === id));
    assert(
      rollLoot(
        loot,
        mob,
        1,
        1,
        () => 0,
        (k) => k === q,
      ).some((r) => r.item === id),
    );
  }
});

test('the missing cache actors are placed once and the egg is required at the nest', async (t) => {
  const { add } = await world(t);
  const p = await add('Newquest');
  restoreQuestNpcs(data.maps, data.npcs);
  for (const npc of [
    2050020, 2091004, 2081008, 9201040, 1022101, 9250052, 9201093, 9201091, 9201080, 9201076, 9201078,
    9201077,
  ])
    assert.equal(
      [...data.maps.values()].flatMap((m) => m.Npcs.filter((n) => n.MapleId === npc)).length,
      1,
      String(npc),
    );
  assert.deepEqual(
    [...data.quests.keys()].filter((q) => unplayable(p, q)),
    [2123, 2124, 2125, 2126, 2127],
  );
  const q = data.quests.get(3706)!;
  p.c.quests[q.id] = 0;
  assert(!canFinish(p, q));
  assert(p.give(4001094, 1));
  assert(p.warp(240040611));
  talk(p, 2081008);
  converse(p, /Dragon Squad/);
  assert(p.c.completed[3706]);
  assert.equal(held(p.c, 4001094), 0);
  assert.equal(held(p.c, 2041200), 1);
});

test('a delivery cannot be restarted for a second item, and its replacement is one-time', async (t) => {
  const { add } = await world(t);
  const p = await add('Carrier');
  assert(startQuest(p, data.quests.get(6900)!));
  manageQuest(p, 'abandon', '6900');
  assert.notEqual(p.c.quests[6900], undefined);
  for (let i = 0; i < 2; i++) {
    const item = p.c.items.find((s) => s.id === 4031342)!;
    remove(p.c, item, 1);
    manageQuest(p, 'recover', '6900');
    assert.equal(held(p.c, 4031342), 1 - i);
  }
  p.c.quests[2005] = 0;
  p.c.questKills = { 2005: { 100100: 3 } };
  manageQuest(p, 'abandon', '2005');
  assert.equal(p.c.quests[2005], undefined);
  assert.equal(p.c.questKills[2005], undefined);
});

test('the statue fills a Paladin’s cup and unlocks both forms of the charge', async (t) => {
  const { add } = await world(t);
  const p = await add('Templar');
  Object.assign(p.c, { job: 122, level: 120 });
  assert(startQuest(p, data.quests.get(6280)!));
  assert(p.give(4031454, 1));
  p.warp(200081400);
  talk(p, 2030005);
  converse(p, /Holy Knight/);
  assert(p.c.completed[6280]);
  assert.equal(held(p.c, 4031454) + held(p.c, 4031455), 0);
  assert.equal(skillCap(p.c, data, 1221003), 10);
  assert.equal(skillCap(p.c, data, 1221004), 10);
});

test('Three Snails consumes a shell only for a valid cast, sends the hit and kills through normal combat', async (t) => {
  let now = 1_000_000;
  const { add, signals } = await world(t, ':memory:', () => now);
  const p = await add('Snailer');
  p.c.skills[1000] = 1;
  p.c.level = 30;
  p.c.mp = 50;
  assert(p.give(4000019, 1));
  cast(p, 1000, 1);
  assert.equal(held(p.c, 4000019), 1);
  now += 500;
  p.warp(40000);
  const m = p.field.mobs.values().next().value!;
  m.hp = 10;
  p.body.position = { ...m.position };
  const kills = p.c.kills;
  cast(p, 1000, 1);
  assert(!p.field.mobs.has(m.oid));
  assert.equal(held(p.c, 4000019), 0);
  assert.equal(p.c.mp, 40);
  assert.equal(p.c.kills, kills + 1);
  assert(signals.some((s) => s.type === 'strike' && s.skill === 1000 && s.targets[0]?.damage === 10));
});

test('Recovery pulses, expires without drift and respects cancellation. Nimble Feet and Echo expire independently', async (t) => {
  let now = 1_000_000;
  const { add } = await world(t, ':memory:', () => now);
  const p = await add('Beginner');
  const far = await add('Longshot');
  const near = await add('Nearby');
  p.c.skills = { 1001: 1, 1002: 1, 1005: 1 };
  Object.assign(p.c, { hp: 1, maxHp: 100, mp: 200, maxMp: 200 });
  cast(p, 1001, 1);
  now += 2999;
  p.buffs.tick(now);
  assert.equal(p.c.hp, 1);
  now++;
  p.buffs.tick(now);
  assert.equal(p.c.hp, 5);
  cast(p, 1002, 1);
  assert.equal(p.buffs.value(Effect.speed), 10);
  now += 4100;
  p.buffs.tick(now);
  assert.equal(p.buffs.value(Effect.speed), 0);
  assert.equal(p.c.hp, 9);
  now += 23000;
  p.buffs.tick(now);
  assert.equal(p.c.hp, 41);
  assert(!p.buffs.active(1001));
  cast(p, 1001, 1);
  assert(!p.buffs.active(1001), 'cooldown prevents a second cast');
  far.body.position.x = p.body.position.x + 410;
  near.body.position.x = p.body.position.x + 390;
  cast(p, 1005, 1);
  assert.equal(p.buffs.value(Effect.echo), 4);
  assert.equal(near.buffs.value(Effect.echo), 4);
  assert(!far.buffs.value(Effect.echo));
  now += 600_000;
  cast(p, 1001, 1);
  assert(p.buffs.active(1001));
  p.buffs.cancel(1001);
  now += 3500;
  p.buffs.tick(now);
  assert.equal(p.c.hp, 41);
  assert(p.buffs.active(1005));
});

test('completed elemental tools can be exchanged at their intended locations', async (t) => {
  const { add } = await world(t);
  const p = await add('Elemental');
  p.c.job = 222;
  p.c.level = 120;
  p.c.completed[6263] = Date.now();
  assert(p.give(4031450, 1));
  p.warp(211040200);
  talkOwn(p, 2030000);
  converse(p, /Travel to the ice stone/);
  assert.equal(p.field.id, 921100100);
  talkOwn(p, 2030014);
  converse(p);
  assert.equal(held(p.c, 4031450), 0);
  assert.equal(held(p.c, 2280011), 1);
  p.c.job = 212;
  p.c.completed[6273] = Date.now();
  assert(p.give(4001109, 1));
  p.warp(211042300);
  talkOwn(p, 2030008);
  converse(p, /Fill the bottle with lava/);
  assert.equal(held(p.c, 4001109), 0);
  assert.equal(held(p.c, 2280000), 1);
});
