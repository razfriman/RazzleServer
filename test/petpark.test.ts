import assert from 'node:assert/strict';
import test from 'node:test';
import type { Player } from '../src/game/player.ts';
import { held } from '../src/game/questbook.ts';
import { world, talkOwn, converse, talk, answer } from './world.ts';

function trainer(p: Player, id: number) {
  talkOwn(p, id);
  return converse(p).join(' ');
}

test('the hidden note requires the active instructor test, a lead pet and the real summit marker', async (t) => {
  const { add } = await world(t);
  const p = await add('Climber');
  p.warp(100000202);
  assert(p.give(5000001, 1));
  const pet = p.c.items.find((i) => i.pet)!;
  assert.match(trainer(p, 9102100), /Call your pet/);
  p.companions.toggle(pet);
  trainer(p, 9102100);
  assert.equal(held(p.c, 4031921), 0);
  talk(p, 1012006);
  converse(p, /Instructor Test/);
  assert.notEqual(p.c.quests[4646], undefined);
  assert.match(trainer(p, 9102101), /Nothing/);
  const [oid, npc] = [...p.field.npcs].find(([, n]) => n.MapleId === 9102100)!;
  p.body.position = { x: npc.Position!.X!, y: npc.Position!.Y! + 450 };
  p.act(() => p.selectNpc(oid));
  assert.match(converse(p).join(' '), /closer/);
  assert.equal(held(p.c, 4031921), 0);
  trainer(p, 9102100);
  trainer(p, 9102100);
  assert.equal(held(p.c, 4031921), 1);
  talk(p, 1012006);
  converse(p, /Instructor Test/);
  assert.notEqual(p.c.completed[4646], undefined);
  assert.equal(held(p.c, 4031921), 0);
});

for (const [map, start, finish, letter, gain] of [
  [100000202, 1012006, 1012007, 4031035, 5],
  [220000006, 2040032, 2040033, 4031128, 4],
] as const) {
  test(
    'pet course ' + map + ' protects real deliveries, awards the lead once and allows another run',
    async (t) => {
      let now = 200000;
      const { add } = await world(t, ':memory:', () => now);
      const p = await add('Walker');
      p.warp(map);
      assert(p.give(5000001, 1));
      assert(p.give(5000000, 1));
      p.c.skills[8] = 1;
      const [dog, cat] = p.c.items.filter((i) => i.pet);
      p.companions.toggle(dog!);
      p.companions.toggle(cat!);
      trainer(p, finish);
      assert.equal(dog!.pet!.closeness, 0);
      talkOwn(p, start);
      answer(p, 0);
      assert.equal(held(p.c, letter), 0);
      // A letter alone cannot bypass the start, even if received from a friend.
      assert(p.give(letter, 1));
      trainer(p, finish);
      assert.equal(dog!.pet!.closeness, 0);
      trainer(p, start);
      trainer(p, start);
      assert.equal(held(p.c, letter), 1);
      assert.match(trainer(p, finish), /catch up/);
      now += 20000;
      p.companions.lead(cat!.uid);
      p.companions.lead(dog!.uid);
      trainer(p, finish);
      assert.equal(dog!.pet!.closeness, 0);
      trainer(p, start);
      p.warp(40000);
      p.warp(map);
      now += 20000;
      trainer(p, finish);
      assert.equal(dog!.pet!.closeness, 0);
      trainer(p, start);
      now += 20000;
      assert.match(trainer(p, finish), /Delivery complete/);
      trainer(p, finish);
      assert.equal(dog!.pet!.closeness, gain);
      assert.equal(cat!.pet!.closeness, 0);
      assert.equal(held(p.c, letter), 0);
      assert.equal(dog!.pet!.level, 3);
      trainer(p, start);
      now += 20000;
      trainer(p, finish);
      assert.equal(dog!.pet!.closeness, 2 * gain);
      dog!.pet!.closeness = 29999;
      trainer(p, start);
      now += 20000;
      trainer(p, finish);
      assert.equal(dog!.pet!.closeness, 30000);
      assert.equal(dog!.pet!.level, 30);
      assert.match(trainer(p, start), /maximum/);
      assert.equal(held(p.c, letter), 0);
    },
  );
}
