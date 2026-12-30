import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Field } from '../src/game/field.ts';
import { questObjects } from '../src/game/questobjects.ts';
import { held } from '../src/scripts/exchange.ts';
import { world, converse, talkOwn } from './world.ts';

test('Trip rewards require ordered stamps, and cannot be collected twice', async (t) => {
  const { add } = await world(t);
  const p = await add('Postcard');
  const visit = (map: number, npc: number) => {
    p.warp(map);
    talkOwn(p, npc);
    return converse(p);
  };
  const initial = held(p, 2030000);
  visit(110000000, 1081102);
  assert.equal(held(p, 2030000), initial);
  visit(104000000, 1002003);
  visit(106000300, 1040001);
  visit(110000000, 1081101);
  visit(110000000, 1081102);
  visit(110000000, 1081102);
  assert.equal(held(p, 2030000), initial + 3);
});

test('Shell exchange charges only once per UTC day', async (t) => {
  let now = Date.now();
  const { add } = await world(t, ':memory:', () => now);
  const p = await add('Seashell');
  p.warp(100000000);
  p.give(4000000, 30);
  const shells = held(p, 4000000);
  for (const i of [1, 1, 2]) {
    if (i === 2) now += 86400000;
    talkOwn(p, 9300010);
    converse(p);
    assert.equal(held(p, 4000000), shells - i * 15);
  }
});

test('Empty rooms get objective boxes without replacing archive layouts or duplicating prizes', async (t) => {
  const { add, channel } = await world(t);
  const p = await add('Florist');
  for (const [map, count] of [
    [910010000, 12],
    [670010600, 7],
    [670010750, 12],
    [670010800, 12],
    [922010200, 1],
    [922010501, 1],
    [922010700, 3],
    [922010900, 1],
    [809050000, 1],
  ] as const) {
    const field = new Field(channel, channel.data.maps.get(map)!, map);
    questObjects(field);
    questObjects(field);
    assert.equal(field.reactors.list.size, count, String(map));
    if (map === 922010200) {
      const box = [...field.reactors.list.values()][0]!;
      p.body.position = { x: box.spawn.x, y: box.spawn.y };
      assert(field.reactors.strike(p, false, 90));
      assert(!field.reactors.strike(p, false, 90));
      assert.equal([...field.drops.values()].filter((d) => d.item === 4001022).length, 15);
    }
  }
});
