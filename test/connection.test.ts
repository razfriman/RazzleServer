import assert from 'node:assert/strict';
import { once } from 'node:events';
import { get, type IncomingMessage } from 'node:http';
import test, { type TestContext } from 'node:test';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Runtime } from '../src/server/runtime.ts';
import { connect, player } from './web.ts';

async function serve(t: TestContext, options: object = {}) {
  const runtime = await new Runtime(
    settings.parse({
      Database: ':memory:',
      Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }],
      ...options,
    }),
  ).start();
  const host = await startBrowser(runtime, 0);
  t.after(async () => {
    await host.close();
    await runtime.close();
  });
  const online = () => runtime.channels.reduce((n, c) => n + c.online.size, 0);
  return { runtime, port: host.port, online };
}
async function until(what: () => boolean) {
  for (const end = Date.now() + 5000; !what();) {
    assert(Date.now() < end, 'timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}

test('a lost connection picks up the same game with its ticket', { timeout: 20000 }, async (t) => {
  const { port, online } = await serve(t);
  const hero = await player(port, 'Dropped', true);
  const friend = await player(port, 'Watcher', true);
  t.after(() => friend.ws.close());
  hero.send({ type: 'walk', dir: 1, n: 1 });
  const ticket = hero.ticket();
  hero.ws.terminate();
  await once(hero.ws, 'close');
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(online(), 2);

  const wrong = connect(port);
  t.after(() => wrong.ws.close());
  await wrong.read('hello');
  wrong.send({ type: 'resume', ticket: 'x'.repeat(32) });
  await wrong.read('expired');

  const back = connect(port);
  t.after(() => back.ws.close());
  await back.read('hello');
  back.send({ type: 'resume', ticket });
  const renewed = await back.read('ticket');
  assert.notEqual(renewed.ticket, ticket);
  assert.equal((await back.read('field')).self, hero.id);
  const frame = await back.read('frame');
  assert(frame.players.some((p) => p.id === hero.id && p.name === 'Dropped'));
  back.send({ type: 'chat', text: 'I am back' });
  assert.equal((await friend.read('chat', (c) => c.text === 'I am back')).id, hero.id);

  // A ticket works once: the one before is worth nothing now.
  wrong.send({ type: 'resume', ticket });
  await wrong.read('expired');
});

test(
  'a game left waiting ends in time, or when its owner signs in anew',
  { timeout: 20000 },
  async (t) => {
    const { port, online } = await serve(t, { ReconnectSeconds: 1 });
    const hero = await player(port, 'Dropped', true);
    hero.ws.terminate();
    await once(hero.ws, 'close');
    const again = connect(port);
    await again.read('hello');
    again.send({ type: 'login', name: 'Dropped', password: 'testing', register: false });
    const roster = await again.read('roster');
    assert.equal(online(), 0);
    again.send({ type: 'enter', id: roster.characters[0]!.id, channel: 0 });
    await again.read('field');
    again.ws.terminate();
    await once(again.ws, 'close');
    await until(() => online() === 1);
    await until(() => online() === 0);
    // Leaving on purpose ends the game at once.
    const last = await player(port, 'Dropped', false);
    last.ws.close();
    await once(last.ws, 'close');
    await until(() => online() === 0);
  },
);

test('an account cannot be guessed at over many connections', { timeout: 20000 }, async (t) => {
  const { port } = await serve(t);
  const owner = await player(port, 'Guarded', true);
  owner.ws.close();
  await once(owner.ws, 'close');
  const attempt = async (password: string) => {
    const c = connect(port);
    await c.read('hello');
    c.send({ type: 'login', name: 'Guarded', password, register: false });
    const { text } = await c.read('error');
    c.ws.close();
    return text;
  };
  for (let i = 0; i < 10; i++) assert.match(await attempt('wrong' + i), /Check your account/);
  assert.match(await attempt('testing'), /Too many failed sign-ins/);
});

test('page files are compressed, tagged and not sent twice', async (t) => {
  const { port } = await serve(t);
  const ask = async (path: string, headers: Record<string, string> = {}) => {
    const [res] = (await once(get({ port, path, headers }), 'response')) as [IncomingMessage];
    const chunks: Buffer[] = [];
    for await (const chunk of res) chunks.push(chunk as Buffer);
    return { status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) };
  };
  const plain = await ask('/style.css');
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal(plain.headers['cache-control'], 'no-cache');
  const br = await ask('/style.css', { 'accept-encoding': 'gzip, deflate, br' });
  assert.equal(br.headers['content-encoding'], 'br');
  assert(br.body.length < plain.body.length / 3);
  assert.deepEqual(brotliDecompressSync(br.body), plain.body);
  const gz = await ask('/style.css', { 'accept-encoding': 'gzip, br;q=0' });
  assert.deepEqual(gunzipSync(gz.body), plain.body);
  const kept = await ask('/style.css', { 'if-none-match': plain.headers.etag! });
  assert.deepEqual([kept.status, kept.body.length], [304, 0]);
  const picture = await ask('/valley.webp', { 'accept-encoding': 'br' });
  assert.equal(picture.headers['content-encoding'], undefined);
  assert.match(picture.headers['cache-control']!, /max-age=86400/);
});
