import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import test from 'node:test';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Runtime } from '../src/server/runtime.ts';
import { Limiter, Visitors } from '../src/server/visitors.ts';
import { player } from './web.ts';

test('a limiter allows a burst, then a steady flow', () => {
  let now = 0;
  const limiter = new Limiter(3, 1, () => now);
  assert.deepEqual(
    [1, 2, 3, 4].map(() => limiter.take('ann')),
    [true, true, true, false],
  );
  assert(limiter.take('bob'));
  assert.equal(limiter.wait('ann'), 1);
  now = 1000;
  assert(limiter.take('ann'));
  assert(!limiter.take('ann'));
  limiter.forget('ann');
  assert(limiter.take('ann'));
});

test('a visitor is who the trusted proxy says, and nobody else is believed', () => {
  const visitors = new Visitors(['127.0.0.0/8', '::1/128', '172.16.0.0/12']);
  const from = (remoteAddress: string, headers: Record<string, string> = {}) =>
    visitors.of({ socket: { remoteAddress }, headers } as unknown as IncomingMessage);
  assert.deepEqual(from('127.0.0.1', { host: 'localhost:3000' }), { key: '127.0.0.1', local: true });
  // A tunnel on this machine is not this machine playing.
  assert(!from('127.0.0.1', { host: 'play.example.com' }).local);
  const tunnel = { 'x-forwarded-for': '1.2.3.4, 203.0.113.9', host: 'localhost' };
  assert.deepEqual(from('::ffff:172.18.0.3', tunnel), { key: '203.0.113.9', local: false });
  assert.equal(from('172.18.0.3', { 'cf-connecting-ip': '203.0.113.7' }).key, '203.0.113.7');
  assert.equal(from('198.51.100.2', tunnel).key, '198.51.100.2');
  assert.equal(from('172.18.0.3', { 'x-forwarded-for': 'nonsense' }).key, '172.18.0.3');
  // A household shares its /64.
  assert.equal(from('2001:db8:1:2::5').key, from('2001:db8:1:2:aaaa::9').key);
  assert.notEqual(from('2001:db8:1:2::5').key, from('2001:db8:1:3::5').key);
});

test('signing in again takes the account over; a failed command changes nothing', async (t) => {
  const quiet = t.mock.method(console, 'error', () => {});
  const runtime = new Runtime(
    settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
  ).start();
  const host = await startBrowser(runtime, 0);
  t.after(async () => {
    await host.close();
    await runtime.close();
  });
  const first = await player(host.port, 'Mover', true);
  const online = () => runtime.channels[0]!.online.get('mover')!;
  online().money(500);
  const again = await player(host.port, 'Mover', false);
  t.after(() => again.ws.close());
  assert.match((await first.read('kicked')).text, /somewhere else/);
  assert.equal(online().c.meso, 500);

  // A command that breaks half way is undone, and the game goes on.
  const p = online();
  const { c } = p;
  const items = structuredClone(c.items);
  const { drop } = p.field;
  p.field.drop = () => {
    throw Error('broken');
  };
  again.send({ type: 'dropMeso', amount: 100 });
  await again.read('error', (e) => /nothing was changed/.test(e.text));
  p.field.drop = drop;
  assert.equal(online().c, c);
  assert.deepEqual([c.meso, c.items], [500, items]);
  assert(quiet.mock.callCount() > 0);
  again.send({ type: 'chat', text: 'still here' });
  await again.read('chat');

  // A map that breaks is skipped; the others carry on.
  const channel = runtime.channels[0]!;
  p.field.tick = () => {
    throw Error('broken');
  };
  const failures = runtime.metrics.failures;
  channel.tick(Date.now());
  assert.equal(runtime.metrics.failures, failures + 1);
});
