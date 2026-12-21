import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { Store } from '../src/server/store.ts';
import type { Character, Item } from '../src/game/character.ts';
import { character } from './world.ts';

function file(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'razzle-store-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'game.sqlite');
}
async function open(t: TestContext, path = ':memory:') {
  const store = new Store(path);
  t.after(() => store.close());
  const failures: string[] = [];
  store.failed = (_, e) => failures.push((e as Error).message);
  async function add(name: string) {
    const account = await store.login(name, 'test', true);
    assert(typeof account === 'object');
    const c = character(name, account.id);
    assert(store.create(c));
    return c;
  }
  const saved = (c: Character) => store.list(c.account, 0)[0]!;
  return { store, add, saved, failures };
}
const potion = (uid: number, more: Partial<Item> = {}): Item => ({
  uid,
  id: 2000000,
  slot: 1,
  quantity: 5,
  ...more,
});

test('a character comes back exactly as saved, in the order things were picked up', async (t) => {
  const { store, add, saved, failures } = await open(t);
  const a = await add('Adele');
  a.items.push(
    potion(902),
    potion(901, { slot: 2, cash: true, expires: 5, bonus: { Strength: 2 }, slots: 6, successes: 1 }),
    {
      uid: 900,
      id: 5000000,
      slot: 1,
      quantity: 1,
      pet: { name: 'Kit', level: 2, fullness: 9, closeness: 3 },
    },
  );
  Object.assign(a, { level: 12, job: 100, meso: 77, quests: { 1000: 1 } });
  const vault = { meso: 40, items: [potion(910), potion(905)] };
  store.save(a, vault);
  assert.deepEqual(saved(a), a);
  assert.deepEqual(store.vault(a), vault);
  assert.deepEqual(failures, []);
});

test('an item that changes hands is saved with one owner, whoever is saved first', async (t) => {
  const { store, add, saved, failures } = await open(t);
  const a = await add('Adele'),
    b = await add('Bruno');
  const item = potion(900);
  a.items.push(item);
  store.later(a);
  store.commit();
  a.items.pop();
  b.items.push(item);
  store.later(b);
  store.later(a);
  store.commit();
  const holds = (c: Character) => saved(c).items.some((i) => i.uid === 900);
  assert.deepEqual([holds(a), holds(b)], [false, true]);
  // And into storage, and back out as part of a stack.
  b.items.pop();
  store.save(b, { meso: 0, items: [item] });
  assert.equal(holds(b), false);
  assert.equal(store.vault(b).items[0]!.uid, 900);
  assert.deepEqual(failures, []);
});

test('the database refuses a copy of an item', async (t) => {
  const { store, add, saved, failures } = await open(t);
  const a = await add('Adele'),
    b = await add('Bruno');
  a.items.push(potion(900));
  store.save(a);
  b.items.push(potion(900));
  b.meso = 5;
  store.later(b);
  store.commit();
  store.later(b);
  store.commit();
  assert.deepEqual(
    [saved(a), saved(b)].map((c) => c.items.some((i) => i.uid === 900)),
    [true, false],
  );
  assert.equal(saved(b).meso, 5, 'the rest is saved');
  assert.equal(failures.length, 1, 'and it is reported once');
});

test('one character that cannot be saved does not keep the others from it', async (t) => {
  const { store, add, saved, failures } = await open(t);
  const a = await add('Adele'),
    b = await add('Bruno');
  a.items.push(potion(900));
  store.save(a);
  const moved = a.items.pop()!;
  a.meso = 9;
  b.items.push(moved);
  const broken = await add('Cyril');
  broken.items.push(potion(901, { quantity: -1 }));
  for (const c of [b, broken, a]) store.later(c);
  store.commit();
  assert(failures.length > 0);
  store.commit();
  assert.equal(saved(a).meso, 9);
  assert(saved(b).items.some((i) => i.uid === 900));
  broken.items.pop();
  broken.meso = 3;
  assert.equal(saved(broken).meso, 3, 'and it is saved once it can be');
});

test('changes wait for the next commit, which another thread takes to the database', async (t) => {
  const path = file(t);
  const { store, add } = await open(t, path);
  const a = await add('Adele');
  store.start();
  const other = new DatabaseSync(path, { readOnly: true });
  t.after(() => other.close());
  const level = () => other.prepare('SELECT level FROM characters').get()!.level;
  a.level = 30;
  store.later(a);
  assert.equal(level(), 1);
  store.commit();
  assert.equal(level(), 30);
});

test('a database from before this layout is left alone', (t) => {
  const path = file(t);
  const old = new DatabaseSync(path);
  old.exec('CREATE TABLE accounts(id INTEGER PRIMARY KEY); PRAGMA user_version=8');
  assert.throws(() => new Store(path), /older version.*new file/);
  assert.equal(old.prepare('SELECT count(*) AS n FROM sqlite_schema').get()!.n, 1);
  old.close();
});
