import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { startBrowser } from '../src/browser/host.ts';
import { command } from '../src/browser/messages.ts';
import { settings } from '../src/config.ts';
import { bagSize, maxMeso, newUid } from '../src/game/character.ts';
import { grant } from '../src/game/inventory.ts';
import { deliver, inbox } from '../src/game/mail.ts';
import { Runtime } from '../src/server/runtime.ts';
import { prepare } from '../src/server/schema.ts';
import { Store } from '../src/server/store.ts';
import { player } from './web.ts';
import { data, world } from './world.ts';

test('v9 item migration preserves old character and vault holdings and the single-owner rule', () => {
  const db = new DatabaseSync(':memory:');
  try {
    prepare(db);
    db.exec(`DROP TABLE items; DROP TABLE parcels;
      CREATE TABLE items(id INTEGER PRIMARY KEY,uid INTEGER UNIQUE,character INTEGER,vault INTEGER,wallet INTEGER,listing INTEGER,item INTEGER,slot INTEGER,quantity INTEGER,more TEXT) STRICT;
      CREATE INDEX items_character ON items(character);
      CREATE INDEX items_vault ON items(vault);
      CREATE INDEX items_wallet ON items(wallet);
      CREATE INDEX items_listing ON items(listing);
      INSERT INTO accounts(id,name,salt,digest,created,seen) VALUES(1,'Ada',X'',X'',0,0);
      INSERT INTO characters VALUES(1,1,0,'Ada',1,0,'{}');
      INSERT INTO vaults VALUES(1,1,0,0);
      INSERT INTO items VALUES(1,65,1,NULL,NULL,NULL,2000000,1,6,'{}'),(2,66,NULL,1,NULL,NULL,1302000,1,1,'{"slots":7}');`);
    prepare(db);
    prepare(db);
    assert.deepEqual(
      db
        .prepare('SELECT * FROM items ORDER BY id')
        .all()
        .map((i) => [i.uid, i.character, i.vault, i.quantity, i.more]),
      [
        [65, 1, null, 6, '{}'],
        [66, null, 1, 1, '{"slots":7}'],
      ],
    );
    assert.throws(() => db.exec('UPDATE items SET vault=1 WHERE uid=65'), /CHECK/);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    db.close();
  }
});

test('a parcel survives reopening, blocks deletion and can be returned once with its original gear', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'razzle-mail-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'test.sqlite');
  const { add, store } = await world(t, path);
  const a = await add('Adalyn'),
    b = await add('Bonnie');
  a.c.meso = 600;
  assert(grant(a.c, data, 1302000, 1));
  const sword = a.c.items.find((i) => i.id === 1302000 && i.slot > 0)!;
  sword.slots = 3;
  sword.successes = 4;
  store.save(a.c);
  const draft = {
    op: 'send' as const,
    seal: inbox(a).seal,
    to: 'bonnie',
    note: 'Good luck!',
    meso: 500,
    attachment: { uid: sword.uid, quantity: 1 },
  };
  assert.equal(deliver(a, draft), undefined);
  assert.match(deliver(a, draft)!, /out of date/);
  const second = new Store(path);
  try {
    assert(!second.savedCharacter(a.c.id)!.items.some((i) => i.uid === sword.uid));
    assert.equal(second.savedCharacter(a.c.id)!.meso, 100);
    const [m] = second.inbox(b.c.id);
    assert(m);
    assert.equal(m.note, 'Good luck!');
    assert.deepEqual(m.item, sword);
    assert(!second.delete(b.c.account, 0, b.c.id));
    assert(!second.collectMail(a.c, m.id));
  } finally {
    second.close();
  }
  const id = inbox(b).mail[0]!.id;
  assert.equal(deliver(b, { op: 'return', id }), undefined);
  assert.equal(inbox(a).mail[0]?.returned, true);
  assert.equal(inbox(a).mail[0]?.note, '');
  assert(deliver(a, { op: 'return', id }));
  assert(deliver(a, { op: 'recall', id }));
  assert(deliver(b, { op: 'claim', id }));
  assert.equal(deliver(a, { op: 'claim', id }), undefined);
  assert.deepEqual(
    a.c.items.find((i) => i.uid === sword.uid),
    sword,
  );
  assert.equal(a.c.meso, 600);
  assert.equal(store.mailCount(a.c.id), 0);
});

