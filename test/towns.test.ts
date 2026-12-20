import test from 'node:test';
import assert from 'node:assert/strict';
import { In } from '../src/protocol/opcodes.ts';
import { Writer } from '../src/protocol/packet.ts';
import { held } from '../src/scripts/exchange.ts';
import { makeoverOptions } from '../src/scripts/towns.ts';
import { data, handle, talk, world, yes } from './world.ts';
import type { Player } from '../src/game/player.ts';

const pick = (p: Player, i: number) => handle(p, new Writer(In.NpcChat).u8(4).u8(1).i32(i));
function visit(p: Player, npc: number, map?: number) {
  map ??= [...data.maps].find(([, m]) => m.Npcs.some((n) => n.MapleId === npc))![0];
  if (p.c.map !== map) p.warp(map);
  talk(p, npc);
}

test('the World Tour to Zipangu costs 1,500 mesos and brings you back where you left', async (t) => {
  const { add } = await world(t);
  const p = await add('Tourist');
  p.c.meso = 2000;
  visit(p, 9000020, 101000000);
  yes(p);
  assert.equal(p.c.map, 800000000);
  assert.equal(p.c.meso, 500);
  visit(p, 9000020, 800000000);
  pick(p, 0);
  yes(p);
  assert.equal(p.c.map, 101000000, 'back to Ellinia');
});

test('the Eos Tower rocks each take one Eos Rock Scroll', async (t) => {
  const { add } = await world(t);
  const p = await add('Climber');
  visit(p, 2040024);
  yes(p);
  assert.equal(p.c.map, 221024400, 'no scroll, no ride');
  assert(p.give(4001020, 2));
  visit(p, 2040024);
  yes(p);
  assert.equal(p.c.map, 221022900);
  assert.equal(held(p, 4001020), 1);
  visit(p, 2040025);
  pick(p, 1);
  yes(p);
  assert.equal(p.c.map, 221021700);
  assert.equal(held(p, 4001020), 0);
});

test('the subway to New Leaf City and the Showa bath house', async (t) => {
  const { add } = await world(t);
  const p = await add('Commuter');
  p.c.meso = 6000;
  visit(p, 9201057, 103000100);
  yes(p);
  assert.equal(p.c.map, 600010001);
  assert.equal(p.c.meso, 1000);
  visit(p, 9201068);
  yes(p);
  assert.equal(p.c.map, 600010001, 'the fare back is 5,000 mesos too');
  visit(p, 9120003);
  yes(p);
  assert.equal(p.c.map, p.c.gender ? 801000200 : 801000100);
});

test('salons offer only looks the client can draw, and change them at once', async (t) => {
  const { add } = await world(t);
  const p = await add('Stylish');
  const faces = new Set(data.looks.Faces),
    hairs = new Set(data.looks.Hairs);
  for (const id of makeoverOptions(p, 'hair')) assert(hairs.has(id) && id % 10 === p.c.hair % 10);
  for (const id of makeoverOptions(p, 'face')) assert(faces.has(id));
  assert(makeoverOptions(p, 'hair').length > 20, 'the v55 client has dozens of haircuts');
  const lenses = makeoverOptions(p, 'lens');
  assert(lenses.length > 0);
  p.c.meso = 20000;
  visit(p, 9200100);
  const want = lenses[0]!;
  pick(p, 0);
  yes(p);
  assert.equal(p.c.face, want);
  assert.equal(p.c.meso, 10000);
});

test('storage keepers in v55 towns open storage', async (t) => {
  const { add } = await world(t);
  const p = await add('Hoarder');
  for (const npc of [2010006, 2090000, 9120009, 2080005]) {
    visit(p, npc);
    assert(p.storageFee, `${data.names.Npcs[npc]} opens storage`);
    p.closeInteraction();
  }
});

test('placed monsters drop loot, and v55 bosses have drop tables', async () => {
  const { loot } = await import('./world.ts');
  const placed = new Set([...data.maps.values()].flatMap((m) => m.SpawnPoints.map((s) => s.MapleId)));
  const dropping = [...placed].filter((id) => loot.get(id)?.length);
  assert(dropping.length / placed.size > 0.85, `${dropping.length} of ${placed.size} drop loot`);
  for (const boss of [8510000, 8520000, 8500002, 8180000, 8180001])
    assert(loot.get(boss)?.length, `${boss} drops`);
});
