import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { Wallet } from '../game/shop.ts';
import type { Character, Storage } from '../game/character.ts';

export interface Account {
  id: number;
  name: string;
  gender: number;
  admin: number;
  /** Until when, in epoch milliseconds, the account may not chat. */
  muted: number;
}
/** Why an account may not sign in, and until when (epoch ms; Infinity for good). */
export interface Banned {
  until: number;
  reason: string;
}
export interface AuditEntry {
  id: number;
  at: number;
  actor: string;
  action: string;
  detail: string;
}
/** An account as the admin portal lists it. */
export interface AccountRow {
  id: number;
  name: string;
  admin: number;
  gender: number;
  /** Ban end in epoch ms; 0 when not banned, Infinity for good. */
  banned: number;
  banReason: string;
  muted: number;
  /** When the account was made and last signed in, in epoch ms (0 if unknown). */
  created: number;
  seen: number;
  characters: number;
}
/** A character's headline stats, for the admin portal. */
export interface CharacterRow {
  id: number;
  world: number;
  name: string;
  level: number;
  job: number;
  map: number;
  meso: number;
  fame: number;
}
export interface ReportEntry {
  id: number;
  at: number;
  author: string;
  target: string;
  type: number;
  description: string;
}
/** Bans with no end are stored as this many milliseconds. */
const forever = 8.64e15;
type Credentials = Account & {
  salt: Uint8Array;
  digest: Uint8Array;
  banned: number;
  ban_reason: string;
};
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
    const version = Number(this.db.prepare('PRAGMA user_version').get()?.user_version);
    if (version > 4) {
      this.db.close();
      throw Error('Database schema is newer than this server');
    }
    this.db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=2000;
    BEGIN IMMEDIATE;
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
    CREATE TABLE IF NOT EXISTS buddies(
      sender INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
      recipient INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
      accepted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(sender,recipient), CHECK(sender<>recipient)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS fame(
      giver INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
      recipient INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
      at INTEGER NOT NULL, PRIMARY KEY(giver,recipient)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS wallets(
     account INTEGER NOT NULL REFERENCES accounts(id), world INTEGER NOT NULL,state TEXT NOT NULL,PRIMARY KEY(account,world)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS asset_seen(
     path TEXT PRIMARY KEY, hits INTEGER NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS audit(
     id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL,
     action TEXT NOT NULL, detail TEXT NOT NULL
    ) STRICT;
    COMMIT;
    `);
    // Version 3 adds bans, mutes and resolved reports to older databases.
    const has = (table: string, column: string) =>
      (this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some(
        (c) => c.name === column,
      );
    for (const [table, column, type] of [
      ['accounts', 'banned', 'INTEGER NOT NULL DEFAULT 0'],
      ['accounts', 'ban_reason', "TEXT NOT NULL DEFAULT ''"],
      ['accounts', 'muted', 'INTEGER NOT NULL DEFAULT 0'],
      ['reports', 'resolved', 'INTEGER NOT NULL DEFAULT 0'],
      // Version 4: when an account was made and last signed in, for the admin portal.
      ['accounts', 'created', 'INTEGER NOT NULL DEFAULT 0'],
      ['accounts', 'seen', 'INTEGER NOT NULL DEFAULT 0'],
    ] as const)
      if (!has(table, column)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    this.db.exec('PRAGMA user_version=4');
  }
  /** Record an administrator's action. */
  audit(actor: string, action: string, detail: string) {
    this.db
      .prepare('INSERT INTO audit(at,actor,action,detail) VALUES(?,?,?,?)')
      .run(Date.now(), actor, action, detail.slice(0, 300));
  }
  auditLog(limit = 60) {
    return this.auditPage({ limit });
  }
  /** A page of the audit log, newest first: entries older than before, matching a search. */
  auditPage({
    limit = 60,
    before = 0,
    search = '',
  }: {
    limit?: number;
    before?: number;
    search?: string;
  }) {
    const like = '%' + search.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    return this.db
      .prepare(
        `SELECT id,at,actor,action,detail FROM audit
         WHERE (?=0 OR id<?) AND (?='' OR actor LIKE ? ESCAPE '\\' OR action LIKE ? ESCAPE '\\' OR detail LIKE ? ESCAPE '\\')
         ORDER BY id DESC LIMIT ?`,
      )
      .all(
        before,
        before,
        search,
        like,
        like,
        like,
        Math.min(Math.max(limit, 1), 200),
      ) as unknown as AuditEntry[];
  }
  /** Accounts whose name, or one of whose characters' names, contains the search. */
  accounts({
    search = '',
    offset = 0,
    limit = 50,
  }: {
    search?: string;
    offset?: number;
    limit?: number;
  }) {
    const like = '%' + search.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    const where = `WHERE ?='' OR a.name LIKE ? ESCAPE '\\' OR a.id IN (SELECT account FROM characters WHERE name LIKE ? ESCAPE '\\')`;
    const total = Number(
      this.db.prepare(`SELECT count(*) AS n FROM accounts a ${where}`).get(search, like, like)?.n,
    );
    const rows = this.db
      .prepare(
        `SELECT a.id,a.name,a.admin,a.gender,a.banned,a.ban_reason AS banReason,a.muted,a.created,a.seen,
         (SELECT count(*) FROM characters c WHERE c.account=a.id) AS characters
         FROM accounts a ${where} ORDER BY a.id LIMIT ? OFFSET ?`,
      )
      .all(
        search,
        like,
        like,
        Math.min(Math.max(limit, 1), 200),
        Math.max(offset, 0),
      ) as unknown as AccountRow[];
    for (const row of rows) row.banned = row.banned >= forever ? Infinity : row.banned;
    return { total, rows };
  }
  account(id: number) {
    const row = this.db
      .prepare(
        `SELECT a.id,a.name,a.admin,a.gender,a.banned,a.ban_reason AS banReason,a.muted,a.created,a.seen,
         (SELECT count(*) FROM characters c WHERE c.account=a.id) AS characters
         FROM accounts a WHERE a.id=?`,
      )
      .get(id) as AccountRow | undefined;
    if (row) row.banned = row.banned >= forever ? Infinity : row.banned;
    return row;
  }
  /** Every character on an account, in every world. */
  characters(account: number): CharacterRow[] {
    return this.db
      .prepare('SELECT id,world,name,state FROM characters WHERE account=? ORDER BY world,id')
      .all(account)
      .map((row) => {
        const c = JSON.parse(String(row.state)) as Character;
        return {
          id: Number(row.id),
          world: Number(row.world),
          name: String(row.name),
          level: c.level,
          job: c.job,
          map: c.map,
          meso: c.meso,
          fame: c.fame,
        };
      });
  }
  /** How many accounts and characters there are, and how many accounts are administrators. */
  counts() {
    const row = this.db
      .prepare(
        `SELECT (SELECT count(*) FROM accounts) AS accounts, (SELECT count(*) FROM accounts WHERE admin<>0) AS admins,
         (SELECT count(*) FROM characters) AS characters, (SELECT count(*) FROM reports WHERE resolved=0) AS reports,
         (SELECT count(*) FROM accounts WHERE banned>?) AS banned`,
      )
      .get(Date.now()) as Record<string, number>;
    return {
      accounts: Number(row.accounts),
      admins: Number(row.admins),
      characters: Number(row.characters),
      reports: Number(row.reports),
      banned: Number(row.banned),
    };
  }
  /** Every client asset a player has been shown, with how often. */
  assetsSeen() {
    const out = new Map<string, number>();
    for (const row of this.db.prepare('SELECT path,hits FROM asset_seen').all())
      out.set(String(row.path), Number(row.hits));
    return out;
  }
  recordAssetsSeen(batch: [path: string, hits: number][], now: number) {
    const add = this.db.prepare(
      'INSERT INTO asset_seen(path,hits,first,last) VALUES(?,?,?,?) ON CONFLICT(path) DO UPDATE SET hits=hits+excluded.hits,last=excluded.last',
    );
    this.db.exec('BEGIN');
    try {
      for (const [path, hits] of batch) add.run(path, hits, now, now);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  setAdmin(account: number, admin: boolean) {
    return !!this.db.prepare('UPDATE accounts SET admin=? WHERE id=?').run(+admin, account).changes;
  }
  async setPassword(account: number, password: string) {
    const salt = randomBytes(16);
    const digest = await hash(password, salt);
    return !!this.db.prepare('UPDATE accounts SET salt=?,digest=? WHERE id=?').run(salt, digest, account)
      .changes;
  }
  /** The account behind a character name in a world. */
  owner(world: number, name: string) {
    return this.db
      .prepare(
        'SELECT a.id,a.name,c.name AS character FROM characters c JOIN accounts a ON a.id=c.account WHERE c.world=? AND c.name=?',
      )
      .get(world, name) as { id: number; name: string; character: string } | undefined;
  }
  /** Why and until when an account is banned, if it is. */
  banned(name: string): Banned | undefined {
    const row = this.db.prepare('SELECT banned,ban_reason FROM accounts WHERE name=?').get(name) as
      { banned: number; ban_reason: string } | undefined;
    if (!row || row.banned <= Date.now()) return;
    return { until: row.banned >= forever ? Infinity : row.banned, reason: row.ban_reason };
  }
  /** Ban an account until a time (epoch ms), or lift the ban with 0. */
  ban(account: number, until: number, reason = '') {
    return !!this.db
      .prepare('UPDATE accounts SET banned=?,ban_reason=? WHERE id=?')
      .run(Math.min(until, forever), reason.slice(0, 120), account).changes;
  }
  mute(account: number, until: number) {
    return !!this.db.prepare('UPDATE accounts SET muted=? WHERE id=?').run(until, account).changes;
  }
  reports(limit = 40) {
    return this.db
      .prepare(
        `SELECT r.id,r.created*1000 AS at,a.name AS author,t.name AS target,r.type,r.description
         FROM reports r LEFT JOIN characters a ON a.id=r.author LEFT JOIN characters t ON t.id=r.target
         WHERE r.resolved=0 ORDER BY r.id DESC LIMIT ?`,
      )
      .all(limit) as unknown as ReportEntry[];
  }
  resolve(report: number) {
    return !!this.db.prepare('UPDATE reports SET resolved=1 WHERE id=?').run(report).changes;
  }
  wallet(world: number, account: number): Wallet {
    const row = this.db
      .prepare('SELECT state FROM wallets WHERE account=? AND world=?')
      .get(account, world);
    return row ? JSON.parse(String(row.state)) : { points: 0, items: [], wishlist: [] };
  }
  saveWallet(c: Character, wallet: Wallet, gift?: { account: number; wallet: Wallet }) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.save(c);
      const put = this.db.prepare(
        'INSERT INTO wallets VALUES(?,?,?) ON CONFLICT(account,world) DO UPDATE SET state=excluded.state',
      );
      put.run(c.account, c.world, JSON.stringify(wallet));
      if (gift) put.run(gift.account, c.world, JSON.stringify(gift.wallet));
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  identity(world: number, name: string) {
    return this.db
      .prepare('SELECT id,name,account FROM characters WHERE world=? AND name=?')
      .get(world, name) as { id: number; name: string; account: number } | undefined;
  }
  contacts(id: number) {
    return this.db
      .prepare(
        `SELECT c.name,c.id,b.accepted,b.sender FROM buddies b JOIN characters c
      ON c.id=CASE WHEN b.sender=? THEN b.recipient ELSE b.sender END
      WHERE b.sender=? OR b.recipient=?`,
      )
      .all(id, id, id) as { name: string; id: number; accepted: number; sender: number }[];
  }
  buddy(id: number, other: number, action: number) {
    if (id === other) return false;
    if (action === 3)
      return !!this.db
        .prepare('DELETE FROM buddies WHERE (sender=? AND recipient=?) OR (sender=? AND recipient=?)')
        .run(id, other, other, id).changes;
    if (action === 2)
      return !!this.db
        .prepare('UPDATE buddies SET accepted=1 WHERE sender=? AND recipient=? AND accepted=0')
        .run(other, id).changes;
    if (
      action !== 1 ||
      this.contacts(id).length >= 20 ||
      this.contacts(other).length >= 20 ||
      this.contacts(id).some((x) => x.id === other)
    )
      return false;
    return !!this.db.prepare('INSERT INTO buddies(sender,recipient) VALUES (?,?)').run(id, other)
      .changes;
  }
  fame(giver: number, c: Character, delta: number, now: number) {
    const day = 86400000;
    if (this.db.prepare('SELECT 1 FROM fame WHERE giver=? AND at>?').get(giver, now - day)) return 3;
    if (
      this.db
        .prepare('SELECT 1 FROM fame WHERE giver=? AND recipient=? AND at>?')
        .get(giver, c.id, now - 30 * day)
    )
      return 4;
    const next = Math.min(30000, Math.max(-30000, c.fame + delta));
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT OR REPLACE INTO fame VALUES (?,?,?)').run(giver, c.id, now);
      this.save({ ...c, fame: next });
      this.db.exec('COMMIT');
      c.fame = next;
      return 0;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  async login(name: string, password: string, register: boolean): Promise<Account | 3 | 4 | 5 | 7> {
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
        const { id, gender, admin, banned, muted } = record;
        if (banned > Date.now()) return 3;
        this.db.prepare('UPDATE accounts SET seen=? WHERE id=?').run(Date.now(), id);
        return { id, name: record.name, gender, admin, muted };
      }
      const now = Date.now();
      const result = this.db
        .prepare(
          'INSERT INTO accounts(name,salt,digest,created,seen) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING',
        )
        .run(name, salt, digest, now, now);
      if (!result.changes) return 7;
      return { id: Number(result.lastInsertRowid), name, gender: 0, admin: 0, muted: 0 };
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
      .map((row) => {
        const c: Character = {
          quests: {},
          completed: {},
          rocks: [],
          ...JSON.parse(String(row.state)),
          id: Number(row.id),
        };
        // A snapshot may have been taken while a temporary maximum was in effect.
        c.hp = Math.min(c.hp, c.maxHp);
        c.mp = Math.min(c.mp, c.maxMp);
        return c;
      });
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
