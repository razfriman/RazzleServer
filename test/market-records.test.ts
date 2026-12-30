import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { market, sell, buy, settle } from '../src/game/market.ts';
import { grant } from '../src/game/inventory.ts';
import { world } from './world.ts';
import { prepare } from '../src/server/schema.ts';

test('only real sales produce world prices and participant receipts, even after collection', async (t) => {
  let now = 1000;
  const { add, store } = await world(t, ':memory:', () => now);
  const seller = await add('Zephyr'),
    buyer = await add('Adalyn'),
    visitor = await add('Bonnie');
  buyer.c.meso = 500;
  const item = 4000000;
  assert(grant(seller.c, seller.data, item, 12));
  const stack = () => seller.c.items.find((i) => i.id === item);
  assert.equal(sell(seller, stack(), 4, 100), undefined);
  assert.equal(sell(seller, stack(), 2, 70), undefined);
  const [removed, sale] = store.marketMine(seller.c.id, now);
  assert.equal(settle(seller, removed!.id), undefined);
  assert.deepEqual(store.prices(0), []);
  assert.equal(store.marketListing(sale!.id, 1), undefined);
  assert.equal(store.buyListing(sale!.id, { ...buyer.c, world: 1 }, 95, now), false);
  assert.equal(buy(buyer, sale!.id), undefined);
  assert(buy(visitor, sale!.id));
  const sold = now;
  now += 8765;
  assert.equal(settle(seller, sale!.id), undefined);
  assert.equal(store.prices(0).length, 1);
  assert.deepEqual(store.prices(0, 2000000), []);
  assert.deepEqual(store.prices(1), []);
  const price = store.prices(0, item)[0]!;
  assert.deepEqual(
    { ...price },
    { item, name: seller.data.names.Items[item], quantity: 4, price: 100, sold, legacy: 0 },
  );
  assert.deepEqual(store.receipts(visitor.c), []);
  assert.deepEqual(store.receipts({ ...seller.c, world: 1 }), []);
  assert.deepEqual(store.receipts(buyer.c), [
    { ...price, legacy: false, sale: false, other: seller.c.name },
  ]);
  assert.deepEqual(store.receipts(seller.c), [
    {
      ...price,
      legacy: false,
      sale: true,
      other: buyer.c.name,
      proceeds: 100 * (1 - market.commission),
    },
  ]);
  assert(store.delete(seller.c.account, 0, seller.c.id));
  assert.equal(store.prices(0).length, 1);
  assert.equal(store.receipts(buyer.c)[0]!.other, seller.c.name);
});

test('world rankings separate jobs, share tied levels, hide staff and bans, and read committed saves', async (t) => {
  const { add, store } = await world(t);
  const a = await add('Adalyn'),
    b = await add('Bonnie'),
    c = await add('Charlie');
  a.c.level = b.c.level = 120;
  a.c.job = 112;
  b.c.job = 222;
  store.save(a.c);
  store.save(b.c);
  assert.deepEqual(
    store.playerRanks(0).map((r) => [r.name, r.rank]),
    [
      ['Adalyn', 1],
      ['Bonnie', 1],
      ['Charlie', 3],
    ],
  );
  assert.deepEqual(store.playerRanks(0, 2), [{ name: 'Bonnie', rank: 1, job: 222, level: 120 }]);
  assert.deepEqual(store.playerRanks(1), []);
  store.setAdmin(a.c.account, true);
  store.ban(b.c.account, Infinity);
  c.c.level = 130;
  store.later(c.c);
  assert.deepEqual(store.playerRanks(0), [{ name: 'Charlie', rank: 1, job: 0, level: 1 }]);
  store.commit();
  assert.equal(store.playerRanks(0)[0]!.level, 130);
});

test('one-time history upgrade never infers a buyer ID from a reused name', () => {
  const db = new DatabaseSync(':memory:');
  try {
    prepare(db);
    db.exec(`DROP TABLE market_sales; DROP INDEX player_rank; DROP INDEX family_rank;
 INSERT INTO accounts(id,name,salt,digest,created,seen) VALUES(1,'Alice',X'',X'',0,0);
 INSERT INTO characters VALUES(1,1,0,'Alice',1,0,'{}'),(2,1,0,'Bob',1,0,'{}');
 INSERT INTO market (id,world,seller,seller_name,item,name,tab,state,price,created,expires,status,buyer_name,proceeds,closed)
   VALUES (3,0,1,'Alice',2000000,'Potion',2,'{"quantity":5}',75,10,20,'done','Bob',72,15);`);
    prepare(db);
    prepare(db);
    const rows = db.prepare('SELECT buyer,quantity FROM market_sales').all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.buyer, null);
    assert.equal(rows[0]!.quantity, 5);
  } finally {
    db.close();
  }
});
