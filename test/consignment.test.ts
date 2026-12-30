import assert from 'node:assert/strict';
import test from 'node:test';
import { answer, prompt, talk, world } from './world.ts';
import { grant } from '../src/game/inventory.ts';
import { buy, listingLimit, marketView, sell, settle } from '../src/game/market.ts';
import { cashView, catalogue, shopCommand } from '../src/game/shop.ts';
import { hiredMerchants } from '../src/client/benefits.ts';

test('Fredrick shares one escrow with the Trading Post, including a concurrent purchase during a cancellation', async (t) => {
  const { add, store } = await world(t);
  const a = await add('Trader'),
    b = await add('Buyer');
  a.warp(910000000);
  b.warp(910000000);
  const initial = a.c.meso;
  b.c.meso = 2000;
  assert(grant(a.c, a.data, 4000000, 10));
  talk(a, 9030000);
  assert.match(prompt(a)!.text, /Trading Post/);
  for (const reply of [0, 3, 0, 4, 1000, 1]) answer(a, reply);
  assert.match(prompt(a)!.text, /Listed/);
  const listing = marketView(b, 4, '', 0).results[0]!;
  assert.equal(listing.item.quantity, 4);
  talk(a, 9030000);
  for (const reply of [2, 0]) answer(a, reply);
  assert.match(prompt(a)!.text, /Cancel sale/);
  talk(b, 9030000);
  for (const reply of [1, 3, 0, 1]) answer(b, reply);
  assert.match(prompt(b)!.text, /Thank you/);
  assert.equal(b.c.meso, 1000);
  assert.equal(store.savedCharacter(b.c.id)!.items.find((i) => i.id === 4000000)!.quantity, 4);
  answer(a, 1);
  assert.match(prompt(a)!.text, /changed/);
  assert.equal(a.c.meso, initial);
  assert(buy(b, listing.id));
  assert(settle(b, listing.id));
  talk(a, 9030000);
  for (const reply of [2, 0, 1]) answer(a, reply);
  assert.equal(a.c.meso, initial + 950);
  assert.equal(a.c.items.find((i) => i.id === 4000000)!.quantity, 6);
  assert(settle(a, listing.id));
  assert.equal(store.savedCharacter(a.c.id)!.meso, initial + 950);
});

test('claiming a timed merchant gives ten extra listings until expiry without disturbing outstanding lots', async (t) => {
  let now = 1000;
  const { add, store } = await world(t, ':memory:', () => now);
  const p = await add('Merchant');
  assert(grant(p.c, p.data, 4000000, 23));
  const list = () =>
    sell(
      p,
      p.c.items.find((i) => i.id === 4000000),
      1,
      100,
    );
  for (let i = 0; i < 10; i++) assert.equal(list(), undefined);
  assert.match(list()!, /10 items/);
  const offers = [...catalogue(p.data)].filter(([, o]) => hiredMerchants.has(o.item));
  assert.equal(offers.length, 11);
  const [sn, offer] = offers.find(([, o]) => o.days === 1)!;
  p.c.meso = 2 * offer.cost * p.channel.world.NxPrice;
  shopCommand(p, 'exchange', String(2 * offer.cost));
  for (const limit of [10, 20]) {
    shopCommand(p, 'buy', String(sn));
    assert.equal(listingLimit(p), limit);
    const item = cashView(p).locker[0]!;
    shopCommand(p, 'claim', String(item.uid));
    assert.equal(marketView(p, 4, '', 0).rules.limit, 20);
  }
  for (let i = 0; i < 10; i++) assert.equal(list(), undefined);
  assert.match(list()!, /20 items/);
  assert.equal(
    store
      .savedCharacter(p.c.id)!
      .items.filter((i) => i.id === offer.item && i.expires === now + 86400000).length,
    2,
  );
  now += 86400000;
  assert.match(list()!, /10 items/);
  const open = store.marketMine(p.c.id, now);
  assert.equal(open.length, 20);
  assert.equal(settle(p, open[0]!.id), undefined);
  assert.equal(store.marketMine(p.c.id, now).length, 19);
});
