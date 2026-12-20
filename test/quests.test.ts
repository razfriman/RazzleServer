import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { journal, onKill } from '../src/game/quests.ts';
import { canFinish, finishQuest, held, startQuest, wantsItem } from '../src/game/questbook.ts';
import { rollLoot, type LootTable } from '../src/game/loot.ts';
import { Store } from '../src/server/store.ts';
import type { Player } from '../src/game/player.ts';
import { character, converse, data, talk, world } from './world.ts';

const give = (p: Player, id: number, n: number) => assert(p.give(id, n), 'give ' + id);

test('v55 quests come from the client with their NPCs, needs, rewards and words', () => {
  assert(data.quests.size > 800);
  const mirror = data.quests.get(1000)!;
  assert.equal(mirror.name, "Borrowing Sera's Mirror");
  assert.equal(mirror.check[0].npc, 2101);
  assert.equal(mirror.check[1].npc, 2100);
  assert.equal(mirror.act[1].next, 1001);
  assert(mirror.say[0].pages.length >= 2 && mirror.say[0].yes?.length);
  const blood = data.quests.get(2005)!;
  assert.deepEqual(blood.check[1].items, [[4000008, 40]]);
  assert.deepEqual(blood.check[0].quests, [[2004, 2]]);
});

test('a quest starts and finishes by talking to its NPCs, and the next one follows', async (t) => {
  const { add } = await world(t);
  const p = await add('Seeker');
  p.warp(2);
  talk(p, 2101);
  const said = converse(p, /Sera's Mirror/);
  assert(
    said.some((s) => s.includes('mirror')),
    'Heena asks for the mirror',
  );
  assert.notEqual(p.c.quests[1000], undefined);
  let log = journal(p);
  const active = log.active.find((q) => q.id === 1000)!;
  assert.equal(active.npc, data.names.Npcs[2100]);
  assert.equal(active.ready, true);

  p.warp(3);
  assert.equal(journal(p).marks[2100], 'ready');
  talk(p, 2100);
  converse(p, /Sera's Mirror/);
  assert.equal(p.c.quests[1000], undefined);
  assert(p.c.completed[1000]);
  // Finishing starts the quest that follows, here taking the mirror back to Heena.
  assert.notEqual(p.c.quests[1001], undefined);
  log = journal(p);
  assert(log.active.some((q) => q.id === 1001));
  assert.equal(log.done, 1);
});

test('quests count kills, take what they asked for and give their prizes', async (t) => {
  const { add } = await world(t);
  const p = await add('Hunter');
  p.c.level = 40;
  p.c.job = 100;
  // Arcon's Blood: 40 Charms of the Undead for the bottle, then the next part starts.
  const blood = data.quests.get(2005)!;
  p.c.completed[2004] = Date.now();
  assert(startQuest(p, blood));
  assert(!canFinish(p, blood));
  give(p, 4000008, 40);
  assert(canFinish(p, blood));
  assert(finishQuest(p, blood));
  assert.equal(held(p.c, 4000008), 0);
  assert.notEqual(p.c.quests[2006], undefined);

  // A monster quest: each kill counts until the goal, and the journal shows it.
  const hunt = [...data.quests.values()].find(
    (q) => q.check[1].mobs?.length === 1 && !q.check[1].items?.length && !q.check[0].script,
  )!;
  const [mob, need] = hunt.check[1].mobs![0]!;
  p.c.quests[hunt.id] = 0;
  for (let i = 0; i < need + 3; i++) onKill(p, mob);
  const goal = journal(p).active.find((q) => q.id === hunt.id)!.goals[0]!;
  assert.deepEqual([goal.have, goal.need], [need, need]);
  assert(canFinish(p, hunt));

  // Blackbull's house: the warrior picks one of the warrior scrolls.
  const house = data.quests.get(2001)!;
  p.c.quests[2001] = 0;
  for (const [id, n] of house.check[1].items!) give(p, id, n);
  const picks = house.act[1].items!.filter((i) => i.prop === -1 && i.job === 2);
  const meso = p.c.meso;
  assert(finishQuest(p, house, 1));
  assert.equal(held(p.c, picks[1]!.id), 1);
  assert.equal(held(p.c, picks[0]!.id), 0);
  assert.equal(p.c.meso, meso + house.act[1].meso!);
  for (const [id] of house.check[1].items!) assert.equal(held(p.c, id), 0);
});

test('quest-only drops fall just for players who still need them', async (t) => {
  const { add } = await world(t);
  const p = await add('Looter');
  const table: LootTable = new Map([
    [100100, [{ item: 4031005, denominator: 1, min: 1, max: 1, quest: 2006 }]],
  ]);
  const roll = () =>
    rollLoot(
      table,
      100100,
      1,
      1,
      () => 0,
      (q, i) => wantsItem(p, q, i),
    );
  assert.deepEqual(roll(), []);
  p.c.quests[2006] = 0;
  assert.deepEqual(
    roll().map((d) => d.item),
    [4031005],
  );
});

test('the old hand-written quests are forgotten when a save is upgraded', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'razzle-quests-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'game.sqlite');
  let store = new Store(path);
  const account = await store.login('Veteran', 'test', true);
  assert(typeof account === 'object');
  const c = character('Veteran', account.id);
  c.quests = { 1001: 3, 2005: 0 };
  c.completed = { 1003: 1, 1000: 1 };
  store.create(c);
  store.close();
  const db = new DatabaseSync(path);
  db.exec('PRAGMA user_version=6');
  db.close();
  store = new Store(path);
  const row = new DatabaseSync(path).prepare('SELECT state FROM characters').get()!;
  const saved = JSON.parse(String(row.state)) as { quests: object; completed: object };
  assert.deepEqual(saved.quests, { 2005: 0 });
  assert.deepEqual(saved.completed, { 1000: 1 });
  store.close();
});

test('Cash Shop points become NX, ten to the old point, when a save is upgraded', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'razzle-nx-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'game.sqlite');
  let store = new Store(path);
  const account = await store.login('Spender', 'test', true);
  assert(typeof account === 'object');
  const c = character('Spender', account.id);
  store.create(c);
  store.saveWallet(c, { points: 37, items: [], wishlist: [] });
  store.close();
  const db = new DatabaseSync(path);
  db.exec('PRAGMA user_version=7');
  db.close();
  store = new Store(path);
  assert.equal(store.wallet(c.world, account.id).points, 370);
  store.close();
});
