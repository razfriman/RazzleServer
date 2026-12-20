import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { damageMob } from '../src/game/combat.ts';
import { find } from '../src/game/inventory.ts';
import {
  Reactors,
  type ReactorKind,
  type ReactorSpawn,
  type ReactorState,
} from '../src/game/reactors.ts';
import { ClientAssets } from '../src/wz/assets.ts';
import { world } from './world.ts';

// A box like the Dead Mine's: four hits, then it breaks and drops a Paper Document.
const box: ReactorKind = {
  path: 'Reactor/Reactor.img/deepMine/artificiality/stonePaper0',
  states: [
    ...[0, 1, 2, 3].map((i): ReactorState => ({ hit: i + 1, end: false, hitFrames: true })),
    { end: true, hitFrames: false },
  ],
  actions: [{ state: 4, kind: 'item', item: 4001015, count: 1 }],
};
// Zakum's altar: an Eye of Fire dropped on it raises the body and its eight arms.
const altar: ReactorKind = {
  path: 'Reactor/Reactor.img/moltenRock/artificiality/boss',
  states: [
    {
      end: true,
      hitFrames: false,
      item: { id: 4001017, count: 1, lt: { x: -183, y: -30 }, rb: { x: 201, y: -12 }, next: 1 },
    },
    { end: true, hitFrames: false },
  ],
  actions: [8800000, ...Array.from({ length: 8 }, (_, i) => 8800003 + i)].map((mob) => ({
    state: 1,
    kind: 'mob' as const,
    mob,
    count: 1,
    at: { x: -10, y: -204 },
  })),
};

test('a box breaks after four hits in front of the player, drops its item and resets later', async (t) => {
  let now = 100000;
  const { add, channel } = await world(t, ':memory:', () => now);
  channel.reactors = (map) =>
    map === 280010010 ? [{ kind: box, x: 375, y: 139, flip: false, layer: 2 }] : [];
  const p = await add('Miner');
  p.warp(280010010);
  const field = p.field;
  const [r] = field.reactors.list.values();
  assert(r);
  p.body.position = { x: 300, y: 139 };
  assert.equal(field.reactors.strike(p, true, 130), false, 'facing away misses');
  for (let i = 0; i < 4; i++) {
    assert.equal(field.reactors.strike(p, false, 130), true);
    assert.equal(
      field.reactors.strike(p, false, 130),
      false,
      'a second hit within the animation does not count',
    );
    now += 500;
  }
  assert.equal(r.state, 4);
  assert.equal(r.hits, 4);
  const drop = [...field.drops.values()].find((d) => d.item === 4001015);
  assert.equal(drop?.owner, p.c.id);
  assert.equal(field.reactors.strike(p, false, 130), false, 'a broken box cannot be hit');
  now += 61000;
  field.tick(now);
  assert.equal(r.state, 0);
});

test('an Eye of Fire dropped on the altar raises Zakum, whose body is shielded by its arms', async (t) => {
  let now = 100000;
  const { add, channel } = await world(t, ':memory:', () => now);
  channel.reactors = (map) =>
    map === 280030000
      ? [{ kind: altar, x: -10, y: -204, flip: false, layer: 6 } satisfies ReactorSpawn]
      : [];
  const p = await add('Champion');
  p.c.level = 120;
  p.warp(280030000);
  const field = p.field;
  p.body.position = { x: 600, y: -210 };
  assert.equal(field.drop(0, p.c.id, p.body.position, 4001017, 1), true);
  assert.equal(field.mobs.size, 0, 'dropped away from the altar, nothing happens');
  p.body.position = { x: 40, y: -210 };
  field.drop(0, p.c.id, p.body.position, 4001017, 1);
  assert.equal(field.mobs.size, 9);
  assert(![...field.drops.values()].some((d) => d.position.x === 40), 'the altar took the eye');
  const body = [...field.mobs.values()].find((m) => m.spawn.MapleId === 8800000)!;
  damageMob(p, body, body.hp);
  assert(field.mobs.has(body.oid), 'the body ignores damage while arms live');
  for (const m of [...field.mobs.values()]) if (m !== body) damageMob(p, m, m.hp);
  for (const id of [8800000, 8800001, 8800002]) {
    const mob = field.mobs.values().next().value!;
    assert.equal(mob.spawn.MapleId, id);
    damageMob(p, mob, mob.hp);
  }
  assert.equal(field.mobs.size, 0);
  now += 61000;
  field.tick(now);
  const [r] = field.reactors.list.values();
  assert.equal(r!.state, 0, 'the altar resets once Zakum is gone');
  assert.equal(find(p.c, 4, 1), undefined);
});

test('reactor lists are independent per field and need no archive', async (t) => {
  const { channel } = await world(t);
  const field = channel.field(100000000)!;
  assert(field.reactors instanceof Reactors);
  assert.equal(field.reactors.list.size, 0);
});

const clientPath = process.env.RAZZLE_WZ ?? 'Data/WZ';
const skip = existsSync(clientPath) ? false : 'client archive not installed at ' + clientPath;
test(
  'the client archive places Dead Mine boxes and Zakum’s altar with their behaviour',
  { skip },
  () => {
    const client = ClientAssets.open(clientPath)!;
    try {
      const mine = client.reactors(280010010);
      assert.equal(mine.length, 5);
      // v55 names a script; the paper box shares another reactor's states and frames.
      const paper = mine.find((r) => r.kind.script === 'boxPaper0')!;
      assert.equal(paper.kind.path, 'Reactor/2112007.img');
      assert.deepEqual(paper.kind.actions, [{ state: 4, kind: 'item', item: 4001015, count: 1 }]);
      assert.equal(paper.kind.states[0]!.hit, 1);
      assert.equal(paper.kind.states.length, 5);
      const [boss] = client.reactors(280030000);
      assert.equal(boss!.name, 'boss');
      assert.equal(boss!.kind.states[0]!.item?.id, 4001017);
      assert.equal(boss!.kind.actions.filter((a) => a.kind === 'mob').length, 9);
      assert.deepEqual(client.reactors(100000000), []);
    } finally {
      client.close();
    }
  },
);
