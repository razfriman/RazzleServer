import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ArtCache } from '../src/client/cache.ts';

test('art cache evicts cold entries and accounts for replacement and deletion', () => {
  const cache = new ArtCache<number>(3, 10);
  cache.set('hot', 1, 4);
  cache.set('cold', 2, 4);
  assert.equal(cache.get('hot'), 1);
  cache.set('new', 3, 4);
  assert.equal(cache.has('cold'), false);
  assert.equal(cache.get('hot'), 1);
  cache.set('new', 4, 6);
  cache.set('hot', 5, 4);
  assert.equal(cache.get('new'), 4);
  cache.delete('new');
  cache.set('tiny', 6, 1);
  cache.set('other', 7, 1);
  cache.set('last', 8, 1);
  assert.equal(cache.has('hot'), false);
  cache.clear();
  assert.equal(cache.has('last'), false);
});
test('the newest asset can exceed the budget once, even when all old entries are hot', () => {
  const cache = new ArtCache<boolean>(3, 4);
  for (const key of ['one', 'two', 'three']) {
    cache.set(key, true);
    cache.get(key);
  }
  cache.set('large', true, 8);
  assert.ok(cache.get('large'));
  for (const key of ['one', 'two', 'three']) assert.ok(!cache.has(key));
  cache.set('small', true);
  assert.ok(!cache.has('large'));
  assert.ok(cache.has('small'));
});
