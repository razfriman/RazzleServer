import test from 'node:test';
import assert from 'node:assert/strict';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Runtime } from '../src/server/runtime.ts';
import { player } from './web.ts';
import type { Destination, Inspection } from '../src/server/inspector.ts';

test('search, compare and support a character without flushing reads or overwriting a newer change', async (t) => {
  const runtime = new Runtime(
    settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
  ).start();
  const host = await startBrowser(runtime, 0);
  const client = await player(host.port, 'Inspector1', true);
  t.after(async () => {
    client.ws.terminate();
    await host.close();
    runtime.close();
  });
  const base = 'http://127.0.0.1:' + host.port;
  let cookie = '';
  async function request(path: string, body?: unknown, expected = 200) {
    const res = await fetch(base + '/admin/api' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Cookie: cookie, Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const next = res.headers.get('set-cookie');
    if (next) cookie = next.split(';')[0]!;
    assert.equal(res.status, expected, path);
    return res.json();
  }
  const path = '/inspect/player/' + client.id;
  await request(path, undefined, 401);
  await request('/inspect/search?q=guide', undefined, 401);
  const store = runtime.store;
  await store.login('Supervisor', 'testing', true);
  store.configureAccount('Supervisor', 0, true);
  await request('/login', { name: 'Supervisor', password: 'testing' });
  const hits = async (q: string) =>
    (await request('/inspect/search?q=' + encodeURIComponent(q))) as Destination[];
  assert((await hits('inspe')).some((d) => d.kind === 'Player' && d.name === 'Inspector1'));
  assert((await hits('account:super')).some((d) => d.name === 'Supervisor'));
  assert.deepEqual(await hits('account:%'), []);
  assert.equal((await hits('item:2000000'))[0]?.href, '#inspect/item/2000000');
  assert.equal((await hits('map:100000000'))[0]?.href, '#world?map=100000000');
  assert.equal((await hits('script:levelUP'))[0]?.href, '#inspect/script/levelUP');
  await request('/inspect/item/2000000');
  await request('/inspect/script/levelUP');
  await request('/inspect/monster/100100');
  await request('/inspect/player/9999999', undefined, 404);

  const p = runtime.channels[0]!.online.get('inspector1')!;
  const saved = store.savedCharacter(p.c.id)!;
  p.c.meso++;
  const read = async () => (await request(path)) as Inspection;
  const first = await read();
  assert.equal(first.saved.meso, saved.meso);
  assert.equal(first.live!.character.meso, saved.meso + 1);
  const grant = {
    revision: first.live!.revision,
    reason: 'Support ticket 51',
    action: 'grant',
    item: 2000000,
    amount: 2,
  };
  await request(path, { ...grant, reason: '  ' }, 400);
  await request(path, { ...grant, item: 9999999 }, 409);
  await request(path, { ...grant, amount: 2000 }, 400);
  await request(path, { ...grant, action: 'rescue', map: 1 }, 400);
  p.shop = [];
  await request(path, grant, 409);
  p.shop = undefined;
  await request(path, grant);
  await request(path, grant, 409);
  const second = await read();
  const item = second.live!.character.items.find((i) => i.id === 2000000)!;
  assert.equal(item.quantity, 2);
  assert.equal(second.saved.items.find((i) => i.uid === item.uid)?.quantity, 2);
  assert.match(store.auditLog(1)[0]!.detail, /Inspector1.*2000000.*Support ticket 51/);
  const remove = {
    action: 'remove',
    uid: item.uid,
    amount: 1,
    revision: second.live!.revision,
    reason: 'Reconciliation',
  };
  await request(path, { ...remove, uid: p.c.items.find((i) => i.slot < 0)!.uid }, 409);
  await request(path, remove);
  assert.equal(p.c.items.find((i) => i.uid === item.uid)?.quantity, 1);
  const quest = [...runtime.data.quests.keys()].find((id) => id > 0 && !Object.hasOwn(p.c.quests, id))!;
  await request(path, {
    action: 'quest',
    quest,
    state: 1,
    reason: 'Recover quest',
    revision: (await read()).live!.revision,
  });
  assert.equal(store.savedCharacter(client.id)?.quests[quest], 0);
  assert.equal(p.c.quests[quest], 0);
  const edited = await read();
  assert.deepEqual(
    edited.timeline.map((e) => e.action),
    ['support quest', 'support remove', 'support grant'],
  );
  assert.equal(edited.timeline[0]?.restore, 'Not started');
  const undo = async (audit: number, expected: number) =>
    request(
      path,
      {
        action: 'restore',
        audit,
        reason: 'Ticket 51 · reverse quest edit',
        revision: (await read()).live!.revision,
      },
      expected,
    );
  await undo(edited.timeline[1]!.id, 409); // Cannot replay an inventory correction.
  p.c.quests[quest] = 4;
  (p.c.questKills ??= {})[quest] = { 100100: 3 };
  await undo(edited.timeline[0]!.id, 409); // Later progress wins.
  await request(path, {
    action: 'quest',
    quest,
    state: 0,
    reason: 'Review quest',
    revision: (await read()).live!.revision,
  });
  const reset = await read();
  assert.equal(reset.timeline[0]?.restore, 'Active');
  assert.equal(reset.timeline[1]?.restore, null);
  const priorItems = structuredClone(p.c.items);
  await undo(reset.timeline[0]!.id, 200);
  assert.equal(p.c.quests[quest], 4);
  assert.deepEqual(store.savedCharacter(client.id)?.questKills?.[quest], { 100100: 3 });
  assert.deepEqual(p.c.items, priorItems);
  await undo(reset.timeline[0]!.id, 409);
  assert.equal((await read()).timeline[0]?.action, 'support restore');
  await request(path, {
    action: 'message',
    message: 'Welcome back',
    reason: 'Contact',
    revision: (await read()).live!.revision,
  });
  assert.equal(
    (await client.read('notice', (m) => m.text === '[Support] Welcome back')).text,
    '[Support] Welcome back',
  );
  p.warp(100000000);
  await request(path, { action: 'rescue', reason: 'Stuck', revision: (await read()).live!.revision });
  assert.equal(p.c.map, runtime.config.DefaultMapId);
  p.leave();
  assert.equal((await read()).live, null);
  await request(path, grant, 409);
});
