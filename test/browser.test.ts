import assert from 'node:assert/strict';
import { on, once } from 'node:events';
import test from 'node:test';
import WebSocket from 'ws';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import type { Command, Event } from '../src/browser/messages.ts';
import { Motion } from '../src/browser/physics.ts';
import { In, Out } from '../src/protocol/opcodes.ts';
import { Writer } from '../src/protocol/packet.ts';
import { Runtime } from '../src/server/runtime.ts';
import { Client } from './client.ts';

test('movement lands on sloped footholds, jumps through platforms and drops down', () => {
  const m = new Motion(
    [
      { x: 0, y: 80, x2: 200, y2: 80, id: 1 },
      { x: 0, y: 120, x2: 200, y2: 220, id: 2 },
    ],
    { x: 40, y: 100 },
  );
  assert.equal(m.y, 140);
  // A client jump rises about 77 pixels: enough to pass through a platform 60 above.
  m.jump(false);
  let peak = m.y;
  for (let i = 0; i < 40; i++) {
    m.step(1 / 30);
    peak = Math.min(peak, m.y);
  }
  assert.ok(Math.abs(140 - peak - 77) < 4, String(140 - peak));
  assert.equal(m.floor, 1);
  m.jump(true);
  for (let i = 0; i < 24; i++) m.step(1 / 30);
  assert.equal(m.floor, 2);
  m.dir = 1;
  for (let i = 0; i < 60; i++) m.step(1 / 30);
  assert.equal(m.x, 200);
  assert.equal(m.y, 220);
});

test(
  'web and v40 clients share authentication, chat, fields and persisted progress',
  { timeout: 12000 },
  async (t) => {
    const runtime = await new Runtime(
      settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
    ).start(true);
    const host = await startBrowser(runtime, 0);
    const origin = 'http://127.0.0.1:' + host.port;
    const url = 'ws://127.0.0.1:' + host.port + '/play';
    const tcp: Client[] = [];
    t.after(async () => {
      for (const c of tcp) c.close();
      await host.close();
      await runtime.close();
    });
    assert.match(await (await fetch(origin)).text(), /RazzleServer/);
    assert.equal((await fetch(origin + '/Data/appsettings.json')).status, 404);
    const denied = new WebSocket(url, { origin: 'https://example.com' });
    await assert.rejects(once(denied, 'open'), /403/);
    const client = new WebSocket(url, { origin });
    const incoming = on(client, 'message', { signal: AbortSignal.timeout(9500) });
    function send(cmd: Command) {
      client.send(JSON.stringify(cmd));
    }
    async function read<T extends Event['type']>(type: T) {
      for (;;) {
        const next = await incoming.next();
        assert(!next.done);
        const msg = JSON.parse(String(next.value[0])) as Event;
        if (msg.type === type) return msg as Extract<Event, { type: T }> & Event;
        if (msg.type === 'error') assert.fail(msg.text);
      }
    }
    assert.equal((await read('hello')).world, 'Tespia');
    send({ type: 'login', name: 'Online', password: 'testing', register: true });
    assert.equal((await read('roster')).characters.length, 0);
    send({
      type: 'create',
      name: 'BadRoll',
      style: 0,
      choice: [0, 0, 0, 0, 0, 0, 0, 0],
      stats: [13, 13, 4, 4],
    });
    assert.equal(
      ((await read('error')) as { text: string }).text,
      'That name is unavailable or the roster is full.',
    );
    send({ type: 'create', name: 'BadPick', style: 0, choice: [31, 0, 0, 0, 0, 0, 0, 0] });
    assert.equal(((await read('error')) as { text: string }).text, 'That look is unavailable.');
    send({
      type: 'create',
      name: 'WebHero',
      style: 0,
      choice: [1, 1, 0, 0, 1, 0, 0, 0],
      stats: [4, 13, 4, 4],
    });
    const roster = await read('roster');
    const id = roster.characters[0]!.id;
    assert.deepEqual(roster.characters[0]!.stats, [4, 13, 4, 4]);
    assert.equal(Object.keys(roster.options).length, 8);
    send({ type: 'enter', id: id + 1, channel: 0 });
    await read('error');
    send({ type: 'enter', id, channel: 0 });
    assert.equal((await read('field')).self, id);
    const login = await Client.open(runtime.endpoints[0]!.port);
    tcp.push(login);
    assert.equal(await login.login('Online'), 7);
    await login.register('Native');
    const other = await login.create('Native');
    const game = await Client.open(await login.select(other));
    tcp.push(game);
    await game.load(other);
    send({ type: 'chat', text: 'hello from the browser' });
    const text = await game.read(Out.RemotePlayerChat, true);
    assert.equal(text.i32(), id);
    text.skip(1);
    assert.equal(text.string(), 'hello from the browser');
    assert.equal((await read('chat')).name, 'WebHero');
    game.send(new Writer(In.PlayerChat).string('hello from TCP'));
    assert.equal((await read('chat')).text, 'hello from TCP');
    send({ type: 'action', key: 'talk' });
    assert.deepEqual((await read('dialogue')).options, ['No', 'Yes']);
    send({ type: 'reply', answer: 1 });
    assert.equal((await read('dialogue')).options[0], 'Travel');
    send({ type: 'reply', answer: 0 });
    const i = (await read('dialogue')).options.indexOf('Training grounds');
    assert(i >= 0);
    send({ type: 'reply', answer: i });
    assert.equal((await read('field')).id, 40000);
    send({ type: 'walk', dir: 1 });
    while ((await read('frame')).players.find((p) => p.id === id)!.x < 385) {}
    send({ type: 'walk', dir: 0 });
    send({ type: 'action', key: 'attack' });
    const attack = await read('strike');
    assert(attack.damage && attack.damage > 0);
    send({ type: 'roster' });
    await read('roster');
    const saved = runtime.store.list(1, 0)[0]!;
    assert.equal(saved.map, 40000);
    assert.equal(saved.items.find((i) => i.id === 2000000)?.quantity, 5);
    client.close();
    await once(client, 'close');
    const again = await Client.open(runtime.endpoints[0]!.port);
    tcp.push(again);
    assert.equal(await again.login('Online'), 0);
  },
);

test('stair risers are walls: walking stops, jumping climbs each step to the top', () => {
  const lines = [
    { x: 0, x2: 90, y: 395, y2: 395, id: 1 },
    { x: 90, x2: 180, y: 335, y2: 335, id: 2 },
    { x: 90, x2: 180, y: -205, y2: -205, id: 3 },
    { x: 180, x2: 270, y: 275, y2: 275, id: 4 },
  ];
  const risers = [
    { x: 90, y1: 335, y2: 395 },
    { x: 180, y1: 275, y2: 335 },
  ];
  const m = new Motion(lines, { x: 0, y: 395 }, [], risers);
  m.dir = 1;
  for (let i = 0; i < 32; i++) m.step(1 / 30);
  assert.equal(m.floor, 1);
  assert.equal(Math.floor(m.x), 89);
  for (let i = 0; i < 2 && (m.floor as number) !== 4; i++) {
    m.jump(false);
    for (let j = 0; j < 30; j++) m.step(1 / 30);
  }
  assert.equal(m.floor, 4);
  assert.equal(m.y, 275);
  // Walking back off the top falls down the steps.
  m.dir = -1;
  for (let i = 0; i < 90; i++) m.step(1 / 30);
  assert.equal(m.floor, 1);
});
