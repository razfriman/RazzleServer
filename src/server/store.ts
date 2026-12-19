import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { Character, Storage } from '../game/character.ts';

export interface Account {
  id: number;
  name: string;
  gender: number;
  admin: number;
}
type Credentials = Account & { salt: Uint8Array; digest: Uint8Array };
function hash(password: string, salt: Uint8Array) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, (err, key) => (err ? reject(err) : resolve(key))),
  );
}

export class Store {
  private db: DatabaseSync;
  private pending = 0;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=2000;
    CREATE TABLE IF NOT EXISTS accounts(
     id INTEGER PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE,
     salt BLOB NOT NULL, digest BLOB NOT NULL,
     gender INTEGER NOT NULL DEFAULT 0 CHECK(gender IN (0,1)),
     admin INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE IF NOT EXISTS characters(
     id INTEGER PRIMARY KEY AUTOINCREMENT, account INTEGER NOT NULL REFERENCES accounts(id),
     world INTEGER NOT NULL, name TEXT NOT NULL COLLATE NOCASE, state TEXT NOT NULL,
     UNIQUE(world,name)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS roster ON characters(account,world);
    CREATE TABLE IF NOT EXISTS reports(
     id INTEGER PRIMARY KEY, author INTEGER NOT NULL, target INTEGER NOT NULL,
     type INTEGER NOT NULL, description TEXT NOT NULL, created INTEGER NOT NULL DEFAULT (unixepoch())
    ) STRICT;
    CREATE TABLE IF NOT EXISTS vaults(
     account INTEGER NOT NULL REFERENCES accounts(id), world INTEGER NOT NULL, state TEXT NOT NULL,
     PRIMARY KEY(account,world)
    ) STRICT;
    `);
  }
  async login(name: string, password: string, register: boolean): Promise<Account | 4 | 5 | 7> {
    if (!/^[a-z0-9_]{3,16}$/i.test(name) || !password) return 5;
    if (this.pending >= 16) return 7;
    this.pending++;
    try {
      const record = this.db.prepare('SELECT * FROM accounts WHERE name=?').get(name) as
        Credentials | undefined;
      if (!record && !register) return 5;
      const salt = record?.salt ?? randomBytes(16);
      const digest = await hash(password, salt);
      if (record) {
        if (!timingSafeEqual(digest, record.digest)) return 4;
        const { id, gender, admin } = record;
        return { id, name: record.name, gender, admin };
      }
      const result = this.db
        .prepare('INSERT INTO accounts(name,salt,digest) VALUES(?,?,?) ON CONFLICT DO NOTHING')
        .run(name, salt, digest);
      if (!result.changes) return 7;
      return { id: Number(result.lastInsertRowid), name, gender: 0, admin: 0 };
    } finally {
      this.pending--;
    }
  }
  taken(name: string, world: number) {
    return !!this.db.prepare('SELECT 1 FROM characters WHERE name=? AND world=?').get(name, world);
  }
  list(account: number, world: number): Character[] {
    return this.db
      .prepare('SELECT id,state FROM characters WHERE account=? AND world=? ORDER BY id')
      .all(account, world)
      .map((row) => ({ rocks: [], ...JSON.parse(String(row.state)), id: Number(row.id) }));
  }
  create(c: Character) {
    const result = this.db
      .prepare(
        `INSERT INTO characters(account,world,name,state)
    SELECT ?,?,?,? WHERE (SELECT count(*) FROM characters WHERE account=? AND world=?)<3
    ON CONFLICT DO NOTHING`,
      )
      .run(c.account, c.world, c.name, JSON.stringify(c), c.account, c.world);
    if (!result.changes) return false;
    c.id = Number(result.lastInsertRowid);
    return true;
  }
  delete(account: number, world: number, id: number) {
    return !!this.db
      .prepare('DELETE FROM characters WHERE account=? AND world=? AND id=?')
      .run(account, world, id).changes;
  }
  vault(c: Character): Storage {
    const row = this.db
      .prepare('SELECT state FROM vaults WHERE account=? AND world=?')
      .get(c.account, c.world);
    return row ? JSON.parse(String(row.state)) : { meso: 0, items: [] };
  }
  saveTrade(a: Character, b: Character) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.save(a);
      this.save(b);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  save(c: Character, storage?: Storage) {
    if (storage) this.db.exec('BEGIN IMMEDIATE');
    try {
      const updated = this.db
        .prepare('UPDATE characters SET state=? WHERE account=? AND world=? AND id=?')
        .run(JSON.stringify(c), c.account, c.world, c.id);
      if (!updated.changes) throw Error('Missing character');
      if (storage) {
        this.db
          .prepare(
            'INSERT INTO vaults VALUES(?,?,?) ON CONFLICT(account,world) DO UPDATE SET state=excluded.state',
          )
          .run(c.account, c.world, JSON.stringify(storage));
        this.db.exec('COMMIT');
      }
    } catch (e) {
      if (storage) this.db.exec('ROLLBACK');
      throw e;
    }
  }
  report(author: number, target: number, type: number, description: string) {
    this.db
      .prepare('INSERT INTO reports(author,target,type,description) VALUES(?,?,?,?)')
      .run(author, target, type, description);
  }
  configureAccount(name: string, gender: number, admin: boolean) {
    return !!this.db
      .prepare('UPDATE accounts SET gender=?,admin=? WHERE name=?')
      .run(gender, +admin, name).changes;
  }
  close() {
    this.db.close();
  }
}
