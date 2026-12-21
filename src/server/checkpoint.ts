// A thread that moves what was saved from the write-ahead log into the
// database, every few seconds. That waits for the disk, so the game's own
// thread must not do it.
import { DatabaseSync } from 'node:sqlite';
import { workerData } from 'node:worker_threads';

const db = new DatabaseSync(workerData as string);
db.exec('PRAGMA busy_timeout=2000');
// Passive: it never makes the game wait for a lock.
const checkpoint = db.prepare('PRAGMA wal_checkpoint(PASSIVE)');
setInterval(() => checkpoint.get(), 5000);
