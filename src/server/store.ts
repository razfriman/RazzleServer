import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import type { Wallet } from '../game/shop.ts';
import type { Character, Item, Storage } from '../game/character.ts';
import { prepare } from './schema.ts';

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
/** The places an item can be, each a column of the items table. */
type Place = 'character' | 'vault' | 'wallet' | 'listing' | 'parcel';
/** What one place holds now. */
interface Holding {
  place: Place;
  id: number;
  items: readonly Item[];
}
type ItemRow = { uid: number; item: number; slot: number; quantity: number; more: string };
function itemOf({ uid, item, slot, quantity, more }: ItemRow): Item {
  return { uid, id: item, slot, quantity, ...(JSON.parse(more) as object) };
}
const plain = new Set(['uid', 'id', 'slot', 'quantity']);
function rowOf(item: Item): ItemRow {
  const { uid, id, slot, quantity } = item;
  let more = '{}';
  // Most items are nothing more than these four, and there are thousands to look at.
  for (const key in item)
    if (!plain.has(key)) {
      const { uid: _u, id: _i, slot: _s, quantity: _q, ...rest } = item;
      more = JSON.stringify(rest);
      break;
    }
  return { uid, item: id, slot, quantity, more };
}
const same = (a: ItemRow, b: ItemRow) =>
  a.item === b.item && a.slot === b.slot && a.quantity === b.quantity && a.more === b.more;
/** How many characters' items to remember as last saved, so that a save writes only what changed. */
const remembered = 2000;

/**
 * Everything kept between sessions. What players do is saved together once a
 * second, in one transaction, so an item that changed hands is never saved with
 * both or with neither. Trades and purchases are saved at once.
 */