test('recall, full bags, meso overflow and wrong recipients cannot duplicate or destroy a delivery', async (t) => {
  let now = 1000;
  const { add, store } = await world(t, ':memory:', () => now);
  const a = await add('Adalyn'),
    b = await add('Bonnie'),
    c = await add('Charlie');
  a.c.meso = 300;
  assert(grant(a.c, data, 4000000, 8));
  const uid = a.c.items.find((i) => i.id === 4000000)!.uid;
  const send = () =>
    deliver(a, {
      op: 'send',
      seal: inbox(a).seal,
      to: b.c.name,
      meso: 100,
      note: '',
      attachment: { uid, quantity: 3 },
    });
  assert.equal(send(), undefined);
  const id = inbox(a).outbox[0]!.id;
  assert.equal(inbox(a).outbox[0]!.name, b.c.name);
  assert.equal(a.c.items.find((i) => i.uid === uid)!.quantity, 5);
  assert.notEqual(store.inbox(b.c.id)[0]!.item?.uid, uid);
  assert(deliver(c, { op: 'claim', id }));
  assert(deliver(c, { op: 'recall', id }));
  b.c.meso = maxMeso;
  assert.match(deliver(b, { op: 'claim', id })!, /mesos/);
  b.c.meso = 0;
  for (let slot = 1; slot <= bagSize; slot++)
    b.c.items.push({ id: 4000001, slot, quantity: 1, uid: newUid() });
  assert.match(deliver(b, { op: 'claim', id })!, /bag/);
  assert.equal(b.c.meso, 0);
  assert.equal(deliver(a, { op: 'recall', id }), undefined);
  assert(deliver(b, { op: 'claim', id }));
  assert.equal(a.c.meso, 300);
  assert.equal(a.c.items.find((i) => i.uid === uid)!.quantity, 8);
  now += 2000;
  assert.equal(send(), undefined);
  const other = inbox(b).mail[0]!.id;
  assert.notEqual(id, other);
  b.c.items.pop();
  assert.equal(deliver(b, { op: 'claim', id: other }), undefined);
  assert(deliver(a, { op: 'recall', id: other }));
  assert.equal(b.c.meso, 100);
  assert.equal(b.c.items.find((i) => i.id === 4000000)?.quantity, 3);
});

test('mail enforces mutes, recipient and inventory checks and bounded pending messages', async (t) => {
  let now = 1000;
  const { add } = await world(t, ':memory:', () => now);
  const a = await add('Adalyn'),
    b = await add('Bonnie');
  const send = (to: string, uid?: number) => {
    now += 2000;
    return deliver(a, {
      op: 'send',
      seal: inbox(a).seal,
      to,
      note: 'Meet in town',
      meso: 0,
      attachment: uid ? { uid, quantity: 1 } : undefined,
    });
  };
  assert(send('Adalyn'));
  assert(send('Unknown'));
  a.mutedUntil = Infinity;
  assert.match(send('Bonnie')!, /muted/);
  a.mutedUntil = 0;
  assert(grant(a.c, data, 5000000, 1));
  assert(send('Bonnie', a.c.items.find((i) => i.pet)!.uid));
  assert(send('Bonnie', a.c.items.find((i) => i.slot < 0)!.uid));
  assert(send('Bonnie', newUid()));
  for (let i = 0; i < 4; i++) assert.equal(send('Bonnie'), undefined);
  assert(send('Bonnie'));
  assert.equal(inbox(b).mail.length, 4);
  const id = inbox(b).mail[0]!.id;
  assert.equal(deliver(b, { op: 'claim', id }), undefined);
  assert.equal(send('Bonnie'), undefined);
  for (const bad of [
    { meso: -10 },
    { note: 'X'.repeat(170) },
    { attachment: { uid: 1, quantity: 0 } },
  ]) {
    assert(
      !command.safeParse({
        type: 'mail',
        request: { op: 'send', seal: 1, to: 'Bonnie', meso: 0, note: 'test', ...bad },
      }).success,
    );
  }
});

test(
  'browser sends a message and mesos to an offline character, then collects once',
  { timeout: 25000 },
  async (t) => {
    const runtime = new Runtime(
      settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
    ).start();
    const host = await startBrowser(runtime, 0);
    const a = await player(host.port, 'Adalyn', true);
    let b = await player(host.port, 'Bonnie', true);
    t.after(async () => {
      a.ws.close();
      b.ws.close();
      await host.close();
      runtime.close();
    });
    const online = runtime.channels[0]!.online;
    const before = online.get('bonnie')!.c.meso;
    b.ws.close();
    for (let i = 0; i < 40 && online.has('bonnie'); i++) await new Promise((r) => setTimeout(r, 50));
    assert(!online.has('bonnie'));
    online.get('adalyn')!.c.meso = 50;
    a.send({ type: 'mail', request: { op: 'open' } });
    const seal = (await a.read('mail')).seal;
    a.send({
      type: 'mail',
      request: { op: 'send', seal, to: 'Bonnie', note: 'A little help', meso: 50 },
    });
    assert((await a.read('mail')).sent);
    b = await player(host.port, 'Bonnie', false);
    b.send({ type: 'mail', request: { op: 'open' } });
    const letter = (await b.read('mail')).mail[0]!;
    assert.equal(letter.note, 'A little help');
    b.send({ type: 'mail', request: { op: 'claim', id: letter.id } });
    assert.deepEqual((await b.read('mail')).mail, []);
    b.send({ type: 'mail', request: { op: 'claim', id: letter.id } });
    assert((await b.read('mail')).error);
    assert.equal(online.get('bonnie')!.c.meso, before + 50);
  },
);
