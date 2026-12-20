import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import WebSocket from 'ws';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Motion } from '../src/browser/physics.ts';
import { Runtime } from '../src/server/runtime.ts';
import { connect, player } from './web.ts';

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
  'browser players share authentication, chat, fields and persisted progress',
  { timeout: 12000 },
  async (t) => {
    const runtime = await new Runtime(
      settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
    ).start();
    const host = await startBrowser(runtime, 0);
    const origin = 'http://127.0.0.1:' + host.port;
    const url = 'ws://127.0.0.1:' + host.port + '/play';
    const others: WebSocket[] = [];
    t.after(async () => {
      for (const ws of others) ws.close();
      await host.close();
      await runtime.close();
    });
    assert.match(await (await fetch(origin)).text(), /RazzleServer/);
    assert.equal((await fetch(origin + '/Data/appsettings.json')).status, 404);
    const potion = await (await fetch(origin + '/item/2000000.json')).json();
    assert.equal(potion.name, 'Red Potion');
    assert.deepEqual(potion.effects, ['Recovers 50 HP']);
    const sword = await (await fetch(origin + '/item/1302000.json')).json();
    assert.equal(sword.kind, 'One-handed sword');
    assert.deepEqual(sword.stats, [['Weapon attack', 17]]);
    assert.equal((await fetch(origin + '/item/999.json')).status, 404);
    const denied = new WebSocket(url, { origin: 'https://example.com' });
    await assert.rejects(once(denied, 'open'), /403/);
    const { ws: client, send, read } = connect(host.port, 9500);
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
    // A second sign-in to the same account is refused while the first plays.
    const twice = connect(host.port, 9500);
    others.push(twice.ws);
    await twice.read('hello');
    twice.send({ type: 'login', name: 'Online', password: 'testing', register: false });
    assert.equal((await twice.read('error')).text, 'Account already in use.');
    const friend = await player(host.port, 'Friend', true, 9500);
    others.push(friend.ws);
    send({ type: 'chat', text: 'hello from the first' });
    const heard = await friend.read('chat', (c) => c.text === 'hello from the first');
    assert.equal(heard.name, 'WebHero');
    friend.send({ type: 'chat', text: 'hello from the second' });
    assert.equal((await read('chat', (c) => c.text === 'hello from the second')).name, 'Friend');
    send({ type: 'action', key: 'talk' });
    assert.deepEqual((await read('dialogue')).options, ['No', 'Yes']);
    send({ type: 'reply', answer: 1 });
    assert.equal((await read('dialogue')).options[0], 'Travel');
    send({ type: 'reply', answer: 0 });
    const i = (await read('dialogue')).options.indexOf('Training grounds');
    assert(i >= 0);
    send({ type: 'reply', answer: i });
    assert.equal((await read('field')).id, 40000);
    // Monsters roam their platform, so walk to the nearest one on your level,
    // face it and swing until a blow lands.
    let damage = 0;
    for (const end = Date.now() + 15000; !damage && Date.now() < end;) {
      const frame = await read('frame');
      const me = frame.players.find((p) => p.id === id)!;
      const mob = frame.mobs
        .filter((m) => Math.abs(m.y - me.y) < 60)
        .sort((a, b) => Math.abs(a.x - me.x) - Math.abs(b.x - me.x))[0];
      // None on this ledge yet: keep walking right to drop to the monsters.
      if (!mob) {
        send({ type: 'walk', dir: 1 });
        continue;
      }
      const dir = mob.x < me.x ? -1 : 1;
      if (Math.abs(mob.x - me.x) > 50) {
        send({ type: 'walk', dir });
        continue;
      }
      // A tap toward the monster turns to face it.
      send({ type: 'walk', dir });
      send({ type: 'walk', dir: 0 });
      send({ type: 'action', key: 'attack' });
      damage = (await read('strike')).targets[0]?.damage ?? 0;
    }
    assert(damage > 0);
    send({ type: 'roster' });
    await read('roster');
    const saved = runtime.store.list(1, 0)[0]!;
    assert.equal(saved.map, 40000);
    assert.equal(saved.items.find((i) => i.id === 2000000)?.quantity, 5);
    client.close();
    await once(client, 'close');
    twice.send({ type: 'login', name: 'Online', password: 'testing', register: false });
    assert.equal((await twice.read('roster')).characters[0]!.name, 'WebHero');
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
