import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { stallRefusal } from '../src/game/merchant.ts';
import { Runtime } from '../src/server/runtime.ts';
import { player } from './web.ts';

test(
  'browser players set up a stall in the Free Market and sell to each other',
  { timeout: 30000 },
  async (t) => {
    const runtime = await new Runtime(
      settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
    ).start();
    const host = await startBrowser(runtime, 0);
    t.after(async () => {
      ada.ws.close();
      bo.ws.close();
      await host.close();
      await runtime.close();
    });
    const first = await player(host.port, 'Adalyn', true);
    first.ws.close();
    await once(first.ws, 'close');
    assert(runtime.store.configureAccount('Adalyn', 0, true));
    const ada = await player(host.port, 'Adalyn', false, 60000);
    const bo = await player(host.port, 'Bonnie', true, 60000);
    const online = runtime.channels[0]!.online;
    const seller = () => online.get('adalyn')!;
    const buyer = () => online.get('bonnie')!;
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const count = (p: ReturnType<typeof seller>, id: number) =>
      p.c.items.filter((i) => i.id === id && i.slot > 0).reduce((n, i) => n + i.quantity, 0);
    const give = async (id: number, value = 1) => {
      ada.send({ type: 'admin', op: 'item', id, value });
      await ada.read('notice', (n) => n.text.startsWith('Gave'));
    };

    // Stalls need a Free Market room.
    ada.send({ type: 'stall', op: 'open', text: 'Potions!' });
    await ada.read('notice', (n) => n.text.startsWith('Stalls can only be set up in the Free Market'));

    // And a permit.
    const market = 910000001;
    ada.send({ type: 'admin', op: 'warp', id: market });
    await ada.read('field', (f) => f.id === market);
    ada.send({ type: 'stall', op: 'open', text: 'Potions!' });
    await ada.read('notice', (n) => n.text === 'You need a store permit to open a stall.');
    await give(5140001);

    // Away from the portal she arrived by, she sets up.
    ada.send({ type: 'walk', dir: 1 });
    for (let i = 0; i < 60 && stallRefusal(seller()); i++) await wait(50);
    ada.send({ type: 'walk', dir: 0 });
    assert.equal(stallRefusal(seller()), undefined);
    ada.send({ type: 'stall', op: 'open', text: 'Potions!' });
    let view = (await ada.read('community', (c) => !!c.stall)).stall!;
    assert.deepEqual(
      [view.mine, view.open, view.permit, view.title],
      [true, false, 5140001, 'Potions!'],
    );

    // She puts 30 White Potions up in 3 bundles of 10, and opens.
    await give(2000002, 30);
    const { uid } = seller().c.items.find((i) => i.id === 2000002 && i.slot > 0)!;
    ada.send({ type: 'stall', op: 'list', uid, each: 10, bundles: 3, price: 500 });
    view = (await ada.read('community', (c) => !!c.stall?.listings.length)).stall!;
    assert.deepEqual(view.listings[0], {
      uid,
      id: 2000002,
      name: 'White Potion',
      each: 10,
      bundles: 3,
      price: 500,
    });
    ada.send({ type: 'stall', op: 'start' });
    await ada.read('community', (c) => !!c.stall?.open);
    // While it is up, she stays put.
    const spot = seller().body.position.x;
    ada.send({ type: 'walk', dir: -1 });
    await wait(300);
    assert.equal(seller().body.position.x, spot);

    // Bonnie comes to the same room and sees the sign.
    buyer().warp(market, { x: spot - 60, y: seller().body.position.y });
    await bo.read('field', (f) => f.id === market);
    const sign = (
      await bo.read('frame', (f) => f.companions.some((c) => c.kind === 'stall'))
    ).companions.find((c) => c.kind === 'stall')!;
    assert.deepEqual([sign.name, sign.template, sign.act], ['Potions!', 5140001, '0']);

    // She visits, buys two bundles and says thanks.
    bo.send({ type: 'stall', op: 'visit', id: Math.floor(sign.id / 4) });
    const inside = (await bo.read('community', (c) => !!c.stall)).stall!;
    assert.equal(inside.mine, false);
    assert.equal(inside.owner, 'Adalyn');
    buyer().c.meso = 5000;
    const before = seller().c.meso;
    bo.send({ type: 'stall', op: 'buy', uid: inside.listings[0]!.uid, bundles: 2 });
    await ada.read('notice', (n) => n.text === 'Bonnie bought 20 × White Potion for 1,000 mesos.');
    assert.equal(count(buyer(), 2000002), 20);
    assert.equal(count(seller(), 2000002), 10);
    assert.equal(buyer().c.meso, 4000);
    assert.equal(seller().c.meso, before + 1000);
    bo.send({ type: 'stall', op: 'chat', text: 'Thanks!' });
    const shop = (await ada.read('community', (c) => !!c.stall?.chat.includes('Bonnie : Thanks!')))
      .stall!;
    assert.equal(shop.listings[0]!.bundles, 1);
    assert.deepEqual(shop.visitors, ['Bonnie']);

    // Closing the stall sends the shopper out.
    ada.send({ type: 'stall', op: 'close' });
    await bo.read('community', (c) => !c.stall);
    assert.equal(seller().merchant, undefined);
    assert.equal(buyer().merchant, undefined);
  },
);
