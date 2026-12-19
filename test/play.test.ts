import assert from 'node:assert/strict';
import { on, once } from 'node:events';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import WebSocket from 'ws';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import type { Command, Event } from '../src/browser/messages.ts';
import { Runtime } from '../src/server/runtime.ts';

type Of<T extends Event['type']> = Event & { type: T };

/** A browser player: sends commands and waits for the events it cares about. */
async function player(port: number, name: string, register: boolean) {
  const origin = 'http://127.0.0.1:' + port;
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/play', { origin });
  const incoming = on(ws, 'message', { signal: AbortSignal.timeout(14000) });
  const send = (cmd: Command) => ws.send(JSON.stringify(cmd));
  async function read<T extends Event['type']>(type: T, match: (e: Of<T>) => boolean = () => true) {
    for (;;) {
      const next = await incoming.next();
      assert(!next.done);
      const msg = JSON.parse(String(next.value[0])) as Event;
      if (msg.type === type && match(msg as Of<T>)) return msg as Of<T>;
      if (msg.type === 'error') assert.fail(msg.text);
    }
  }
  await read('hello');
  send({ type: 'login', name, password: 'testing', register });
  let roster = await read('roster');
  if (!roster.characters.length) {
    send({ type: 'create', name, style: 0, choice: [0, 0, 0, 0, 0, 0, 0, 0], stats: [4, 13, 4, 4] });
    roster = await read('roster');
  }
  send({ type: 'enter', id: roster.characters[0]!.id, channel: 0 });
  const field = await read('field');
  return { ws, send, read, field };
}
const count = (s: Of<'stats'>, id: number) =>
  s.items.filter((i) => i.id === id && i.slot > 0).reduce((n, i) => n + i.quantity, 0);

