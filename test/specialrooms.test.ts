import test from 'node:test';
import assert from 'node:assert/strict';
import { world, talk, talkOwn, converse, party } from './world.ts';
import { point } from '../src/game/data.ts';
import { takeDrop } from '../src/game/economy.ts';
import { held } from '../src/game/questbook.ts';
import { Trials } from '../src/game/trialgrounds.ts';
import { Zakum } from '../src/scripts/zakum.ts';

test('Delv refers the player to Olson, who opens a personal dollhouse hunt. Only Mark accepts the pendulum', async (t) => {
  const { add } = await world(t);
  const p = await add('Tinker');
  p.c.level = 33;
  p.c.completed[3229] = 1;
  p.warp(221024400);
  function enter() {
    talkOwn(p, 2040002);
    converse(p);
  }
  enter();
  assert.equal(p.c.map, 221024400);
  talk(p, 2040001);
  converse(p, /Dollhouse/);
  assert.notEqual(p.c.quests[3230], undefined);
  assert.equal(p.c.completed[3230], undefined);
  enter();
  assert.equal(p.c.map, 922000010);
  const strike = (real: boolean) => {
    const house = [...p.field.reactors.list.values()].find(
      (r) => r.spawn.kind.actions.some((a) => a.kind === 'item') === real,
    )!;
    p.body.position = { x: house.spawn.x, y: house.spawn.y };
    assert(p.field.reactors.strike(p, false, 130));
  };
  strike(false);
  assert.equal(p.c.map, 221024400);
  assert.equal(p.instance, undefined);
  enter();
  talkOwn(p, 2040028);
  converse(p);
  assert.equal(p.c.map, 221024400);
  enter();
  strike(true);
  const drop = [...p.field.drops.values()].find((d) => d.item === 4031094)!;
  assert(takeDrop(p, drop));
  talk(p, 2040028);
  converse(p, /Dollhouse/);
  assert(p.c.completed[3230]);
  assert.equal(held(p.c, 4031094), 0);
  assert.equal(p.c.map, 221024400);
  talk(p, 2040002);
  converse(p, /Broken Clocktower/);
  assert.notEqual(p.c.quests[3231], undefined);
  assert.equal(held(p.c, 4031094), 1);
});

test('The maze stump follows the same keeper and key restrictions as the trial portal', async (t) => {
  const { add } = await world(t);
  const players = await Promise.all(['Lead', 'Bees', 'Fire', 'Moon', 'Leaf', 'Lake'].map(add));
  for (const p of players) {
    p.c.level = 120;
    p.warp(Trials.recruit);
  }
  const leader = players[0]!,
    keeper = players[5]!;
  party(leader, ...players.slice(1));
  talk(leader, Trials.schedule);
  converse(leader);
  function stump(p: typeof leader) {
    talk(p, 2083003);
    converse(p);
  }
  assert(keeper.give(Trials.crystalKeys[0], 1));
  stump(keeper);
  assert.equal(keeper.c.map, Trials.maze);
  for (const p of players.slice(0, 5)) {
    stump(p);
    assert.equal(p.c.map, Trials.firstRoom);
  }
  stump(keeper);
  assert.equal(keeper.c.map, Trials.maze);
  talk(keeper, 2083002);
  converse(keeper);
  assert.equal(keeper.c.map, Trials.recruit);
});

test('The approach to Zakum permits a return to the door and checks the mission flag before altar entry', async (t) => {
  const { add } = await world(t);
  const p = await add('Miner');
  p.c.level = 60;
  p.warp(Zakum.door);
  const gate = p.field.info.Portals.find((portal) => portal.Script === 'Zakum05')!;
  function approach() {
    p.body.position = point(gate.Position);
    p.act(() => p.enterPortal(gate.Label));
    assert.equal(p.c.map, 211042400);
  }
  approach();
  talk(p, 2030013);
  converse(p, /Enter/);
  assert.equal(p.c.map, 211042400);
  talk(p, 2030013);
  converse(p, /Return/);
  assert.equal(p.c.map, Zakum.door);
  p.c.flags.zakumAltar = 1;
  approach();
  talk(p, 2030013);
  converse(p, /Enter/);
  assert.equal(p.c.map, Zakum.altar);
});
