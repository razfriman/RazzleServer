import test from 'node:test';
import assert from 'node:assert/strict';
import { In } from '../src/protocol/opcodes.ts';
import { Writer } from '../src/protocol/packet.ts';
import { held } from '../src/scripts/exchange.ts';
import { EYES, Items, TEETH, Zakum } from '../src/scripts/zakum.ts';
import { handle, party, talk, world, yes } from './world.ts';
import type { Player } from '../src/game/player.ts';

const pick = (p: Player, i: number) => handle(p, new Writer(In.NpcChat).u8(4).u8(1).i32(i));
const next = (p: Player) => handle(p, new Writer(In.NpcChat).u8(0).u8(1));

test('the three Zakum missions lead from the Door to Zakum to the altar', async (t) => {
  const { add } = await world(t);
  const leader = await add('Leader');
  const friend = await add('Friend');
  for (const p of [leader, friend]) {
    p.c.level = 60;
    p.warp(Zakum.door);
  }
  party(leader, friend);
  // Leftover mission items do not carry into a new search.
  leader.give(Items.paper, 3);

  talk(friend, 2030008);
  pick(friend, 0);
  assert.equal(friend.c.map, Zakum.door, 'only the leader can start the mine');

  talk(leader, 2030008);
  pick(leader, 0);
  yes(leader);
  assert.equal(leader.c.map, Zakum.mine);
  assert.equal(friend.c.map, Zakum.mine, 'the party enters together');
  assert.equal(held(leader, Items.paper), 0);

  // The search: Fire Ore and thirty documents, as the reactors drop them.
  leader.give(Items.ore, 1);
  leader.give(Items.paper, 30);
  talk(leader, 2032002);
  pick(leader, 0);
  next(leader);
  for (const p of [leader, friend]) {
    assert.equal(p.c.map, Zakum.door);
    assert.equal(held(p, Items.piece), 1);
    assert.equal(held(p, Items.scroll), 5, 'the documents earn return scrolls');
    assert.equal(held(p, Items.ore) + held(p, Items.paper), 0);
  }
  assert(leader.c.exp > 0 || leader.c.level > 60);

  talk(leader, 2030008);
  pick(leader, 1);
  yes(leader);
  assert.equal(leader.c.map, Zakum.lava);
  leader.warp(Zakum.lava + 1);
  talk(leader, 2032003);
  next(leader);
  assert.equal(held(leader, Items.breath), 1);
  yes(leader);
  assert.equal(leader.c.map, Zakum.door);

  talk(leader, 2030008);
  pick(leader, 2);
  assert.equal(held(leader, Items.eye), 0, 'the gold teeth are still missing');
  leader.give(Items.tooth, TEETH);
  talk(leader, 2030008);
  pick(leader, 2);
  yes(leader);
  assert.equal(held(leader, Items.eye), EYES);
  assert.equal(held(leader, Items.piece) + held(leader, Items.breath) + held(leader, Items.tooth), 0);

  talk(leader, 2030008);
  pick(leader, 3);
  yes(leader);
  assert.equal(leader.c.map, Zakum.altar);
  talk(leader, 2030010);
  pick(leader, 1);
  assert.equal(leader.c.map, Zakum.door);
});

test('Adobis turns away the weak and Ali clears out the Room of Tragedy', async (t) => {
  const { add } = await world(t);
  const p = await add('Novice');
  p.c.level = 40;
  p.warp(Zakum.door);
  talk(p, 2030008);
  next(p);
  assert.equal(p.c.map, Zakum.door);
  p.c.level = 55;
  p.warp(Zakum.tragedy);
  p.give(Items.key, 2);
  talk(p, 2030011);
  next(p);
  assert.equal(p.c.map, Zakum.door);
  assert.equal(held(p, Items.key), 0);
});
