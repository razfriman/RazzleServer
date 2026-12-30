import type { DatabaseSync } from 'node:sqlite';

/** Counts on from the numbers of the databases before this layout, which ended at 8. */
const version = 9;
const mail = `
CREATE TABLE parcels(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender INTEGER REFERENCES characters(id) ON DELETE SET NULL,
  name TEXT NOT NULL, recipient INTEGER NOT NULL REFERENCES characters(id) ON DELETE RESTRICT,
  note TEXT NOT NULL, meso INTEGER NOT NULL CHECK(meso BETWEEN 0 AND 2147483647),
  created INTEGER NOT NULL, returned INTEGER NOT NULL DEFAULT 0 CHECK(returned IN (0,1)),
  CHECK(sender<>recipient)
) STRICT;
CREATE INDEX parcels_recipient ON parcels(recipient,returned);
CREATE INDEX parcels_sender ON parcels(sender,returned);
`;
const inventory = `
-- Every item there is, in exactly one place: a character's bag, an account's
-- storage or Cash Shop locker, a listing or a parcel. A copy of one can't be saved.
CREATE TABLE items(
  id INTEGER PRIMARY KEY, uid INTEGER NOT NULL UNIQUE,
  character INTEGER REFERENCES characters(id) ON DELETE CASCADE,
  vault INTEGER REFERENCES vaults(id) ON DELETE CASCADE,
  wallet INTEGER REFERENCES wallets(id) ON DELETE CASCADE,
  listing INTEGER REFERENCES market(id) ON DELETE CASCADE,
  parcel INTEGER REFERENCES parcels(id) ON DELETE RESTRICT,
  item INTEGER NOT NULL, slot INTEGER NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>=0),
  more TEXT NOT NULL,
  CHECK((character IS NOT NULL)+(vault IS NOT NULL)+(wallet IS NOT NULL)+(listing IS NOT NULL)+(parcel IS NOT NULL)=1)
) STRICT;
CREATE INDEX items_character ON items(character) WHERE character IS NOT NULL;
CREATE INDEX items_vault ON items(vault) WHERE vault IS NOT NULL;
CREATE INDEX items_wallet ON items(wallet) WHERE wallet IS NOT NULL;
CREATE INDEX items_listing ON items(listing) WHERE listing IS NOT NULL;
CREATE UNIQUE INDEX items_parcel ON items(parcel) WHERE parcel IS NOT NULL;
`;
const tables = `
CREATE TABLE accounts(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  salt BLOB NOT NULL, digest BLOB NOT NULL,
  gender INTEGER NOT NULL DEFAULT 0 CHECK(gender IN (0,1)), admin INTEGER NOT NULL DEFAULT 0,
  banned INTEGER NOT NULL DEFAULT 0, ban_reason TEXT NOT NULL DEFAULT '', muted INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL, seen INTEGER NOT NULL
) STRICT;
-- State is the rest of the character as JSON; what they carry is in items.
CREATE TABLE characters(
  id INTEGER PRIMARY KEY AUTOINCREMENT, account INTEGER NOT NULL REFERENCES accounts(id),
  world INTEGER NOT NULL, name TEXT NOT NULL COLLATE NOCASE,
  level INTEGER NOT NULL, job INTEGER NOT NULL, state TEXT NOT NULL,
  UNIQUE(world,name)
) STRICT;
CREATE INDEX roster ON characters(account,world);
CREATE TABLE vaults(
  id INTEGER PRIMARY KEY, account INTEGER NOT NULL REFERENCES accounts(id), world INTEGER NOT NULL,
  meso INTEGER NOT NULL CHECK(meso>=0), UNIQUE(account,world)
) STRICT;
CREATE TABLE wallets(
  id INTEGER PRIMARY KEY, account INTEGER NOT NULL REFERENCES accounts(id), world INTEGER NOT NULL,
  points INTEGER NOT NULL CHECK(points>=0), wishlist TEXT NOT NULL, UNIQUE(account,world)
) STRICT;
CREATE TABLE market(
  id INTEGER PRIMARY KEY, world INTEGER NOT NULL,
  seller INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE, seller_name TEXT NOT NULL,
  item INTEGER NOT NULL, name TEXT NOT NULL COLLATE NOCASE, tab INTEGER NOT NULL, state TEXT NOT NULL,
  price INTEGER NOT NULL CHECK(price>0), created INTEGER NOT NULL, expires INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','sold','returned','done')),
  buyer_name TEXT NOT NULL DEFAULT '', proceeds INTEGER NOT NULL DEFAULT 0, closed INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX market_open ON market(world,status,tab,id);
CREATE INDEX market_seller ON market(seller,status);
${mail}
${inventory}
CREATE TABLE buddies(
  sender INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  recipient INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  accepted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(sender,recipient), CHECK(sender<>recipient)
) STRICT;
CREATE INDEX buddies_recipient ON buddies(recipient);
CREATE TABLE fame(
  giver INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  recipient INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  at INTEGER NOT NULL, PRIMARY KEY(giver,recipient)
) STRICT;
CREATE TABLE guilds(
  id INTEGER PRIMARY KEY, world INTEGER NOT NULL, name TEXT NOT NULL COLLATE NOCASE,
  leader INTEGER NOT NULL, notice TEXT NOT NULL DEFAULT '', capacity INTEGER NOT NULL DEFAULT 10,
  points INTEGER NOT NULL DEFAULT 0, emblem TEXT NOT NULL DEFAULT '', titles TEXT NOT NULL,
  created INTEGER NOT NULL, UNIQUE(world,name)
) STRICT;
CREATE TABLE guild_members(
  character INTEGER PRIMARY KEY REFERENCES characters(id) ON DELETE CASCADE,
  guild INTEGER NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  rank INTEGER NOT NULL, joined INTEGER NOT NULL
) STRICT;
CREATE INDEX guild_roster ON guild_members(guild);
CREATE TABLE guild_posts(
  id INTEGER PRIMARY KEY, guild INTEGER NOT NULL REFERENCES guilds(id) ON DELETE CASCADE,
  parent INTEGER REFERENCES guild_posts(id) ON DELETE CASCADE,
  author INTEGER NOT NULL, author_name TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
  notice INTEGER NOT NULL DEFAULT 0, icon INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL, edited INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX guild_board ON guild_posts(guild,parent,id);
CREATE TABLE reports(
  id INTEGER PRIMARY KEY, author INTEGER NOT NULL, target INTEGER NOT NULL,
  type INTEGER NOT NULL, description TEXT NOT NULL, created INTEGER NOT NULL DEFAULT (unixepoch()),
  resolved INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE audit(
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL,
  action TEXT NOT NULL, detail TEXT NOT NULL
) STRICT;
CREATE TABLE asset_seen(
  path TEXT PRIMARY KEY, hits INTEGER NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL
) STRICT;
`;
/** Lay out a new database, or check that an old one is one of ours. */
export function prepare(db: DatabaseSync) {
  const found = Number(db.prepare('PRAGMA user_version').get()?.user_version);
  if (found > version) throw Error('The database was made by a newer version of this server.');
  const used = !!db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get();
  if (used && found < version)
    throw Error(
      'The database was made by an older version of this server, which kept saves differently. ' +
        'It has not been changed. Set Database to a new file to start afresh.',
    );
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=2000;');
  if (!used) db.exec(`BEGIN IMMEDIATE; ${tables} PRAGMA user_version=${version}; COMMIT;`);
  // v9 keeps a single UID namespace across all item owners. Widen its
  // one-owner constraint atomically, keeping every existing item and ID.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('items') WHERE name='parcel'").get()) {
    db.exec(`BEGIN IMMEDIATE;
      ${mail}
      ALTER TABLE items RENAME TO previous_items;
      DROP INDEX items_character;
      DROP INDEX items_vault;
      DROP INDEX items_wallet;
      DROP INDEX items_listing;
      ${inventory}
      INSERT INTO items(id,uid,character,vault,wallet,listing,item,slot,quantity,more)
        SELECT id,uid,character,vault,wallet,listing,item,slot,quantity,more FROM previous_items;
      DROP TABLE previous_items;
      COMMIT;`);
  }
  // Keep sale time and both character IDs even after the seller collects.
  // Old listings recorded buyer names only, so never grant personal access
  // by matching a name that might belong to a different player today.
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='market_sales'").get()) {
    db.exec(`BEGIN IMMEDIATE;
    CREATE TABLE market_sales(
      id INTEGER PRIMARY KEY, world INTEGER NOT NULL,
      seller INTEGER NOT NULL, buyer INTEGER, seller_name TEXT NOT NULL, buyer_name TEXT NOT NULL,
      item INTEGER NOT NULL, name TEXT NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>0),
      price INTEGER NOT NULL, proceeds INTEGER NOT NULL, sold INTEGER NOT NULL
    ) STRICT;
    INSERT INTO market_sales(world,seller,seller_name,buyer_name,item,name,quantity,price,proceeds,sold)
      SELECT world,seller,seller_name,buyer_name,item,name,json_extract(state,'$.quantity'),price,proceeds,closed
      FROM market WHERE status IN ('sold','done') AND buyer_name<>'';
    CREATE INDEX sales_recent ON market_sales(world,sold,id);
    CREATE INDEX sales_item ON market_sales(world,item,sold,id);
    CREATE INDEX sales_buyer ON market_sales(buyer,sold,id);
    CREATE INDEX sales_seller ON market_sales(seller,sold,id);
    CREATE INDEX player_rank ON characters(world,level DESC,id);
    CREATE INDEX family_rank ON characters(world,job / 100,level DESC,id);
    COMMIT;`);
  }
  // Additive to v9 so an existing installation keeps its saves.
  db.exec(`CREATE TABLE IF NOT EXISTS couples(
   id INTEGER PRIMARY KEY AUTOINCREMENT,
   first INTEGER NOT NULL UNIQUE REFERENCES characters(id) ON DELETE CASCADE,
   second INTEGER NOT NULL UNIQUE REFERENCES characters(id) ON DELETE CASCADE,
   venue INTEGER NOT NULL DEFAULT 0, reserved INTEGER NOT NULL DEFAULT 0,
   married INTEGER NOT NULL DEFAULT 0, CHECK(first<second)
  ) STRICT`);
  db.exec(`CREATE TABLE IF NOT EXISTS content_revisions(
    id INTEGER PRIMARY KEY, resource TEXT NOT NULL, payload TEXT NOT NULL,
    actor TEXT NOT NULL, at INTEGER NOT NULL, reason TEXT NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS content_history ON content_revisions(resource,id)`);
  db.exec(`CREATE TABLE IF NOT EXISTS world_edits(
    world INTEGER NOT NULL, channel INTEGER NOT NULL, map INTEGER NOT NULL, edits TEXT NOT NULL,
    PRIMARY KEY(world,channel,map)
  ) STRICT`);
  db.exec(`CREATE TABLE IF NOT EXISTS support_actions(
    audit INTEGER PRIMARY KEY REFERENCES audit(id) ON DELETE CASCADE,
    character INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
    quest INTEGER, snapshot TEXT
  ) STRICT;
  CREATE INDEX IF NOT EXISTS support_character ON support_actions(character, audit)`);
  // A commit goes to the write-ahead log without waiting for the disk, which
  // would hold up the whole game. A crash of the server loses nothing committed;
  // a power cut can lose the last moments, but never damages the database.
  db.exec('PRAGMA synchronous=NORMAL');
}
