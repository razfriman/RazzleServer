import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wedding } from '../src/game/wedding.ts';
import { world } from './world.ts';

test('Amoria requires live offers, invitations, two vows and confirmed separation', async (t) => {
  let now = Date.now();
  const { add, store } = await world(t, ':memory:', () => now);
  const a = await add('Argo'),
    b = await add('Luna'),
    g = await add('Star');
  for (const p of [a, b, g]) assert(p.warp(680000000));
  wedding(a, 'propose', 'Luna');
  now += 61000;
  wedding(b, 'accept', 'Argo');
  assert(!store.couple(a.c.id));
  wedding(a, 'propose', 'Luna');
  wedding(b, 'accept', 'Argo');
  const id = store.couple(a.c.id)!.id;
  assert.equal(store.couple(b.c.id)?.id, id);
  wedding(b, 'chapel');
  wedding(g, 'enter');
  assert.equal(g.c.map, 680000000);
  wedding(a, 'invite', 'Star');
  for (const p of [g, a, b]) {
    wedding(p, 'enter');
    assert.equal(p.c.map, 680000110);
  }
  wedding(a, 'vow');
  assert(!store.couple(a.c.id)?.married);
  wedding(b, 'vow');
  wedding(a, 'vow');
  assert.equal(store.couple(a.c.id)?.married, now);
  for (const p of [a, b]) assert.equal(p.c.items.filter((i) => i.id === 1112803).length, 1);
  wedding(g, 'photo');
  assert.equal(g.c.map, 680000300);
  wedding(g, 'exit');
  now += 900001;
  wedding(g, 'enter');
  assert.equal(g.c.map, 680000000);
  wedding(a, 'separate');
  assert(store.couple(a.c.id));
  wedding(b, 'separate', String(id));
  assert(!store.couple(a.c.id));
});