test(
  'hotkey items, admin tools, NPC text, shops and storage work from the browser',
  { timeout: 20000 },
  async (t) => {
    const runtime = await new Runtime(
      settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
    ).start(true);
    const host = await startBrowser(runtime, 0);
    const open: WebSocket[] = [];
    t.after(async () => {
      for (const ws of open) ws.close();
      await host.close();
      await runtime.close();
    });

    // A player without admin rights cannot use the tools, and a hotkey for an
    // item they do not carry says so.
    const plain = await player(host.port, 'Plain', true);
    open.push(plain.ws);
    plain.send({ type: 'admin', op: 'search', kind: 'mob', query: 'snail' });
    await plain.read('notice', (n) => n.text === 'Only administrators can do that.');
    plain.send({ type: 'use', id: 2000000 });
    await plain.read('notice', (n) => n.text === 'No Red Potion left.');
    plain.send({ type: 'server', key: 'ExperienceRate', value: 50 });
    await plain.read('notice', (n) => n.text === 'Only administrators can do that.');
    // Chat allows one message every 250 ms.
    plain.send({ type: 'chat', text: '!set exp 50' });
    await sleep(300);
    plain.send({ type: 'chat', text: '!rates' });
    await plain.read('notice', (n) => n.text === 'Tespia: EXP 1×, mesos 1×, drops 1×.');

    // Administrators search, spawn, set jobs and behaviours, and warp.
    const first = await player(host.port, 'Keeper', true);
    first.ws.close();
    await once(first.ws, 'close');
    assert(runtime.store.configureAccount('Keeper', 0, true));
    const admin = await player(host.port, 'Keeper', false);
    open.push(admin.ws);
    const { send, read } = admin;
    send({ type: 'admin', op: 'search', kind: 'mob', query: 'snail' });
    const found = await read('search');
    assert.equal(found.results[0]!.name, 'Snail');
    send({ type: 'admin', op: 'spawn', id: found.results[0]!.id, value: 3 });
    await read('notice', (n) => n.text === 'Spawned 3 × Snail.');
    send({ type: 'admin', op: 'job', id: 100 });
    await read('notice', (n) => n.text === 'You are now a Warrior.');
    send({ type: 'admin', op: 'flag', key: 'autoLoot', on: true });
    await read('stats', (s) => s.job === 100 && !!s.admin?.autoLoot);

    // Administrators change world rates and the ticker live; everyone in the world hears.
    send({ type: 'server' });
    assert.equal((await read('settings')).values.ExperienceRate, 1);
    send({ type: 'server', key: 'ExperienceRate', value: 3 });
    await plain.read('notice', (n) => n.text === 'EXP rate is now 3× in Tespia.');
    assert.equal((await read('settings', (v) => v.values.ExperienceRate === 3)).saved, false);
    assert.equal(runtime.config.Worlds[0]!.ExperienceRate, 3);
    send({ type: 'server', key: 'DropRate', value: -1 });
    await read('notice', (n) => n.text === 'Drop rate must be a number from 0 to 1000.');
    send({ type: 'server', key: 'TickerMessage', value: 'Welcome!' });
    assert.equal((await plain.read('ticker')).text, 'Welcome!');
    send({ type: 'chat', text: '!set meso 2x' });
    await plain.read('notice', (n) => n.text === 'Meso rate is now 2× in Tespia.');
    await sleep(300);
    send({ type: 'chat', text: '!set trials maybe' });
    await read('notice', (n) => n.text === 'Job trials must be on or off.');
    send({ type: 'admin', op: 'meso', value: 20000 });
    send({ type: 'admin', op: 'item', id: 2000000, value: 5 });
    await read('stats', (s) => count(s, 2000000) === 5);
    // Hotkeys use items by id, from whichever stack holds them.
    send({ type: 'use', id: 2000000 });
    await read('stats', (s) => count(s, 2000000) === 4);

    // NPC menus arrive as options, with the menu lines lifted out of the text.
    send({ type: 'admin', op: 'warp', id: 100000000 });
    const henesys = await read('field', (f) => f.id === 100000000);
    send({ type: 'npc', id: henesys.npcs.find((n) => n.name === 'Regular Cab')!.id });
    const cab = await read('dialogue');
    assert.equal(cab.text, 'Where would you like to go?');
    assert(cab.options.includes('Ellinia'));
    assert(cab.npc && cab.npc > 0);
    send({ type: 'action', key: 'cancel' });

    // Shops sell several at once and buy back from the bag.
    send({ type: 'admin', op: 'warp', id: 100000102 });
    const store = await read('field', (f) => f.id === 100000102);
    send({ type: 'npc', id: store.npcs[0]!.id });
    const shop = await read('shop');
    const red = shop.offers.find((o) => o.id === 2000000)!;
    assert.equal(red.stack, 100);
    send({ type: 'buy', index: red.index, quantity: 10 });
    const bought = await read('stats', (s) => count(s, 2000000) === 14);
    const stack = bought.items.findIndex((i) => i.id === 2000000 && i.slot > 0);
    assert.equal(bought.items[stack]!.price, 25);
    send({ type: 'sell', index: stack, quantity: 5 });
    const sold = await read('stats', (s) => count(s, 2000000) === 9);
    assert.equal(sold.meso, bought.meso + 125);
    send({ type: 'action', key: 'cancel' });

    // Storage keeps items and mesos for a fee.
    send({ type: 'admin', op: 'warp', id: 103000000 });
    const kerning = await read('field', (f) => f.id === 103000000);
    send({ type: 'npc', id: kerning.npcs.find((n) => n.name === 'Mr. Hong')!.id });
    const vault = await read('storage');
    assert.deepEqual([vault.items.length, vault.slots], [0, 16]);
    const now = await read('stats');
    send({
      type: 'vault',
      op: 'put',
      index: now.items.findIndex((i) => i.id === 2000000 && i.slot > 0),
      quantity: 3,
    });
    const kept = await read('storage', (v) => v.items.length === 1);
    assert.deepEqual([kept.items[0]!.id, kept.items[0]!.quantity], [2000000, 3]);
    send({ type: 'vault', op: 'meso', amount: -500 });
    await read('storage', (v) => v.meso === 500);
    send({ type: 'vault', op: 'take', index: 0 });
    await read('storage', (v) => v.items.length === 0);
    await read('stats', (s) => count(s, 2000000) === 9);
  },
);
