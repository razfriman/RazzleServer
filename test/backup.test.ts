import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/server/store.ts';
import { character } from './world.ts';

test('a verified backup includes committed WAL records and never replaces a previous snapshot', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'razzle-backup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'live.sqlite'),
    snapshot = join(dir, 'save.sqlite'),
    config = join(dir, 'config.json');
  writeFileSync(
    config,
    JSON.stringify({
      RazzleServerConfig: { Database: path, Worlds: [{ Id: 0, Name: 'Test', Channels: 1 }] },
    }),
  );
  const db = new Store(path);
  t.after(() => db.close());
  const account = await db.login('Keeper', 'test', true);
  assert(typeof account !== 'number');
  const c = character('Keeper', account.id);
  assert(db.create(c));
  c.quests[1003] = 4;
  db.saveWallet(c, { points: 25, items: [], wishlist: [1] });
  const run = () =>
    spawnSync(process.execPath, ['src/backup.ts', snapshot], {
      encoding: 'utf8',
      env: { ...process.env, RAZZLE_CONFIG: config },
    });
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  c.quests[1003] = 5;
  db.save(c);
  assert.match(run().stderr, /EEXIST/);
  const restored = new Store(snapshot);
  t.after(() => restored.close());
  assert.equal(restored.list(account.id, 0)[0]?.quests[1003], 4);
  assert.equal(restored.wallet(0, account.id).points, 25);
  assert.equal(db.list(account.id, 0)[0]?.quests[1003], 5);
});
