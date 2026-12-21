import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { Wallet } from '../game/shop.ts';
import type { Character, Item, Storage } from '../game/character.ts';
import { fromV40 } from '../client/cashitems.ts';

export interface Account {
  id: number;
  name: string;
  gender: number;
  admin: number;
  /** Until when, in epoch milliseconds, the account may not chat. */
  muted: number;
  /** Made by this very sign-in. */
  fresh?: true;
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
export interface GuildMemberRow {
  id: number;
  name: string;
  rank: number;
  joined: number;
  level: number;
  job: number;
}
export interface GuildRow {
  id: number;
  name: string;
  leader: number;
  notice: string;
  capacity: number;
  points: number;
  /** The emblem as JSON, or empty for none. */
  emblem: string;
  /** The five rank titles as JSON. */
  titles: string;
  created: number;
  members: GuildMemberRow[];
}
export interface GuildThreadRow {
  id: number;
  author: number;
  authorName: string;
  title: string;
  notice: number;
  icon: number;
  created: number;
  edited: number;
  replies: number;
}
export interface GuildPostRow extends Omit<GuildThreadRow, 'replies'> {
  parent: number | null;
  body: string;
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

/** An item on the Trading Post. */
export interface Listing {
  id: number;
  seller: number;
  sellerName: string;
  item: Item;
  name: string;
  price: number;
  created: number;
  expires: number;
  /** Open for sale; sold, with mesos to collect; returned, to take back; or done. */
  status: 'open' | 'sold' | 'returned' | 'done';
  buyerName: string;
  proceeds: number;
}
export class Store {
  private db: DatabaseSync;
  /** Statements already compiled, by their SQL, which is a small fixed set. */
  private statements = new Map<string, StatementSync>();
  private pending = 0;
  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    const version = Number(this.db.prepare('PRAGMA user_version').get()?.user_version);
    if (version > 8) {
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
    CREATE TABLE IF NOT EXISTS guilds(
     id INTEGER PRIMARY KEY, world INTEGER NOT NULL, name TEXT NOT NULL COLLATE NOCASE,
     leader INTEGER NOT NULL, notice TEXT NOT NULL DEFAULT '', capacity INTEGER NOT NULL DEFAULT 10,
     points INTEGER NOT NULL DEFAULT 0, emblem TEXT NOT NULL DEFAULT '', titles TEXT NOT NULL,
     created INTEGER NOT NULL, UNIQUE(world,name)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS guild_members(
     character INTEGER PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
     guild INTEGER NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
     rank INTEGER NOT NULL, joined INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS guild_roster ON guild_members(guild);
    CREATE TABLE IF NOT EXISTS guild_posts(
     id INTEGER PRIMARY KEY, guild INTEGER NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
     parent INTEGER REFERENCES guild_posts(id) ON DELETE CASCADE,
     author INTEGER NOT NULL, author_name TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
     notice INTEGER NOT NULL DEFAULT 0, icon INTEGER NOT NULL DEFAULT 0,
     created INTEGER NOT NULL, edited INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX IF NOT EXISTS guild_board ON guild_posts(guild,parent,id);
    CREATE TABLE IF NOT EXISTS market(
     id INTEGER PRIMARY KEY, world INTEGER NOT NULL,
     seller INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE, seller_name TEXT NOT NULL,
     item INTEGER NOT NULL, name TEXT NOT NULL COLLATE NOCASE, tab INTEGER NOT NULL, state TEXT NOT NULL,
     price INTEGER NOT NULL CHECK(price > 0), created INTEGER NOT NULL, expires INTEGER NOT NULL,
     status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','sold','returned','done')),
     buyer_name TEXT NOT NULL DEFAULT '', proceeds INTEGER NOT NULL DEFAULT 0, closed INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX IF NOT EXISTS market_open ON market(world,status,tab,id);
    CREATE INDEX IF NOT EXISTS market_seller ON market(seller,status);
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
    // Version 6: the game data moved from the v40 client to v55, which keeps
    // megaphones, the Teleport Rock, store permits and the like in the cash tab.
    if (version < 6) this.fromV40();
    // Version 7: the game's own quests gave way to v55's, which reuse some of their IDs.
    if (version < 7) this.dropOldQuests();
    // Version 8: Cash Shop points became NX at v55's own prices, ten to the old point.
    if (version < 8) this.pointsToNx();
    this.db.exec('PRAGMA user_version=8');
    // A save goes to the write-ahead log without waiting for the disk, which
    // would hold up the whole game. A crash of the server loses nothing; a power
    // cut can lose the last moments, but never leaves the database damaged.
    this.db.exec('PRAGMA synchronous=NORMAL');
  }
  /** A compiled statement, kept: the game asks the same few things over and over. */
  private prepare(sql: string) {
    let s = this.statements.get(sql);
    if (!s) this.statements.set(sql, (s = this.db.prepare(sql)));
    return s;
  }
  private pointsToNx() {
    const put = this.db.prepare('UPDATE wallets SET state=? WHERE account=? AND world=?');
    for (const row of this.db.prepare('SELECT account, world, state FROM wallets').all()) {
      const state = JSON.parse(String(row.state)) as { points?: number };
      if (!state.points) continue;
      state.points = Math.min(2147483647, state.points * 10);
      put.run(JSON.stringify(state), row.account as number, row.world as number);
    }
  }
  /** Forget progress on the hand-written quests that came before v55's, and their kill counts. */
  private dropOldQuests() {
    const old = [
      ...range(1001, 1006),
      ...range(1101, 1110),
      ...range(1201, 1210),
      ...range(1301, 1311),
      ...range(1401, 1435),
    ];
    const put = this.db.prepare('UPDATE characters SET state=? WHERE id=?');
    for (const row of this.db.prepare('SELECT id, state FROM characters').all()) {
      const state = JSON.parse(String(row.state)) as {
        quests?: Record<number, number>;
        completed?: Record<number, number>;
      };
      let changed = false;
      for (const id of old)
        for (const book of [state.quests, state.completed])
          if (book && id in book) {
            delete book[id];
            changed = true;
          }
      if (changed) put.run(JSON.stringify(state), row.id as number);
    }
  }
  /** Move items saved under their v40 IDs to v55's, each into a free slot of its new tab. */
  private fromV40() {
    const move = (items: Item[] | undefined) => {
      let changed = false;
      for (const item of items ?? []) {
        const id = fromV40.get(item.id);
        if (!id) continue;
        const tab = Math.floor(id / 1000000);
        if (item.slot > 0 && tab !== Math.floor(item.id / 1000000)) {
          const used = new Set(
            items!.filter((i) => Math.floor(i.id / 1000000) === tab).map((i) => i.slot),
          );
          let slot = 1;
          while (used.has(slot)) slot++;
          item.slot = slot;
        }
        item.id = id;
        changed = true;
      }
      return changed;
    };
    for (const table of ['characters', 'vaults', 'wallets']) {
      const key = table === 'characters' ? 'id' : 'rowid';
      const rows = this.db.prepare(`SELECT ${key} AS k, state FROM ${table}`).all();
      const put = this.db.prepare(`UPDATE ${table} SET state=? WHERE ${key}=?`);
      for (const row of rows) {
        const state = JSON.parse(String(row.state)) as { items?: Item[] };
        if (move(state.items)) put.run(JSON.stringify(state), row.k as number);
      }
    }
    for (const row of this.db.prepare('SELECT id, state FROM market').all()) {
      const item = JSON.parse(String(row.state)) as Item;
      if (move([item]))
        this.db
          .prepare('UPDATE market SET item=?, tab=?, state=? WHERE id=?')
          .run(item.id, Math.floor(item.id / 1000000), JSON.stringify(item), row.id as number);
    }
  }
  /** Record an administrator's action. */
  audit(actor: string, action: string, detail: string) {
    this.prepare('INSERT INTO audit(at,actor,action,detail) VALUES(?,?,?,?)').run(
      Date.now(),
      actor,
      action,
      detail.slice(0, 300),
    );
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
    return this.prepare(
      `SELECT id,at,actor,action,detail FROM audit
         WHERE (?=0 OR id<?) AND (?='' OR actor LIKE ? ESCAPE '\\' OR action LIKE ? ESCAPE '\\' OR detail LIKE ? ESCAPE '\\')
         ORDER BY id DESC LIMIT ?`,
    ).all(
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
      this.prepare(`SELECT count(*) AS n FROM accounts a ${where}`).get(search, like, like)?.n,
    );
    const rows = this.prepare(
      `SELECT a.id,a.name,a.admin,a.gender,a.banned,a.ban_reason AS banReason,a.muted,a.created,a.seen,
         (SELECT count(*) FROM characters c WHERE c.account=a.id) AS characters
         FROM accounts a ${where} ORDER BY a.id LIMIT ? OFFSET ?`,
    ).all(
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
    const row = this.prepare(
      `SELECT a.id,a.name,a.admin,a.gender,a.banned,a.ban_reason AS banReason,a.muted,a.created,a.seen,
         (SELECT count(*) FROM characters c WHERE c.account=a.id) AS characters
         FROM accounts a WHERE a.id=?`,
    ).get(id) as AccountRow | undefined;
    if (row) row.banned = row.banned >= forever ? Infinity : row.banned;
    return row;
  }
  /** Every character on an account, in every world. */
  characters(account: number): CharacterRow[] {
    return this.prepare('SELECT id,world,name,state FROM characters WHERE account=? ORDER BY world,id')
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
    const row = this.prepare(
      `SELECT (SELECT count(*) FROM accounts) AS accounts, (SELECT count(*) FROM accounts WHERE admin<>0) AS admins,
         (SELECT count(*) FROM characters) AS characters, (SELECT count(*) FROM reports WHERE resolved=0) AS reports,
         (SELECT count(*) FROM accounts WHERE banned>?) AS banned`,
    ).get(Date.now()) as Record<string, number>;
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
    for (const row of this.prepare('SELECT path,hits FROM asset_seen').all())
      out.set(String(row.path), Number(row.hits));
    return out;
  }
  recordAssetsSeen(batch: [path: string, hits: number][], now: number) {
    const add = this.prepare(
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
    return !!this.prepare('UPDATE accounts SET admin=? WHERE id=?').run(+admin, account).changes;
  }
  async setPassword(account: number, password: string) {
    const salt = randomBytes(16);
    const digest = await hash(password, salt);
    return !!this.prepare('UPDATE accounts SET salt=?,digest=? WHERE id=?').run(salt, digest, account)
      .changes;
  }
  /** The account behind a character name in a world. */
  owner(world: number, name: string) {
    return this.prepare(
      'SELECT a.id,a.name,c.name AS character FROM characters c JOIN accounts a ON a.id=c.account WHERE c.world=? AND c.name=?',
    ).get(world, name) as { id: number; name: string; character: string } | undefined;
  }
  /** Why and until when an account is banned, if it is. */
  banned(name: string): Banned | undefined {
    const row = this.prepare('SELECT banned,ban_reason FROM accounts WHERE name=?').get(name) as
      { banned: number; ban_reason: string } | undefined;
    if (!row || row.banned <= Date.now()) return;
    return { until: row.banned >= forever ? Infinity : row.banned, reason: row.ban_reason };
  }
  /** Ban an account until a time (epoch ms), or lift the ban with 0. */
  ban(account: number, until: number, reason = '') {
    return !!this.prepare('UPDATE accounts SET banned=?,ban_reason=? WHERE id=?').run(
      Math.min(until, forever),
      reason.slice(0, 120),
      account,
    ).changes;
  }
  mute(account: number, until: number) {
    return !!this.prepare('UPDATE accounts SET muted=? WHERE id=?').run(until, account).changes;
  }
  reports(limit = 40) {
    return this.prepare(
      `SELECT r.id,r.created*1000 AS at,a.name AS author,t.name AS target,r.type,r.description
         FROM reports r LEFT JOIN characters a ON a.id=r.author LEFT JOIN characters t ON t.id=r.target
         WHERE r.resolved=0 ORDER BY r.id DESC LIMIT ?`,
    ).all(limit) as unknown as ReportEntry[];
  }
  resolve(report: number) {
    return !!this.prepare('UPDATE reports SET resolved=1 WHERE id=?').run(report).changes;
  }
  wallet(world: number, account: number): Wallet {
    const row = this.prepare('SELECT state FROM wallets WHERE account=? AND world=?').get(
      account,
      world,
    );
    return row ? JSON.parse(String(row.state)) : { points: 0, items: [], wishlist: [] };
  }
  saveWallet(c: Character, wallet: Wallet, gift?: { account: number; wallet: Wallet }) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.save(c);
      const put = this.prepare(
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
    return this.prepare('SELECT id,name,account FROM characters WHERE world=? AND name=?').get(
      world,
      name,
    ) as { id: number; name: string; account: number } | undefined;
  }
  contacts(id: number) {
    return this.prepare(
      `SELECT c.name,c.id,b.accepted,b.sender FROM buddies b JOIN characters c
      ON c.id=CASE WHEN b.sender=? THEN b.recipient ELSE b.sender END
      WHERE b.sender=? OR b.recipient=?`,
    ).all(id, id, id) as { name: string; id: number; accepted: number; sender: number }[];
  }
  buddy(id: number, other: number, action: number) {
    if (id === other) return false;
    if (action === 3)
      return !!this.prepare(
        'DELETE FROM buddies WHERE (sender=? AND recipient=?) OR (sender=? AND recipient=?)',
      ).run(id, other, other, id).changes;
    if (action === 2)
      return !!this.prepare(
        'UPDATE buddies SET accepted=1 WHERE sender=? AND recipient=? AND accepted=0',
      ).run(other, id).changes;
    if (
      action !== 1 ||
      this.contacts(id).length >= 20 ||
      this.contacts(other).length >= 20 ||
      this.contacts(id).some((x) => x.id === other)
    )
      return false;
    return !!this.prepare('INSERT INTO buddies(sender,recipient) VALUES (?,?)').run(id, other).changes;
  }
  fame(giver: number, c: Character, delta: number, now: number) {
    const day = 86400000;
    if (this.prepare('SELECT 1 FROM fame WHERE giver=? AND at>?').get(giver, now - day)) return 3;
    if (
      this.prepare('SELECT 1 FROM fame WHERE giver=? AND recipient=? AND at>?').get(
        giver,
        c.id,
        now - 30 * day,
      )
    )
      return 4;
    const next = Math.min(30000, Math.max(-30000, c.fame + delta));
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.prepare('INSERT OR REPLACE INTO fame VALUES (?,?,?)').run(giver, c.id, now);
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
      const record = this.prepare('SELECT * FROM accounts WHERE name=?').get(name) as
        Credentials | undefined;
      if (!record && !register) return 5;
      const salt = record?.salt ?? randomBytes(16);
      const digest = await hash(password, salt);
      if (record) {
        if (!timingSafeEqual(digest, record.digest)) return 4;
        const { id, gender, admin, banned, muted } = record;
        if (banned > Date.now()) return 3;
        this.prepare('UPDATE accounts SET seen=? WHERE id=?').run(Date.now(), id);
        return { id, name: record.name, gender, admin, muted };
      }
      const now = Date.now();
      const result = this.prepare(
        'INSERT INTO accounts(name,salt,digest,created,seen) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING',
      ).run(name, salt, digest, now, now);
      if (!result.changes) return 7;
      return { id: Number(result.lastInsertRowid), name, gender: 0, admin: 0, muted: 0, fresh: true };
    } finally {
      this.pending--;
    }
  }
  taken(name: string, world: number) {
    return !!this.prepare('SELECT 1 FROM characters WHERE name=? AND world=?').get(name, world);
  }
  list(account: number, world: number): Character[] {
    return this.prepare('SELECT id,state FROM characters WHERE account=? AND world=? ORDER BY id')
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
    const result = this.prepare(
      `INSERT INTO characters(account,world,name,state)
    SELECT ?,?,?,? WHERE (SELECT count(*) FROM characters WHERE account=? AND world=?)<3
    ON CONFLICT DO NOTHING`,
    ).run(c.account, c.world, c.name, JSON.stringify(c), c.account, c.world);
    if (!result.changes) return false;
    c.id = Number(result.lastInsertRowid);
    return true;
  }
  delete(account: number, world: number, id: number) {
    return !!this.prepare('DELETE FROM characters WHERE account=? AND world=? AND id=?').run(
      account,
      world,
      id,
    ).changes;
  }
  // ---- Guilds ----
  /** Every guild of a world with its members' names, levels and jobs. */
  guilds(world: number): GuildRow[] {
    const guilds = this.prepare(
      'SELECT id,name,leader,notice,capacity,points,emblem,titles,created FROM guilds WHERE world=?',
    ).all(world) as unknown as Omit<GuildRow, 'members'>[];
    const members = this.prepare(
      `SELECT m.guild,m.character AS id,m.rank,m.joined,c.name,
          json_extract(c.state,'$.level') AS level,json_extract(c.state,'$.job') AS job
         FROM guild_members m JOIN characters c ON c.id=m.character JOIN guilds g ON g.id=m.guild
         WHERE g.world=? ORDER BY m.rank,m.joined`,
    ).all(world) as unknown as (GuildMemberRow & { guild: number })[];
    return guilds.map((g) => ({
      ...g,
      members: members.filter((m) => m.guild === g.id).map(({ guild: _, ...m }) => m),
    }));
  }
  /** Found a guild with its master; 0 when the name is taken or the master is in one. */
  createGuild(world: number, name: string, leader: number, titles: string[]) {
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.prepare('SELECT 1 FROM guild_members WHERE character=?').get(leader)) {
        this.db.exec('ROLLBACK');
        return 0;
      }
      const made = this.prepare(
        'INSERT INTO guilds(world,name,leader,titles,created) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING',
      ).run(world, name, leader, JSON.stringify(titles), now);
      if (!made.changes) {
        this.db.exec('ROLLBACK');
        return 0;
      }
      const id = Number(made.lastInsertRowid);
      this.prepare('INSERT INTO guild_members(character,guild,rank,joined) VALUES(?,?,1,?)').run(
        leader,
        id,
        now,
      );
      this.db.exec('COMMIT');
      return id;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  saveGuild(
    g: Pick<GuildRow, 'id' | 'leader' | 'notice' | 'capacity' | 'points' | 'emblem' | 'titles'>,
  ) {
    this.prepare(
      'UPDATE guilds SET leader=?,notice=?,capacity=?,points=?,emblem=?,titles=? WHERE id=?',
    ).run(g.leader, g.notice, g.capacity, g.points, g.emblem, g.titles, g.id);
  }
  deleteGuild(id: number) {
    this.prepare('DELETE FROM guilds WHERE id=?').run(id);
  }
  /** Add a member, or change one's rank. */
  guildMember(guild: number, character: number, rank: number) {
    return !!this.prepare(
      `INSERT INTO guild_members(character,guild,rank,joined) VALUES(?,?,?,?)
         ON CONFLICT(character) DO UPDATE SET rank=excluded.rank WHERE guild=excluded.guild`,
    ).run(character, guild, rank, Date.now()).changes;
  }
  leaveGuild(character: number) {
    this.prepare('DELETE FROM guild_members WHERE character=?').run(character);
  }
  /** Board threads, notice first then newest, with their reply counts. */
  guildThreads(guild: number, offset: number, limit: number) {
    return this.prepare(
      `SELECT p.id,p.author,p.author_name AS authorName,p.title,p.notice,p.icon,p.created,p.edited,
          (SELECT count(*) FROM guild_posts r WHERE r.parent=p.id) AS replies
         FROM guild_posts p WHERE p.guild=? AND p.parent IS NULL
         ORDER BY p.notice DESC, p.id DESC LIMIT ? OFFSET ?`,
    ).all(guild, limit, offset) as unknown as GuildThreadRow[];
  }
  guildThreadCount(guild: number) {
    return Number(
      this.prepare('SELECT count(*) AS n FROM guild_posts WHERE guild=? AND parent IS NULL').get(guild)
        ?.n,
    );
  }
  /** A post with its replies, oldest reply first. */
  guildPost(guild: number, id: number) {
    const rows = this.prepare(
      `SELECT id,parent,author,author_name AS authorName,title,body,notice,icon,created,edited
         FROM guild_posts WHERE guild=? AND (id=? OR parent=?) ORDER BY id`,
    ).all(guild, id, id) as unknown as GuildPostRow[];
    const head = rows.find((r) => r.id === id && r.parent === null);
    return head && { ...head, replies: rows.filter((r) => r.parent === id) };
  }
  addGuildPost(
    guild: number,
    post: {
      parent?: number;
      author: number;
      authorName: string;
      title: string;
      body: string;
      notice?: boolean;
      icon?: number;
    },
  ) {
    return Number(
      this.prepare(
        `INSERT INTO guild_posts(guild,parent,author,author_name,title,body,notice,icon,created)
           VALUES(?,?,?,?,?,?,?,?,?)`,
      ).run(
        guild,
        post.parent ?? null,
        post.author,
        post.authorName,
        post.title,
        post.body,
        post.notice ? 1 : 0,
        post.icon ?? 0,
        Date.now(),
      ).lastInsertRowid,
    );
  }
  editGuildPost(guild: number, id: number, title: string, body: string, icon: number) {
    return !!this.prepare(
      'UPDATE guild_posts SET title=?,body=?,icon=?,edited=? WHERE guild=? AND id=? AND parent IS NULL',
    ).run(title, body, icon, Date.now(), guild, id).changes;
  }
  deleteGuildPost(guild: number, id: number) {
    return !!this.prepare('DELETE FROM guild_posts WHERE guild=? AND id=?').run(guild, id).changes;
  }
  /** Clear the notice flag from every other thread, so a guild has one notice. */
  guildNotice(guild: number, id: number) {
    this.prepare('UPDATE guild_posts SET notice=(id=?) WHERE guild=? AND parent IS NULL').run(id, guild);
  }
  vault(c: Character): Storage {
    const row = this.prepare('SELECT state FROM vaults WHERE account=? AND world=?').get(
      c.account,
      c.world,
    );
    return row ? JSON.parse(String(row.state)) : { meso: 0, items: [] };
  }
  // ---- The Trading Post: world-wide listings that outlast their seller's session. ----
  private marketRow = (r: Record<string, unknown>): Listing => ({
    id: Number(r.id),
    seller: Number(r.seller),
    sellerName: String(r.seller_name),
    item: JSON.parse(String(r.state)) as Item,
    name: String(r.name),
    price: Number(r.price),
    created: Number(r.created),
    expires: Number(r.expires),
    status: String(r.status) as Listing['status'],
    buyerName: String(r.buyer_name),
    proceeds: Number(r.proceeds),
  });
  /** Put an item up for sale: the seller's character, already without it, is saved with the listing. */
  listForSale(c: Character, item: Item, name: string, price: number, now: number, days: number) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.save(c);
      const id = this.prepare(
        'INSERT INTO market(world,seller,seller_name,item,name,tab,state,price,created,expires) VALUES(?,?,?,?,?,?,?,?,?,?)',
      ).run(
        c.world,
        c.id,
        c.name,
        item.id,
        name,
        Math.floor(item.id / 1000000),
        JSON.stringify(item),
        price,
        now,
        now + days * 86400000,
      ).lastInsertRowid;
      this.db.exec('COMMIT');
      return Number(id);
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  /** Open listings in a world, newest first, by inventory tab and name. */
  marketSearch(world: number, now: number, tab: number, query: string, page: number, size: number) {
    this.expireListings(now);
    const where = 'world=? AND status=? AND tab=? AND name LIKE ?';
    const args = [world, 'open', tab, '%' + query.replace(/[%_]/g, '') + '%'] as const;
    const total = Number(this.prepare(`SELECT count(*) n FROM market WHERE ${where}`).get(...args)?.n);
    const rows = this.prepare(
      `SELECT * FROM market WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`,
    ).all(...args, size, page * size);
    return { total, listings: rows.map(this.marketRow) };
  }
  /** Everything a character has listed that still needs them: open, sold and not collected, or returned. */
  marketMine(seller: number, now: number) {
    this.expireListings(now);
    return this.prepare(
      "SELECT * FROM market WHERE seller=? AND status IN ('open','sold','returned') ORDER BY id DESC",
    )
      .all(seller)
      .map(this.marketRow);
  }
  marketListing(id: number) {
    const row = this.prepare('SELECT * FROM market WHERE id=?').get(id);
    return row ? this.marketRow(row) : undefined;
  }
  /** Listings past their time go back to their sellers. */
  private expireListings(now: number) {
    this.prepare("UPDATE market SET status='returned' WHERE status='open' AND expires<=?").run(now);
  }
  /**
   * Buy a listing: only if it is still open, in one transaction with the
   * buyer's character, which already holds the item and has paid.
   */
  buyListing(id: number, buyer: Character, proceeds: number, now: number) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const done = this.prepare(
        "UPDATE market SET status='sold', buyer_name=?, proceeds=?, closed=? WHERE id=? AND status='open' AND expires>?",
      ).run(buyer.name, proceeds, now, id, now).changes;
      if (!done) {
        this.db.exec('ROLLBACK');
        return false;
      }
      this.save(buyer);
      this.db.exec('COMMIT');
      return true;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  /** Close a listing the seller takes back or collects, with the seller's updated character. */
  settleListing(id: number, seller: Character, from: Listing['status'][], now: number) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const done = this.prepare(
        `UPDATE market SET status='done', closed=? WHERE id=? AND seller=? AND status IN (${from.map(() => '?').join(',')})`,
      ).run(now, id, seller.id, ...from).changes;
      if (!done) {
        this.db.exec('ROLLBACK');
        return false;
      }
      this.save(seller);
      this.db.exec('COMMIT');
      return true;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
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
      const updated = this.prepare(
        'UPDATE characters SET state=? WHERE account=? AND world=? AND id=?',
      ).run(JSON.stringify(c), c.account, c.world, c.id);
      if (!updated.changes) throw Error('Missing character');
      if (storage) {
        this.prepare(
          'INSERT INTO vaults VALUES(?,?,?) ON CONFLICT(account,world) DO UPDATE SET state=excluded.state',
        ).run(c.account, c.world, JSON.stringify(storage));
        this.db.exec('COMMIT');
      }
    } catch (e) {
      if (storage) this.db.exec('ROLLBACK');
      throw e;
    }
  }
  report(author: number, target: number, type: number, description: string) {
    this.prepare('INSERT INTO reports(author,target,type,description) VALUES(?,?,?,?)').run(
      author,
      target,
      type,
      description,
    );
  }
  configureAccount(name: string, gender: number, admin: boolean) {
    return !!this.prepare('UPDATE accounts SET gender=?,admin=? WHERE name=?').run(gender, +admin, name)
      .changes;
  }
  close() {
    this.db.close();
  }
}

function range(from: number, to: number) {
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}
