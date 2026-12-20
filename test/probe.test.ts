import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import WebSocket from 'ws';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Runtime } from '../src/server/runtime.ts';

async function serve(enabled: boolean) {
  const runtime = await new Runtime(
    settings.parse({
      Database: ':memory:',
      EnableProbe: enabled,
      Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }],
    }),
  ).start();
  const host = await startBrowser(runtime, 0);
  return { runtime, host, base: `http://127.0.0.1:${host.port}` };
}

/** A stand-in for a page's probe: answers state with a canned field, acts by echoing. */
async function fakePage(port: number, id: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/probe`, { origin: `http://127.0.0.1:${port}` });
  await once(ws, 'open');
  ws.send(JSON.stringify({ type: 'hello', id, headless: true }));
  const [welcome] = await once(ws, 'message');
  const given = (JSON.parse(String(welcome)) as { id: string }).id;
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw)) as { type: string; req: number; op: string; args: unknown };
    if (msg.type !== 'call') return;
    const value =
      msg.op === 'state'
        ? { id: given, field: { map: 100000000 }, ui: { log: [] }, only: msg.args }
        : msg.op === 'act'
          ? (msg.args as { actions: unknown[] }).actions.map((a) => ({ did: a }))
          : null;
    ws.send(
      msg.op === 'shot'
        ? JSON.stringify({ type: 'reply', req: msg.req, ok: false, error: 'No canvas here' })
        : JSON.stringify({ type: 'reply', req: msg.req, ok: true, value }),
    );
  });
  ws.send(
    JSON.stringify({ type: 'summary', summary: { screen: 'game', name: 'Fake', map: 100000000 } }),
  );
  return { ws, id: given };
}

test('the probe is off unless enabled', async (t) => {
  const { runtime, host, base } = await serve(false);
  t.after(async () => {
    await host.close();
    await runtime.close();
  });
  assert.equal((await fetch(base + '/debug/status')).status, 404);
  assert.equal((await fetch(base + '/debug')).status, 404);
});

test(
  'the probe reaches pages: list, state, actions, errors and proxies',
  { timeout: 15000 },
  async (t) => {
    const { runtime, host, base } = await serve(true);
    const page = await fakePage(host.port, 'fake');
    t.after(async () => {
      page.ws.close();
      await host.close();
      await runtime.close();
    });
    assert.deepEqual(await (await fetch(base + '/debug/status')).json(), { probe: true });
    // Through a proxy on this machine the request still comes from loopback, but is refused.
    assert.equal(
      (await fetch(base + '/debug', { headers: { 'X-Forwarded-For': '203.0.113.9' } })).status,
      403,
    );
    assert.equal(page.id, 'fake');
    // The list shows the page's own summary.
    await new Promise((r) => setTimeout(r, 50));
    const list = (await (await fetch(base + '/debug')).json()) as {
      clients: { id: string; name?: string }[];
    };
    assert.deepEqual(
      list.clients.map((c) => [c.id, c.name]),
      [['fake', 'Fake']],
    );
    // State, and only parts of it.
    const state = (await (await fetch(base + '/debug/fake?only=field')).json()) as {
      field: { map: number };
      only: { only: string[] };
    };
    assert.equal(state.field.map, 100000000);
    assert.deepEqual(state.only.only, ['field']);
    // One action, a list, or { actions }: each comes back as a list of results.
    const post = async (body: unknown) =>
      (await fetch(base + '/debug/fake', { method: 'POST', body: JSON.stringify(body) })).json();
    assert.deepEqual(await post({ chat: 'hi' }), [{ did: { chat: 'hi' } }]);
    assert.deepEqual(await post([{ key: 'KeyX' }, { wait: 1 }]), [
      { did: { key: 'KeyX' } },
      { did: { wait: 1 } },
    ]);
    assert.deepEqual(await post({ actions: [{ wait: 2 }] }), [{ did: { wait: 2 } }]);
    // Every page at once.
    assert.deepEqual(
      await (await fetch(base + '/debug/all', { method: 'POST', body: '{"wait":3}' })).json(),
      { fake: [{ did: { wait: 3 } }] },
    );
    // A page's failure comes back as an error, and unknown pages are named as such.
    const shot = await fetch(base + '/debug/fake/screenshot');
    assert.equal(shot.status, 400);
    assert.match(((await shot.json()) as { error: string }).error, /No canvas/);
    assert.equal((await fetch(base + '/debug/nobody')).status, 404);
    // The server's own view of a character answers only for characters online.
    assert.equal((await fetch(base + '/debug/server/nobody')).status, 404);
    // A second page asking for a taken name gets a fresh one.
    const twin = await fakePage(host.port, 'fake');
    t.after(() => twin.ws.close());
    assert.notEqual(twin.id, 'fake');
  },
);
