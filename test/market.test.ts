import assert from 'node:assert/strict';
import test from 'node:test';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { grant } from '../src/game/inventory.ts';
import { market } from '../src/game/market.ts';
import { Runtime } from '../src/server/runtime.ts';
import { player } from './web.ts';

test(
  'the Trading Post sells items between players, even when the seller is away',
  { timeout: 30000 },
  async (t) => {
    const runtime = await new Runtime(
      settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
    ).start();
    const host = await startBrowser(runtime, 0);
    let ada = await player(host.port, 'Adalyn', true);
    const bo = await player(host.port, 'Bonnie', true);
    t.after(async () => {
      ada.ws.close();
      bo.ws.close();
      await host.close();
      await runtime.close();
    });
    const online = runtime.channels[0]!.online;
    const seller = () => online.get('adalyn')!;
    const buyer = () => online.get('bonnie')!;
    const count = (p: ReturnType<typeof seller>, id: number) =>
      p.c.items.filter((i) => i.id === id && i.slot > 0).reduce((n, i) => n + i.quantity, 0);
    const uid = (p: ReturnType<typeof seller>, id: number) =>
      p.c.items.find((i) => i.id === id && i.slot > 0)!.uid;

    // Some etc. items and potions to sell.
    const etc = 4000000;
    assert(grant(seller().c, runtime.data, etc, 20));
    assert(grant(seller().c, runtime.data, 2000000, 5));
    const potions = count(seller(), 2000000);

    ada.send({ type: 'market', op: 'open', tab: 4 });
    let view = await ada.read('market');
    assert.equal(view.tab, 4);
    assert.deepEqual(view.results, []);

    // Selling part of a stack; a price is required and the stack shrinks.
    ada.send({ type: 'market', op: 'sell', uid: uid(seller(), etc), quantity: 8, price: 5000 });
    view = await ada.read('market');
    assert.equal(count(seller(), etc), 12);
    assert.equal(view.results.length, 1);
    assert.equal(view.results[0]!.item.quantity, 8);
    assert(view.results[0]!.mine);
    assert.equal(view.mine[0]!.status, 'open');

    // Cash items can't be listed.
    assert(grant(seller().c, runtime.data, 5000000, 1));
    ada.send({ type: 'market', op: 'sell', uid: uid(seller(), 5000000), price: 10 });
    await ada.read('notice', (n) => n.text === 'That item cannot be sold on the Trading Post.');
    await ada.read('market');

    // A second listing, in the Use tab, which Adalyn then takes back.
    ada.send({ type: 'market', op: 'sell', uid: uid(seller(), 2000000), quantity: 1, price: 50 });
    view = await ada.read('market');
    assert.equal(count(seller(), 2000000), potions - 1);
    const potionListing = view.mine.find((l) => l.item.id === 2000000)!;
    ada.send({ type: 'market', op: 'settle', id: potionListing.id });
    view = await ada.read('market');
    assert.equal(count(seller(), 2000000), potions);
    assert(!view.mine.some((l) => l.id === potionListing.id));

    // Adalyn leaves; her listing stays for sale.
    const listing = view.mine.find((l) => l.item.id === etc)!;
    ada.ws.close();
    for (let i = 0; i < 40 && online.get('adalyn'); i++) await new Promise((r) => setTimeout(r, 50));

    // Bonnie can't afford it, then can, and buys it.
    buyer().c.meso = 100;
    bo.send({ type: 'market', op: 'open', tab: 4, query: 'snail' });
    const found = await bo.read('market');
    assert.deepEqual(
      found.results.map((r) => [r.id, r.seller]),
      [[listing.id, 'Adalyn']],
      'found by name',
    );
    bo.send({ type: 'market', op: 'buy', id: listing.id });
    await bo.read('notice', (n) => n.text === "You don't have enough mesos.");
    await bo.read('market');
    buyer().c.meso = 6000;
    bo.send({ type: 'market', op: 'buy', id: listing.id });
    const after = await bo.read('market');
    assert.equal(buyer().c.meso, 1000);
    assert.equal(count(buyer(), etc), 8);
    assert.deepEqual(after.results, []);
    // A second purchase of the same listing fails.
    bo.send({ type: 'market', op: 'buy', id: listing.id });
    await bo.read('notice', (n) => n.text === 'That item has already sold.');
    await bo.read('market');

    // Adalyn returns and collects the price less commission; the sale is saved in the database.
    ada = await player(host.port, 'Adalyn', false);
    const mesos = seller().c.meso;
    ada.send({ type: 'market', op: 'open' });
    view = await ada.read('market');
    const sold = view.mine.find((l) => l.id === listing.id)!;
    assert.equal(sold.status, 'sold');
    assert.equal(sold.buyer, 'Bonnie');
    assert.equal(sold.proceeds, 5000 - 5000 * market.commission);
    ada.send({ type: 'market', op: 'settle', id: listing.id });
    view = await ada.read('market');
    assert.equal(seller().c.meso, mesos + sold.proceeds);
    assert.deepEqual(view.mine, []);
    ada.send({ type: 'market', op: 'settle', id: listing.id });
    await ada.read('notice', (n) => n.text === 'Nothing to collect there.');
    await ada.read('market');

    ada.send({ type: 'marketRecords', mode: 'sales', item: etc });
    const prices = await ada.read('marketRecords');
    assert(prices.mode === 'sales');
    assert.equal(prices.rows.length, 1);
    assert(!('buyer' in prices.rows[0]!));
    assert(!('seller' in prices.rows[0]!));
    bo.send({ type: 'marketRecords', mode: 'receipts' });
    const receipts = await bo.read('marketRecords');
    assert(receipts.mode === 'receipts');
    assert.equal(receipts.rows[0]!.other, 'Adalyn');
    assert.equal(receipts.rows[0]!.sale, false);
    ada.send({ type: 'marketRecords', mode: 'ranks', family: 0 });
    const ranks = await ada.read('marketRecords');
    assert(ranks.mode === 'ranks');
    assert.deepEqual(
      ranks.rows.map((r) => r.name),
      ['Adalyn', 'Bonnie'],
    );

    // Unsold listings come back after a week.
    ada.send({ type: 'market', op: 'sell', uid: uid(seller(), etc), quantity: 2, price: 99 });
    view = await ada.read('market');
    const stale = view.mine[0]!;
    const later = Date.now() + (market.days * 86400000 + 1000);
    assert.equal(runtime.store.marketMine(seller().c.id, later)[0]!.status, 'returned');
    assert.equal(runtime.store.marketSearch(0, later, 4, '', 0, 10).total, 0);
    ada.send({ type: 'market', op: 'settle', id: stale.id });
    await ada.read('market');
    assert.equal(count(seller(), etc), 12);
  },
);
