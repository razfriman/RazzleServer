import type { DatabaseSync } from 'node:sqlite';

/** Counts on from the numbers of the databases before this layout, which ended at 8. */
const version = 9;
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
-- Every item there is, in exactly one place: a character's bag, an account's
-- storage or Cash Shop locker, or a listing. A copy of one can't be saved.
CREATE TABLE items(
  id INTEGER PRIMARY KEY, uid INTEGER NOT NULL UNIQUE,
  character INTEGER REFERENCES characters(id) ON DELETE CASCADE,
  vault INTEGER REFERENCES vaults(id) ON DELETE CASCADE,
  wallet INTEGER REFERENCES wallets(id) ON DELETE CASCADE,
  listing INTEGER REFERENCES market(id) ON DELETE CASCADE,
  item INTEGER NOT NULL, slot INTEGER NOT NULL, quantity INTEGER NOT NULL CHECK(quantity>=0),
  more TEXT NOT NULL,
  CHECK((character IS NOT NULL)+(vault IS NOT NULL)+(wallet IS NOT NULL)+(listing IS NOT NULL)=1)
) STRICT;
CREATE INDEX items_character ON items(character) WHERE character IS NOT NULL;
CREATE INDEX items_vault ON items(vault) WHERE vault IS NOT NULL;
CREATE INDEX items_wallet ON items(wallet) WHERE wallet IS NOT NULL;
CREATE INDEX items_listing ON items(listing) WHERE listing IS NOT NULL;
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
  // Additive to v9 so an existing installation keeps its saves.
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
