import assert from 'node:assert/strict';
import test from 'node:test';
import { Reports } from '../src/browser/reports.ts';
import type { Event, Report } from '../src/browser/messages.ts';
import { Ledger } from '../src/client/wire.ts';

test('a report goes out whole once, then only as what changed, and the page has the same one', () => {
  const reports = new Reports(),
    ledger = new Ledger();
  let sent = '';
  const send = (report: object) => {
    const encoded = reports.encode(report as Report);
    sent = encoded ?? '';
    if (encoded) assert.deepEqual(ledger.read(JSON.parse(encoded) as Event), report);
  };
  const item = (uid: number, quantity = 1) => ({ uid, id: 2000000, slot: uid, quantity });
  const base = { type: 'stats', hp: 50, name: 'Ada', items: [item(1), item(2), item(3)] };
  send(base);
  assert.equal(sent, JSON.stringify(base));
  send({ ...base });
  assert.equal(sent, '', 'nothing changed, nothing sent');
  send({ ...base, hp: 40 });
  assert.equal(sent, '{"type":"changes","of":"stats","set":{"hp":40}}');
  // One item used, one gone and one new: the others are not sent again.
  send({ ...base, hp: 40, items: [item(1), item(2, 5), item(4)] });
  assert.match(sent, /"lists":\{"items":\{"set":\[\{"uid":2,[^\]]*"uid":4[^\]]*\],"gone":\[3\]\}\}/);
  assert.doesNotMatch(sent, /"uid":1,/);
  // A new order, an empty list, a field that comes and goes, and a list without ids.
  send({ ...base, items: [item(4), item(1)] });
  send({ ...base, items: [] });
  send({ ...base, items: [item(1)], admin: { godMode: true } });
  send({ ...base, items: [item(1)], notes: ['a', 'b'] });
  assert.match(sent, /"gone":\["admin"\]/);
  // Two things with one id cannot be told apart, so the list goes whole.
  send({ ...base, items: [item(1), item(1, 2)] });
  // Reports don't mix, and a new connection starts again.
  send({ type: 'quests', active: [], done: 0 });
  reports.reset();
  send(base);
  assert.equal(sent, JSON.stringify(base));
});
