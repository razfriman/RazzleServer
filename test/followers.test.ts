import assert from 'node:assert/strict';
import test from 'node:test';
import { world } from './world.ts';
import type { Player } from '../src/game/player.ts';
import { move } from '../src/game/inventory.ts';

function pets(p: Player) {
  for (const id of [5000001, 5000000, 5000002, 5000001]) assert(p.give(id, 1));
  return p.c.items.filter((i) => i.pet);
}

test('Follow the Lead caps at three, tracks hunger per pet and keeps lead choices through map changes', async (t) => {
  let now = 100000;
  const { add } = await world(t, ':memory:', () => now);
  const p = await add('Team');
  const [dog, cat, bunny, other] = pets(p);
  const group = p.companions;
  group.toggle(dog!);
  group.toggle(cat!);
  assert.equal(group.petUid, cat!.uid);
  assert.equal(group.views().length, 1);
  p.c.skills[8] = 1;
  now += 30000;
  group.toggle(dog!);
  group.toggle(bunny!);
  group.toggle(other!);
  assert.equal(group.views().length, 3);
  assert.equal(group.order(other!.uid), 0);
  group.lead(other!.uid);
  assert.equal(group.petUid, cat!.uid);
  group.lead(dog!.uid);
  const keys = group.views().map((v) => v.key);
  assert.equal(new Set(keys).size, 3);
  p.warp(40000);
  assert.deepEqual(
    group.views().map((v) => v.key),
    keys,
  );
  cat!.pet!.fullness = 6;
  now += 30000;
  group.tick(now);
  assert.equal(cat!.pet!.fullness, 15);
  assert.equal(group.views().length, 2);
  assert.equal(group.petUid, dog!.uid);
  assert.equal(dog!.pet!.fullness, 100);
  now += 30000;
  group.tick(now);
  assert(dog!.pet!.fullness < 100);
  assert(bunny!.pet!.fullness < 100);
  const before = bunny!.pet!.fullness;
  group.feed(p.data.items.get(2120000)!);
  assert.equal(dog!.pet!.fullness, 100);
  assert.equal(bunny!.pet!.fullness, before);
  group.toggle(other!);
  group.toggle(dog!);
  assert.equal(group.petUid, bunny!.uid);
  assert.equal(group.views().length, 2);
  group.close();
  assert.equal(group.views().length, 0);
});

test('three overlapping pets share one pickup budget and respect drop ownership, gear and thrown items', async (t) => {
  let now = 100000;
  const { add } = await world(t, ':memory:', () => now);
  const p = await add('Collector');
  const q = await add('Neighbor');
  p.body.position = p.field.ground(p.body.position);
  p.c.skills[8] = 1;
  for (const pet of pets(p).slice(0, 3)) p.companions.toggle(pet);
  const follow = () => p.companions.follow(0, []);
  const spot = p.body.position;
  const drop = (amount: number, owner = p.c.id, thrown = false) =>
    assert(p.field.drop(owner, 0, spot, 0, amount, undefined, undefined, thrown));
  const before = p.c.meso;
  drop(13, q.c.id);
  drop(47, 0, true);
  drop(100);
  drop(200);
  follow();
  assert.equal(p.c.meso, before);
  assert(p.give(1812000, 1, { id: 1812000, uid: 5, slot: 0, quantity: 1, cash: true }));
  assert(
    move(
      p.c,
      p.data,
      p.c.items.find((i) => i.id === 1812000)!,
      -21,
    ),
  );
  now += 150;
  follow();
  follow();
  assert.equal(p.c.meso, before + 100);
  now += 149;
  follow();
  assert.equal(p.c.meso, before + 100);
  now++;
  follow();
  assert.equal(p.c.meso, before + 300);
  now += 15000;
  follow();
  assert.equal(p.c.meso, before + 313);
  assert.equal(p.field.drops.size, 1);
  now += 150;
  follow();
  assert.equal(p.c.meso, before + 313);
  assert(p.give(1812006, 1, { id: 1812006, uid: 6, slot: 0, quantity: 1, cash: true }));
  assert(
    move(
      p.c,
      p.data,
      p.c.items.find((i) => i.id === 1812006)!,
      -27,
    ),
  );
  now += 150;
  follow();
  assert.equal(p.c.meso, before + 360);
  assert.equal(p.field.drops.size, 0);
});
