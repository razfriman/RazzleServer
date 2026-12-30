import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import WebSocket from 'ws';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Runtime } from '../src/server/runtime.ts';
import { player } from './web.ts';

test(
  'the Cash Shop exchanges mesos, sells, gifts and hands over locker items',
  { timeout: 20000 },
  async (t) => {
    const runtime = await new Runtime(
      settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
    ).start();
    const host = await startBrowser(runtime, 0);
    const open: WebSocket[] = [];
    t.after(async () => {
      for (const ws of open) ws.close();
      await host.close();
      await runtime.close();
    });
    const first = await player(host.port, 'Shopper', true);
    first.ws.close();
    await once(first.ws, 'close');
    assert(runtime.store.configureAccount('Shopper', 0, true));
    const me = await player(host.port, 'Shopper', false);
    const friend = await player(host.port, 'Giftee', true);
    open.push(me.ws, friend.ws);
    me.send({ type: 'admin', op: 'meso', value: 200000 });
    await me.read('stats', (s) => s.meso === 200000);

    // v55's own catalogue, in NX, with the shop's tabs.
    me.send({ type: 'cash', op: 'open' });
    const shop = await me.read('cash');
    assert.equal(shop.points, 0);
    assert.equal(shop.rate, 100);
    const megaphone = shop.catalog!.find((p) => p.sn === 30100000)!;
    assert.equal(megaphone.name, 'Megaphone');
    assert.equal(megaphone.cost, 300);
    assert(shop.catalog!.find((p) => p.sn === 30100001)?.count === 11);
    assert(shop.tabs!.some((t) => t.name === 'Messenger'));
    for (const id of [5130000, 5170000, 5211048, 5360042, 5240002])
      assert(shop.catalog!.some((p) => p.id === id));

    me.send({ type: 'cash', op: 'exchange', n: 700 });
    const after = await me.read('cash');
    assert.equal(after.points, 700);
    assert.equal(after.catalog, undefined, 'the catalogue comes only on opening');
    await me.read('stats', (s) => s.meso === 130000);

    // Buy a Megaphone for yourself and gift one to a friend.
    me.send({ type: 'cash', op: 'buy', n: 30100000 });
    const bought = await me.read('cash');
    assert.equal(bought.points, 400);
    assert.deepEqual(
      bought.locker.map((i) => i.name),
      ['Megaphone'],
    );
    me.send({ type: 'cash', op: 'gift', n: 30100000, name: 'Giftee' });
    assert.equal((await me.read('cash')).points, 100);
    friend.send({ type: 'cash', op: 'open' });
    assert.equal((await friend.read('cash')).locker[0]?.name, 'Megaphone');

    // Claiming moves a locker item into the inventory.
    me.send({ type: 'cash', op: 'claim', uid: bought.locker[0]!.uid });
    assert.equal((await me.read('cash')).locker.length, 0);
    await me.read('stats', (s) => s.items.some((i) => i.id === 5071000 && i.slot > 0));

    // A megaphone is never a pet. Buy a coupon, claim it, then inspect it in the bag.
    me.send({ type: 'admin', op: 'meso', value: 200000 });
    await me.read('stats', (s) => s.meso === 330000);
    me.send({ type: 'cash', op: 'exchange', n: 1900 });
    assert.equal((await me.read('cash')).points, 2000);
    me.send({ type: 'cash', op: 'buy', n: 50200069 });
    const coupon = (await me.read('cash')).locker[0]!;
    assert.equal(coupon.id, 5211048);
    me.send({ type: 'cash', op: 'claim', uid: coupon.uid });
    assert.equal((await me.read('cash')).locker.length, 0);
    const claimed = await me.read('stats', (s) => s.items.some((i) => i.id === 5211048));
    assert(!claimed.items.some((i) => i.pet));
    assert(claimed.items.find((i) => i.id === 5211048)?.usable);
    me.send({ type: 'item', uid: coupon.uid });
    await me.read('notice', (n) => n.text.includes('EXP active.'));
    // Too few points says so.
    me.send({ type: 'cash', op: 'buy', n: 60000000 });
    await me.read('notice', (n) => n.text === 'Check the product, recipient, balance and locker space.');
  },
);