export class Store {
  private db: DatabaseSync;
  /** Statements already compiled, by their SQL, which is a small fixed set. */
  private statements = new Map<string, StatementSync>();
  private pending = 0;
  /** Characters that changed since the last commit, with their storage if it did too. */
  private readonly waiting = new Map<number, { c: Character; vault?: Storage }>();
  /** Each character's items as last saved. */
  private readonly bags = new Map<number, Map<number, ItemRow>>();
  /** Told of anything that could not be saved. */
  failed: (where: string, error: unknown) => void = (where, error) => console.error(where, error);
  /** What was reported already, so a lasting problem isn't reported every second. */
  private readonly told = new Set<string>();
  private readonly path: string;
  private checkpoints?: Worker;
  constructor(path: string) {
    this.path = path;
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    try {
      prepare(this.db);
    } catch (e) {
      this.db.close();
      throw e;
    }
  }
  /** Leave the waiting for the disk to another thread. */
  start() {
    if (this.path === ':memory:') return;
    const mine = (on: boolean) => this.db.exec(`PRAGMA wal_autocheckpoint=${on ? 1000 : 0}`);
    // Built, both files end in .js.
    const file = import.meta.url.endsWith('.ts') ? './checkpoint.ts' : './checkpoint.js';
    const worker = new Worker(new URL(file, import.meta.url), { workerData: this.path });
    this.checkpoints = worker;
    worker.unref();
    worker.once('online', () => this.checkpoints && mine(false));
    // Without it, SQLite goes back to doing this work here now and then.
    worker.once('error', (e) => this.failed('The checkpoint thread stopped', e));
    worker.once('exit', () => this.checkpoints && mine(true));
  }
  /** A compiled statement, kept: the game asks the same few things over and over. */
  private prepare(sql: string) {
    let s = this.statements.get(sql);
    if (!s) this.statements.set(sql, (s = this.db.prepare(sql)));
    return s;
  }
  /** Do all of this or, if it throws, none of it. */
  private together<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      this.bags.clear();
      throw e;
    }
  }
  /** The same for something to save at once, with whatever was waiting saved before it. */
  private now<T>(work: () => T): T {
    this.commit();
    return this.together(work);
  }
  private report(key: string, error: Error) {
    if (this.told.has(key)) return;
    this.told.add(key);
    this.failed('Saving failed', error);
  }

  // ---- Items ----
  private items(place: Place, id: number): ItemRow[] {
    return this.prepare(
      `SELECT uid,item,slot,quantity,more FROM items WHERE ${place}=? ORDER BY id`,
    ).all(id) as unknown as ItemRow[];
  }
  /**
   * Save what these places hold, writing only what changed. Items leave their
   * old places before any arrives in a new one, so one that is still elsewhere
   * is a copy: it is refused and reported. False if there was one.
   */
  private keep(holdings: Holding[], report = true) {
    let clean = true;
    const plans = holdings.map(({ place, id, items }) => {
      const old =
        (place === 'character' && this.bags.get(id)) ||
        new Map(this.items(place, id).map((row) => [row.uid, row]));
      const now = new Map(items.map((item) => [item.uid, rowOf(item)]));
      if (now.size !== items.length) {
        clean = false;
        this.report(`twice ${place} ${id}`, Error(`An item is twice in ${place} ${id}`));
      }
      return { place, id, old, now };
    });
    for (const { old, now } of plans)
      for (const uid of old.keys())
        if (!now.has(uid)) this.prepare('DELETE FROM items WHERE uid=?').run(uid);
    for (const { place, id, old, now } of plans) {
      for (const [uid, row] of now) {
        const before = old.get(uid);
        const { item, slot, quantity, more } = row;
        if (!before) {
          const added = this.prepare(
            `INSERT INTO items(uid,${place},item,slot,quantity,more) VALUES(?,?,?,?,?,?) ON CONFLICT(uid) DO NOTHING`,
          ).run(uid, id, item, slot, quantity, more).changes;
          if (added) continue;
          clean = false;
          now.delete(uid);
          if (report)
            this.report(`copy ${uid}`, Error(`Item ${uid} in ${place} ${id} is already somewhere else`));
        } else if (!same(before, row))
          this.prepare('UPDATE items SET item=?,slot=?,quantity=?,more=? WHERE uid=?').run(
            item,
            slot,
            quantity,
            more,
            uid,
          );
      }
      if (place !== 'character') continue;
      this.bags.delete(id);
      this.bags.set(id, now);
      if (this.bags.size > remembered) this.bags.delete(this.bags.keys().next().value!);
    }
    return clean;
  }
  /** Write a character's own row; what they hold is for keep. */
  private write(c: Character): Holding {
    const { id, account, world, name: _, level, job, items, ...state } = c;
    const { changes } = this.prepare(
      'UPDATE characters SET level=?,job=?,state=? WHERE id=? AND account=? AND world=?',
    ).run(level, job, JSON.stringify(state), id, account, world);
    if (!changes) throw Error('Missing character');
    return { place: 'character', id, items };
  }
  private writeVault(c: Character, vault: Storage): Holding {
    const { id } = this.prepare(
      `INSERT INTO vaults(account,world,meso) VALUES(?,?,?)
         ON CONFLICT(account,world) DO UPDATE SET meso=excluded.meso RETURNING id`,
    ).get(c.account, c.world, vault.meso) as { id: number };
    return { place: 'vault', id, items: vault.items };
  }

  // ---- Saving ----
  /** Save this character, and their storage when given, with the next commit. */
  later(c: Character, vault?: Storage) {
    this.waiting.set(c.id, { c, vault: vault ?? this.waiting.get(c.id)?.vault });
  }
  /** Save everything that is waiting, together. */
  commit() {
    if (!this.waiting.size) return;
    const put = ({ c, vault }: { c: Character; vault?: Storage }) => [
      this.write(c),
      ...(vault ? [this.writeVault(c, vault)] : []),
    ];
    const all = [...this.waiting.values()];
    try {
      this.together(() => this.keep(all.flatMap(put)));
      this.waiting.clear();
      return;
    } catch (e) {
      this.report('batch', e as Error);
    }
    // One bad character must not keep the others from being saved. Those that
    // fail, or wait for another to let go of an item, are tried again next time.
    for (const one of all)
      try {
        if (this.together(() => this.keep(put(one), false))) this.waiting.delete(one.c.id);
      } catch (e) {
        this.report(`character ${one.c.id}`, e as Error);
      }
    if (!this.waiting.size) this.told.delete('batch');
  }
  /** Save a character at once, and their storage when given. */
  save(c: Character, vault?: Storage) {
    this.now(() => this.keep([this.write(c), ...(vault ? [this.writeVault(c, vault)] : [])]));
  }
  /** Save both sides of a trade at once. */
  saveTrade(a: Character, b: Character) {
    this.now(() => this.keep([this.write(a), this.write(b)]));
  }
  // ---- Mail ----
  inbox(character: number, outgoing = false) {
    return this.prepare(
      `SELECT p.id,p.sender,p.name,p.note,p.meso,p.created,p.returned,c.name AS destination,
               i.uid,i.item,i.slot,i.quantity,i.more
         FROM parcels p JOIN characters c ON c.id=p.recipient LEFT JOIN items i ON i.parcel=p.id
         WHERE ${outgoing ? 'p.sender=? AND p.returned=0' : 'p.recipient=?'} ORDER BY p.id DESC`,
    )
      .all(character)
      .map((r) => ({
        destination: String(r.destination),
        id: Number(r.id),
        sender: r.sender === null ? undefined : Number(r.sender),
        name: String(r.name),
        note: String(r.note),
        meso: Number(r.meso),
        created: Number(r.created),
        returned: !!r.returned,
        item: r.uid === null ? undefined : itemOf(r as ItemRow),
      }));
  }
  mailCount(recipient: number) {
    return Number(this.prepare('SELECT count(*) n FROM parcels WHERE recipient=?').get(recipient)!.n);
  }
  hasDelivery(recipient: number) {
    return !!this.prepare(
      `SELECT 1 FROM parcels p WHERE recipient=? AND
      (meso>0 OR EXISTS(SELECT 1 FROM items WHERE parcel=p.id)) LIMIT 1`,
    ).get(recipient);
  }
  /** Mail and its attachment commit with the sender's updated bag and balance. */
  post(
    c: Character,
    recipient: number,
    note: string,
    meso: number,
    item: Item | undefined,
    now: number,
  ) {
    return this.now(() => {
      if (
        c.id === recipient ||
        !this.prepare('SELECT 1 FROM characters WHERE id=? AND world=?').get(recipient, c.world)
      )
        return 'Choose another character in your world.';
      const awaiting = Number(
        this.prepare('SELECT count(*) n FROM parcels WHERE recipient=? AND returned=0').get(recipient)!
          .n,
      );
      if (awaiting >= 20) return 'Their inbox is full.';
      const pending = Number(
        this.prepare(
          `SELECT count(*) n FROM parcels WHERE
        (sender=? AND returned=0) OR (recipient=? AND returned=1)`,
        ).get(c.id, c.id)!.n,
      );
      if (pending >= 20)
        return 'You already have 20 pending deliveries. Collect returns or wait for recipients to collect.';
      if (
        Number(
          this.prepare(
            'SELECT count(*) n FROM parcels WHERE sender=? AND recipient=? AND returned=0',
          ).get(c.id, recipient)!.n,
        ) >= 4
      )
        return 'Wait for that character to collect a delivery before sending more.';
      const id = Number(
        this.prepare(
          'INSERT INTO parcels(sender,name,recipient,note,meso,created) VALUES(?,?,?,?,?,?)',
        ).run(c.id, c.name, recipient, note, meso, now).lastInsertRowid,
      );
      if (
        this.waiting.has(c.id) ||
        !this.keep([this.write(c), { place: 'parcel', id, items: item ? [item] : [] }])
      )
        throw Error('Could not save delivery');
    });
  }
  /** The first of a claim and a recall wins. IDs are never reused. */
  collectMail(c: Character, id: number, recall = false) {
    return this.now(() => {
      const where = recall ? 'sender=? AND returned=0' : 'recipient=?';
      if (!this.prepare(`SELECT 1 FROM parcels WHERE id=? AND ${where}`).get(id, c.id)) return false;
      if (this.waiting.has(c.id) || !this.keep([{ place: 'parcel', id, items: [] }, this.write(c)]))
        throw Error('Could not collect delivery');
      this.prepare(`DELETE FROM parcels WHERE id=? AND ${where}`).run(id, c.id);
      return true;
    });
  }
  returnMail(c: Character, id: number, now: number) {
    return !!this.prepare(
      `UPDATE parcels SET recipient=sender,sender=?,name=?,note='',created=?,returned=1
      WHERE id=? AND recipient=? AND returned=0 AND sender IS NOT NULL
      AND (meso>0 OR EXISTS(SELECT 1 FROM items WHERE parcel=parcels.id))`,
    ).run(c.id, c.name, now, id, c.id).changes;
  }
  couple(id: number) {
    return this.prepare('SELECT * FROM couples WHERE first=? OR second=?').get(id, id) as
      | { id: number; first: number; second: number; venue: number; reserved: number; married: number }
      | undefined;
  }
  engage(left: number, right: number) {
    if (left === right) return false;
    return this.together(() => {
      if (this.couple(left) || this.couple(right)) return false;
      return !!this.prepare(
        `INSERT INTO couples(first,second) SELECT a.id,b.id FROM characters a,characters b WHERE
       a.id=? AND b.id=? AND a.world=b.world AND a.account<>b.account`,
      ).run(Math.min(left, right), Math.max(left, right)).changes;
    });
  }
  reserveWedding(who: number, id: number, venue: number, now: number) {
    return this.together(() => {
      if (
        this.prepare('SELECT 1 FROM couples WHERE venue=? AND reserved>? AND id<>?').get(
          venue,
          now - 900000,
          id,
        )
      )
        return false;
      return !!this.prepare(
        'UPDATE couples SET venue=?,reserved=? WHERE id=? AND (first=? OR second=?) AND married=0 AND reserved<=?',
      ).run(venue, now, id, who, who, now - 900000).changes;
    });
  }
  marry(id: number, a: Character, b: Character, venue: number, now: number) {
    return this.now(() => {
      const changed = this.prepare(
        `UPDATE couples SET married=? WHERE id=? AND first=? AND second=? AND married=0 AND venue=? AND reserved>?`,
      ).run(now, id, Math.min(a.id, b.id), Math.max(a.id, b.id), venue, now - 900000);
      if (!changed.changes) return false;
      if (this.waiting.has(a.id) || this.waiting.has(b.id) || !this.keep([this.write(a), this.write(b)]))
        throw Error('Cannot save wedding');
      return true;
    });
  }
  separate(id: number, who: number) {
    return !!this.prepare('DELETE FROM couples WHERE id=? AND (first=? OR second=?)').run(id, who, who)
      .changes;
  }
  contentHistory(latest = false) {
    return this.prepare(
      latest
        ? 'SELECT * FROM content_revisions WHERE id IN (SELECT MAX(id) FROM content_revisions GROUP BY resource) ORDER BY id'
        : 'SELECT * FROM content_revisions ORDER BY id DESC LIMIT 100',
    ).all() as unknown as {
      id: number;
      resource: string;
      actor: string;
      at: number;
      reason: string;
      payload: string;
    }[];
  }
  publishContent(resource: string, payload: string, revision: number, actor: string, reason: string) {
    return this.together(() => {
      const current = this.prepare('SELECT MAX(id) AS id FROM content_revisions WHERE resource=?').get(
        resource,
      );
      if (Number(current?.id ?? 0) !== revision) return;
      const result = this.prepare(
        'INSERT INTO content_revisions(resource,payload,actor,at,reason) VALUES(?,?,?,?,?)',
      ).run(resource, payload, actor, Date.now(), reason);
      this.audit(actor, 'content', resource + ' · revision ' + result.lastInsertRowid + ' · ' + reason);
      return Number(result.lastInsertRowid);
    });
  }
  worldEdits() {
    return this.prepare('SELECT world,channel,map,edits FROM world_edits').all() as unknown as {
      world: number;
      channel: number;
      map: number;
      edits: string;
    }[];
  }
  /** A durable channel overlay and its audit entry are a single commit. */
  saveWorldEdits(
    world: number,
    channel: number,
    map: number,
    edits: string,
    actor: string,
    detail: string,
  ) {
    this.together(() => {
      if (edits === '[]')
        this.prepare('DELETE FROM world_edits WHERE world=? AND channel=? AND map=?').run(
          world,
          channel,
          map,
        );
      else
        this.prepare('INSERT OR REPLACE INTO world_edits(world,channel,map,edits) VALUES(?,?,?,?)').run(
          world,
          channel,
          map,
          edits,
        );
      this.audit(actor, 'world edit', `World ${world} · Ch ${channel + 1} · Map ${map} · ${detail}`);
    });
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
  /** Indexed prefix lookups for the palette. Keep wildcards literal and searches bounded. */
  findPrincipals(prefix: string, worlds: number[]) {
    const like = prefix.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    const accounts = this.prepare(
      "SELECT id,name FROM accounts WHERE name LIKE ? ESCAPE '\\' ORDER BY name LIMIT 6",
    ).all(like) as unknown as { id: number; name: string }[];
    const chars = this.prepare(
      "SELECT id,name,world FROM characters WHERE world=? AND name LIKE ? ESCAPE '\\' ORDER BY name LIMIT 6",
    );
    const players = worlds.flatMap((id) => chars.all(id, like)) as unknown as {
      id: number;
      name: string;
      world: number;
    }[];
    return { accounts, players };
  }
  /** A read must not flush pending saves. Show the last committed character, even during play. */
  savedCharacter(id: number): Character | undefined {
    const row = this.prepare(
      'SELECT id,account,world,name,level,job,state FROM characters WHERE id=?',
    ).get(id);
    if (!row) return;
    const { state, ...fields } = row;
    return { ...JSON.parse(String(state)), ...fields, items: this.items('character', id).map(itemOf) };
  }
  recentListings(seller: number) {
    return this.prepare('SELECT * FROM market WHERE seller=? ORDER BY id DESC LIMIT 10')
      .all(seller)
      .map(this.marketRow);
  }
  recentSupport(character: number) {
    return this.prepare(
      `SELECT a.id,a.at,a.actor,a.action,a.detail,s.quest,s.snapshot
       FROM support_actions s JOIN audit a ON a.id=s.audit
       WHERE s.character=? ORDER BY s.audit DESC LIMIT 20`,
    ).all(character) as unknown as (AuditEntry & { quest: number | null; snapshot: string | null })[];
  }
  private recordSupport(
    character: number,
    actor: string,
    action: string,
    detail: string,
    quest?: number,
    snapshot?: string,
  ) {
    this.audit(actor, action, detail);
    this.prepare(
      'INSERT INTO support_actions(audit,character,quest,snapshot) VALUES(last_insert_rowid(),?,?,?)',
    ).run(character, quest ?? null, snapshot ?? null);
  }
  logSupport(character: number, actor: string, action: string, detail: string) {
    this.together(() => this.recordSupport(character, actor, action, detail));
  }
  /** Apply a staged character correction and log it in one transaction. */
  saveCorrection(
    c: Character,
    vault: Storage,
    actor: string,
    action: string,
    detail: string,
    quest?: number,
    snapshot?: string,
  ) {
    this.now(() => {
      if (this.waiting.has(c.id) || !this.keep([this.write(c), this.writeVault(c, vault)]))
        throw Error('Unable to save corrected inventory');
      this.recordSupport(c.id, actor, action, detail, quest, snapshot);
    });
  }
  /** Every character on an account, in every world. */
  characters(account: number): CharacterRow[] {
    this.commit();
    return this.prepare(
      'SELECT id,world,name,level,job,state FROM characters WHERE account=? ORDER BY world,id',
    )
      .all(account)
      .map((row) => {
        const { map, meso, fame } = JSON.parse(String(row.state)) as Character;
        const { id, world, name, level, job } = row as unknown as CharacterRow;
        return { id, world, name, level, job, map, meso, fame };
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
    this.together(() => {
      for (const [path, hits] of batch) add.run(path, hits, now, now);
    });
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
    const row = this.prepare('SELECT id,points,wishlist FROM wallets WHERE account=? AND world=?').get(
      account,
      world,
    ) as { id: number; points: number; wishlist: string } | undefined;
    if (!row) return { points: 0, items: [], wishlist: [] };
    return {
      points: row.points,
      items: this.items('wallet', row.id).map(itemOf),
      wishlist: JSON.parse(row.wishlist) as number[],
    };
  }
  private writeWallet(account: number, world: number, wallet: Wallet): Holding {
    const { id } = this.prepare(
      `INSERT INTO wallets(account,world,points,wishlist) VALUES(?,?,?,?)
         ON CONFLICT(account,world) DO UPDATE SET points=excluded.points,wishlist=excluded.wishlist RETURNING id`,
    ).get(account, world, wallet.points, JSON.stringify(wallet.wishlist)) as { id: number };
    return { place: 'wallet', id, items: wallet.items };
  }
  /** Save a Cash Shop purchase at once: the character, their wallet, and that of whoever gets a gift. */
  saveWallet(c: Character, wallet: Wallet, gift?: { account: number; wallet: Wallet }) {
    this.now(() =>
      this.keep([
        this.write(c),
        this.writeWallet(c.account, c.world, wallet),
        ...(gift ? [this.writeWallet(gift.account, c.world, gift.wallet)] : []),
      ]),
    );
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
      WHERE b.sender=? OR b.recipient=? ORDER BY b.rowid`,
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
    this.now(() => {
      this.prepare('INSERT OR REPLACE INTO fame VALUES (?,?,?)').run(giver, c.id, now);
      this.keep([this.write({ ...c, fame: next })]);
    });
    c.fame = next;
    return 0;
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
    this.commit();
    return this.prepare(
      'SELECT id,name,level,job,state FROM characters WHERE account=? AND world=? ORDER BY id',
    )
      .all(account, world)
      .map((row) => {
        const { id, name, level, job, state } = row as unknown as Character & { state: string };
        const c = {
          ...(JSON.parse(state) as Omit<Character, 'id'>),
          ...{ id, account, world, name, level, job },
          items: this.items('character', id).map(itemOf),
        };
        // A snapshot may have been taken while a temporary maximum was in effect.
        c.hp = Math.min(c.hp, c.maxHp);
        c.mp = Math.min(c.mp, c.maxMp);
        return c;
      });
  }
  /** Add a new character and set its id; false when the name is taken or the roster is full. */
  create(c: Character) {
    return this.together(() => {
      const made = this.prepare(
        `INSERT INTO characters(account,world,name,level,job,state)
           SELECT ?,?,?,?,?,'{}' WHERE (SELECT count(*) FROM characters WHERE account=? AND world=?)<3
           ON CONFLICT DO NOTHING`,
      ).run(c.account, c.world, c.name, c.level, c.job, c.account, c.world);
      if (!made.changes) return false;
      c.id = Number(made.lastInsertRowid);
      this.keep([this.write(c)]);
      return true;
    });
  }
  /** Delete a character for good, with everything they carry and have for sale. */
  /** Whether this character still has something at the Trading Post. */
  trading(id: number) {
    return !!this.prepare(
      "SELECT 1 FROM market WHERE seller=? AND status IN ('open','sold','returned') LIMIT 1",
    ).get(id);
  }
  delete(account: number, world: number, id: number) {
    return this.now(() => {
      if (
        !this.prepare('SELECT 1 FROM characters WHERE account=? AND world=? AND id=?').get(
          account,
          world,
          id,
        ) ||
        this.hasDelivery(id)
      )
        return false;
      this.prepare('DELETE FROM parcels WHERE recipient=?').run(id);
      this.bags.delete(id);
      return !!this.prepare('DELETE FROM characters WHERE id=?').run(id).changes;
    });
  }
  // ---- Guilds ----
  /** Every guild of a world with its members' names, levels and jobs. */
  guilds(world: number): GuildRow[] {
    this.commit();
    const guilds = this.prepare(
      'SELECT id,name,leader,notice,capacity,points,emblem,titles,created FROM guilds WHERE world=?',
    ).all(world) as unknown as Omit<GuildRow, 'members'>[];
    const members = this.prepare(
      `SELECT m.guild,m.character AS id,m.rank,m.joined,c.name,c.level,c.job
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
    return this.together(() => {
      if (this.prepare('SELECT 1 FROM guild_members WHERE character=?').get(leader)) return 0;
      const made = this.prepare(
        'INSERT INTO guilds(world,name,leader,titles,created) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING',
      ).run(world, name, leader, JSON.stringify(titles), now);
      if (!made.changes) return 0;
      const id = Number(made.lastInsertRowid);
      this.prepare('INSERT INTO guild_members(character,guild,rank,joined) VALUES(?,?,1,?)').run(
        leader,
        id,
        now,
      );
      return id;
    });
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
  /** The storage a player's characters share. */
  vault(c: Character): Storage {
    this.commit();
    const row = this.prepare('SELECT id,meso FROM vaults WHERE account=? AND world=?').get(
      c.account,
      c.world,
    ) as { id: number; meso: number } | undefined;
    return row
      ? { meso: row.meso, items: this.items('vault', row.id).map(itemOf) }
      : { meso: 0, items: [] };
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
    return this.now(() => {
      const id = Number(
        this.prepare(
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
        ).lastInsertRowid,
      );
      this.keep([this.write(c), { place: 'listing', id, items: [item] }]);
      return id;
    });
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
  /** Anonymous public sales. The optional item ID limits comparisons to one product. */
  prices(world: number, item?: number) {
    const rows = this.prepare(
      `SELECT item,name,quantity,price,sold,buyer IS NULL AS legacy
      FROM market_sales WHERE world=? ${item === undefined ? '' : 'AND item=?'}
      ORDER BY sold DESC,id DESC LIMIT 30`,
    ).all(world, ...(item === undefined ? [] : [item]));
    return rows as unknown as {
      item: number;
      name: string;
      quantity: number;
      price: number;
      sold: number;
      legacy: number;
    }[];
  }
  /** Private Trading Post receipts are scoped to this character's ID. */
  receipts(c: Character) {
    const rows = this.prepare(
      `
      SELECT * FROM (
        SELECT item,name,quantity,price,sold,id,1 AS sale,buyer_name AS other,proceeds,buyer IS NULL AS legacy
        FROM market_sales WHERE seller=? AND world=? ORDER BY sold DESC,id DESC LIMIT 30)
      UNION ALL SELECT * FROM (
        SELECT item,name,quantity,price,sold,id,0 AS sale,seller_name AS other,0 AS proceeds,0 AS legacy
        FROM market_sales WHERE buyer=? AND world=? ORDER BY sold DESC,id DESC LIMIT 30)
      ORDER BY sold DESC,id DESC LIMIT 30`,
    ).all(c.id, c.world, c.id, c.world);
    return rows.map((r) => ({
      name: String(r.name),
      item: Number(r.item),
      quantity: Number(r.quantity),
      price: Number(r.price),
      sold: Number(r.sold),
      sale: !!r.sale,
      other: String(r.other),
      legacy: !!r.legacy,
      ...(r.sale ? { proceeds: Number(r.proceeds) } : {}),
    }));
  }
  /** Rank the last committed characters. Never force saves to satisfy a read. */
  playerRanks(world: number, family?: number) {
    const list = this.prepare(
      `SELECT c.name,c.job,c.level FROM characters c
      JOIN accounts a ON a.id=c.account WHERE c.world=? AND a.admin=0 AND a.banned<=?
      AND ${family === undefined ? 'c.job BETWEEN 0 AND 499' : 'c.job / 100 = ?'} ORDER BY c.level DESC,c.id LIMIT 30`,
    ).all(world, Date.now(), ...(family === undefined ? [] : [family]));
    let rank = 1;
    return list.map((r, index) => {
      if (index && r.level !== list[index - 1]!.level) rank = index + 1;
      return { rank, name: String(r.name), job: Number(r.job), level: Number(r.level) };
    });
  }
  marketListing(id: number, world: number) {
    const row = this.prepare('SELECT * FROM market WHERE id=? AND world=?').get(id, world);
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
    return this.now(() => {
      const done = this.prepare(
        "UPDATE market SET status='sold', buyer_name=?, proceeds=?, closed=? WHERE id=? AND status='open' AND expires>? AND world=? AND seller<>?",
      ).run(buyer.name, proceeds, now, id, now, buyer.world, buyer.id).changes;
      if (!done) return false;
      if (
        this.waiting.has(buyer.id) ||
        !this.keep([this.write(buyer), { place: 'listing', id, items: [] }])
      )
        throw Error('Could not transfer purchase');
      this.prepare(
        `INSERT INTO market_sales(world,seller,buyer,seller_name,buyer_name,item,name,quantity,price,proceeds,sold)
        SELECT world,seller,?,seller_name,buyer_name,item,name,json_extract(state,'$.quantity'),price,proceeds,closed
        FROM market WHERE id=?`,
      ).run(buyer.id, id);
      return true;
    });
  }
  /** Close a listing the seller takes back or collects, with the seller's updated character. */
  settleListing(id: number, seller: Character, from: Listing['status'][], now: number) {
    return this.now(() => {
      const done = this.prepare(
        `UPDATE market SET status='done', closed=? WHERE id=? AND seller=? AND status IN (${from.map(() => '?').join(',')})`,
      ).run(now, id, seller.id, ...from).changes;
      if (done) this.keep([this.write(seller), { place: 'listing', id, items: [] }]);
      return !!done;
    });
  }
  addReport(author: number, target: number, type: number, description: string) {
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
    const { checkpoints } = this;
    this.checkpoints = undefined;
    void checkpoints?.terminate();
    this.commit();
    this.db.close();
  }
}
