import test from 'node:test';
import assert from 'node:assert/strict';
import { journal, quests } from '../src/game/quests.ts';
import { world } from './world.ts';

test('the quest log lists goals, readiness, open quests and NPC marks', async (t) => {
  const { add } = await world(t);
  const p = await add('Journal');
  const shell = quests.find((q) => q.id === 1001)!;
  let log = journal(p);
  assert.equal(log.active.length, 0);
  assert(log.open.some((q) => q.id === 1001 && q.npc && q.reward.exp === shell.exp));
  assert(log.open.every((q, i, all) => i === 0 || all[i - 1]!.level >= q.level));

  p.c.quests[1001] = 1;
  log = journal(p);
  const active = log.active.find((q) => q.id === 1001)!;
  assert.equal(active.ready, false);
  assert.deepEqual(
    active.goals.map((g) => [g.have, g.need]),
    [
      [1, 3],
      [0, 1],
    ],
  );
  assert(!log.open.some((q) => q.id === 1001));

  p.c.quests[1001] = 3;
  p.c.items.push({ id: 4000000, slot: 1, quantity: 1 } as (typeof p.c.items)[number]);
  assert.equal(journal(p).active.find((q) => q.id === 1001)!.ready, true);

  // Marks cover only NPCs standing in the player's field.
  const here = new Set([...p.field.npcs.values()].map((n) => n.MapleId));
  assert(Object.keys(journal(p).marks).every((id) => here.has(Number(id))));
});
