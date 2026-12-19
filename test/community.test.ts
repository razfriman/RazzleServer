import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import WebSocket from 'ws';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Runtime } from '../src/server/runtime.ts';
import { player, type Of } from './web.ts';

const count = (s: Of<'stats'>, id: number) =>
  s.items.filter((i) => i.id === id && i.slot > 0).reduce((n, i) => n + i.quantity, 0);

test('browser players party, add buddies and trade', { timeout: 20000 }, async (t) => {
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
  // Annie is an administrator, to give herself something to trade.
  const first = await player(host.port, 'Annie', true);
  first.ws.close();
  await once(first.ws, 'close');
  assert(runtime.store.configureAccount('Annie', 0, true));
  const ann = await player(host.port, 'Annie', false);
  await ann.read('stats');
  ann.send({ type: 'admin', op: 'meso', value: 100 });
  ann.send({ type: 'admin', op: 'item', id: 2000000, value: 5 });
  const start = await ann.read('stats', (s) => count(s, 2000000) === 5 && s.meso === 100);
  const bo = await player(host.port, 'Bobby', true);
  const bobby = await bo.read('stats');
  open.push(ann.ws, bo.ws);
  // Both start on the same map, so each sees the other nearby.
  await ann.read('community', (c) => c.nearby.some((m) => m.name === 'Bobby'));

  // A party invitation by name starts a party and reaches Bo.
  ann.send({ type: 'party', op: 'invite', name: 'bobby' });
  await ann.read('notice', (n) => n.text === 'Invited Bobby to your party.');
  await bo.read('community', (c) => c.invite?.from === 'Annie');
  bo.send({ type: 'party', op: 'accept' });
  const party = await ann.read('community', (c) => c.party?.members.length === 2);
  assert.equal(party.party!.leader, ann.id);
  assert(party.party!.members.every((m) => m.online && m.here && m.maxHp));
  bo.send({ type: 'party', op: 'leave' });
  await ann.read('community', (c) => c.party?.members.length === 1);
  ann.send({ type: 'party', op: 'invite', name: 'Nobody' });
  await ann.read('notice', (n) => n.text === 'Nobody is not online.');

  // A buddy request waits for Bo to accept it.
  ann.send({ type: 'buddy', op: 'add', name: 'Bobby' });
  await ann.read('community', (c) => c.buddies.some((b) => b.name === 'Bobby' && b.pending === 'out'));
  await bo.read('community', (c) => c.buddies.some((b) => b.name === 'Annie' && b.pending === 'in'));
  bo.send({ type: 'buddy', op: 'accept', id: ann.id });
  await bo.read('community', (c) => c.buddies.some((b) => b.name === 'Annie' && b.online && !b.pending));

  // Ann trades a stack of her starting potions and some mesos for nothing.
  const potion = start.items.findIndex((i) => i.slot > 0 && i.id === 2000000);
  const id = 2000000;
  const before = count(bobby, id);
  ann.send({ type: 'trade', op: 'invite', id: bo.id });
  await bo.read('community', (c) => c.trade?.state === 'invited' && c.trade.theirs?.name === 'Annie');
  bo.send({ type: 'trade', op: 'accept' });
  await ann.read('community', (c) => c.trade?.state === 'open');
  ann.send({ type: 'trade', op: 'item', index: potion, quantity: 1 });
  ann.send({ type: 'trade', op: 'meso', amount: 1 });
  await bo.read('community', (c) => c.trade?.theirs?.items[0]?.id === id && c.trade.theirs.meso === 1);
  ann.send({ type: 'trade', op: 'confirm' });
  await bo.read('community', (c) => !!c.trade?.theirs?.confirmed);
  bo.send({ type: 'trade', op: 'confirm' });
  await bo.read('stats', (s) => count(s, id) === before + 1 && s.meso === bobby.meso + 1);
  await bo.read('community', (c) => !c.trade);
});
