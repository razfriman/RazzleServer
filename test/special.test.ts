import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import WebSocket from 'ws';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Runtime } from '../src/server/runtime.ts';
import { player } from './web.ts';

test(
  'browser players shout through megaphones, bring weather, use the Teleport Rock and reset AP',
  { timeout: 30000 },
  async (t) => {
    const runtime = await new Runtime(
      settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 2 }] }),
    ).start();
    const host = await startBrowser(runtime, 0);
    const open: WebSocket[] = [];
    t.after(async () => {
      for (const ws of open) ws.close();
      await host.close();
      await runtime.close();
    });
    // Ada is an administrator, to give herself the items.
    const first = await player(host.port, 'Adalyn', true);
    first.ws.close();
    await once(first.ws, 'close');
    assert(runtime.store.configureAccount('Adalyn', 0, true));
    const ada = await player(host.port, 'Adalyn', false, 60000);
    const bo = await player(host.port, 'Bonnie', true, 60000);
    open.push(ada.ws, bo.ws);
    const me = () => runtime.channels[0]!.online.get('adalyn')!;
    /** The first of an item in the bag, by its identity; 0 for none. */
    const at = (id: number) => me().c.items.find((i) => i.id === id && i.slot > 0)?.uid ?? 0;
    /** How many the bag holds; cash items each take a stack of their own. */
    const count = (id: number) =>
      me()
        .c.items.filter((i) => i.id === id && i.slot > 0)
        .reduce((n, i) => n + i.quantity, 0);
    const give = async (id: number, count = 1) => {
      ada.send({ type: 'admin', op: 'item', id, value: count });
      await ada.read('notice', (n) => n.text.startsWith('Gave'));
      return at(id);
    };
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    /** Wait for the server's own state to come true. */
    const until = async (ok: () => boolean) => {
      for (let i = 0; i < 100 && !ok(); i++) await wait(50);
      assert(ok());
    };

    // A megaphone reaches everyone on the map and uses one up.
    let index = await give(5070000, 2);
    ada.send({ type: 'special', uid: index });
    await ada.read('notice', (n) => n.text === 'Write a message first.');
    ada.send({ type: 'special', uid: index, text: 'Selling potions in Henesys!' });
    const heard = await bo.read('megaphone', (m) => !m.world);
    assert.equal(heard.text, 'Adalyn : Selling potions in Henesys!');
    await until(() => count(5070000) === 1);

    // A world megaphone reaches every channel, with its channel and the whisper choice.
    index = await give(5072000);
    ada.send({ type: 'special', uid: index, text: 'Zakum at 8pm', whisper: true });
    const world = await bo.read('megaphone', (m) => m.world);
    assert.equal(world.text, 'Adalyn : Zakum at 8pm');
    assert.equal(world.channel, 1);
    assert.equal(world.whisper, true);

    // A muted player cannot shout, and keeps the megaphone.
    me().mutedUntil = Date.now() + 60_000;
    await wait(300);
    ada.send({ type: 'special', uid: at(5070000), text: 'still here?' });
    await ada.read('notice', (n) => n.text.startsWith('You are muted'));
    assert.equal(count(5070000), 1);
    me().mutedUntil = 0;

    // Weather falls over the map with the client's art and a message, then ends.
    index = await give(5120004);
    ada.send({ type: 'special', uid: index, text: 'Happy holidays!' });
    const snow = await bo.read('weather', (w) => w.ms > 0);
    assert.equal(snow.art, 'present');
    assert.equal(snow.float, 1);
    assert.equal(snow.text, 'Happy holidays!');
    assert(snow.ms > 25_000 && snow.ms <= 30_000);

    // The Teleport Rock saves this map, refuses it twice, and takes Ada to Bo.
    index = await give(5040000, 3);
    ada.send({ type: 'rock', op: 'list' });
    const none = await ada.read('rocks');
    assert.equal(none.maps.length, 0);
    assert.equal(none.here.allowed, true);
    ada.send({ type: 'rock', op: 'save' });
    const saved = await ada.read('rocks', (r) => r.maps.length === 1);
    assert.equal(saved.maps[0]!.id, ada.field.id);
    ada.send({ type: 'rock', op: 'save' });
    await ada.read('notice', (n) => n.text.startsWith('This map cannot be saved'));
    // Bo leaves for another town; the rock finds him by name.
    const bo2 = runtime.channels[0]!.online.get('bonnie')!;
    bo2.warp(101000000);
    await bo.read('field', (f) => f.id === 101000000);
    ada.send({ type: 'special', uid: index, name: 'Bonnie' });
    await ada.read('field', (f) => f.id === 101000000);
    await until(() => count(5040000) === 2);
    // Then back to the saved map, and the saved map can be forgotten.
    ada.send({ type: 'special', uid: at(5040000), map: saved.maps[0]!.id });
    await ada.read('field', (f) => f.id === saved.maps[0]!.id);
    ada.send({ type: 'rock', op: 'forget', map: saved.maps[0]!.id });
    await ada.read('rocks', (r) => r.maps.length === 0);

    // AP reset moves one point between two stats.
    const { str, dex } = me().c;
    index = await give(5050000);
    // Not below 4: a new character has only 4 STR to give.
    ada.send({ type: 'special', uid: index, add: 'dex', subtract: 'str' });
    await wait(300);
    assert.equal(me().c.str, 4);
    assert.equal(count(5050000), 1);
    ada.send({ type: 'special', uid: index, add: 'str', subtract: 'dex' });
    await until(() => me().c.str === str + 1);
    assert.equal(me().c.dex, dex - 1);
    assert.equal(count(5050000), 0);

    // A sack of mesos opens at once.
    index = await give(5200000);
    const purse = me().c.meso;
    ada.send({ type: 'special', uid: index });
    await until(() => me().c.meso > purse);
    assert.equal(count(5200000), 0);
  },
);
