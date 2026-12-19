import { backup, DatabaseSync } from 'node:sqlite';
import { linkSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadConfig } from './config.ts';

const output = process.argv[2];
if (!output) throw Error('Pass an unused destination file for the backup');
const path = loadConfig().Database;
if (path === ':memory:') throw Error('Backup needs a disk database');
const destination = resolve(output);
const db = new DatabaseSync(path, { readOnly: true });
const dir = mkdtempSync(join(dirname(destination), '.razzle-'));
try {
  const temporary = join(dir, 'snapshot.sqlite');
  await backup(db, temporary);
  const check = new DatabaseSync(temporary, { readOnly: true });
  try {
    if (
      check.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' ||
      check.prepare('PRAGMA foreign_key_check').get()
    )
      throw Error('Snapshot verification failed');
  } finally {
    check.close();
  }
  // Publish only a verified complete snapshot and never clobber an earlier one.
  linkSync(temporary, destination);
  console.info('Verified snapshot saved to ' + destination);
} finally {
  db.close();
  rmSync(dir, { recursive: true });
}
