# Runtime architecture

## How a player connects

[The web server](../src/browser/host.ts) serves the browser client from `web/` and `dist/client/`, the original client's art and sound under `/wz/`, and one WebSocket route, `/play`. Only a page from the game's own origin may open `/play`. On a loopback address the `Host` header must also name this machine or one of `PublicHosts`, which stops other websites reaching the game through DNS rebinding.

Each connection is a browser session. It validates every incoming [command](../src/browser/messages.ts) against a schema, allows about 100 commands a second, and closes the connection on malformed input. Sign-in checks the password, then claims the account in the [runtime](../src/server/runtime.ts) so it can play from one connection at a time; the claim is released when the connection closes. The session then lists characters, creates them, and enters one into a channel of the first world. A connection that stops reading is dropped once 1 MiB of messages is waiting for it.

## From commands to game logic

The game logic is written as handlers for the original v40b request layouts, and its results are v40b response layouts. That keeps the [handler table](../src/game/handlers.ts) and its tests unchanged and gives every feature one implementation. [Adventure](../src/browser/adventure.ts) sits between the browser and the game: it turns each command into a request for the player's handler, and reads each response the game sends that player into a browser event, such as a chat line, an NPC dialogue or a stat change. These messages never leave the process; they are not encrypted and no socket carries them.

The server simulates the player's movement against the map's footholds 30 times a second and sends each player a snapshot of everyone and everything nearby with each tick. The browser draws 50 ms behind the newest snapshot and moves things smoothly between snapshots. The first player on a map drives its monsters with the [herd](../src/browser/mobs.ts), which uses each monster's own speed and the original client's stand, walk and turn timing.

## Message processing and benchmarks

Writers start at 48 bytes by default. Pass a capacity hint for predictable larger responses. A response sent to everyone on a map is built once and shared, because readers never change it.

Run `pnpm bench` repeatedly under the same Node version and machine load. The [benchmark](../test/bench.ts) reports median nanoseconds to read and write a short chat response, and how many bytes 20,000 of them keep alive. It then signs in 16 browser players on one map, has one walk back and forth, and reports how evenly another player's frames arrive (median and 95th-percentile gap, ideally about 33 ms) and how many bytes each player receives a second. Last, 24 players hunt on Henesys Hunting Ground I (about 40 monsters), walking, jumping and attacking for ten seconds; it reports how busy the event loop was (`huntEventLoopPercent`, which includes the players' own sockets in the same process) and the bytes each player receives a second. Real network latency and rendering need separate measurement.

## Channel and field ownership

Each channel maintains its own player index and creates a field on first use. The fields share static cache definitions. Live monsters, drops, shops, controllers, respawn timers and players belong to the field. One channel cannot see another channel's live objects. A world-scoped lookup handles whispers.

A one-second timer processes respawns, drop expiry, buffs, events, ships and trade timeouts. The web server's 30 Hz timer moves players and monsters and checks that connections are alive. An empty field can be evicted after two minutes once pending respawns are resolved. The first player on a field drives its monsters; control passes on when that player leaves.

The server runs on a single Node event loop. A game handler completes synchronously before the next command can change the same state. Account hashing is asynchronous. SQLite writes and broadcasts to crowded maps can limit throughput. Use the smoke command to compare changes under the same conditions. A distributed deployment would need shared account leases, durable writes and routed world messages. Running multiple copies against the same database is unsupported.

## Durable state

SQLite uses WAL mode. A character row holds a JSON snapshot and indexed ownership and name fields. SQLite enforces case-insensitive name uniqueness per world. An account can create three characters per world. Each account has one vault per world.

A successful game action marks its character dirty, and the character is saved after the action. Pure movement and chat require no character write. Storage changes commit the character and vault together. Trades and player shops validate proposed snapshots and commit the pair in a single transaction before delivering inventory changes. Pending offers, active buffs, drops and monsters are transient.

## Game data

The runtime reads the JSON tables under `Data/DataCache`. `src/wz/extract.ts` builds them from a client (`pnpm data`), and `test/extract.test.ts` checks that the shipped tables are exactly what the v40b `Data.wz` holds. `src/wz/archive.ts` reads both a single `Data.wz` and the split files of later clients, detecting the version and the GMS or KMS string key; `test/wzwriter.ts` writes small keyed archives so tests cover every layout without client files. The archive adds what the cache lacks, such as ladders and ropes. Zero-valued properties are often omitted in this data. Map 0 and portal 0 are valid. New numeric identifiers should be tested against the v40 cache before adding content.

The original application stored 3,069 loot entries separately in `RazzleServer/InitialData/loot.json`. The same file now lives at `Data/DataCache/Loot.cache`. Chance uses a one-million-point scale. Meso entries apply the world's quantity multiplier after rolling.

An optional local supplement reads numeric rows from an OdinMS-style monsterdrops dump.

```sh
RAZZLE_DROP_SQL="REFERENCE/OdinMS v55/odinms.sql" pnpm start
```

The importer reads text, filters unknown monsters and unsupported items, and preserves the v40 rule when both sources specify the same item. Supplemental chance values are interpreted as denominators. The file remains external and no SQL from it executes. Check the source license before distributing imported data.

## Game routing and instance isolation

The web server owns sign-in and character selection. The [game handler table](../src/game/handlers.ts) covers every other declared request; the original client's sign-in, channel and Cash Shop requests are listed there with no route. Validate state, permissions, field membership, range and quantities before changing live state. Each handler receives a reader for one request and the signed-in player.

Channels within a world share a [social directory](../src/game/social.ts). Parties use character IDs and resolve online players on demand. Leaving the game removes a member. If the leader leaves, the party disbands.

A channel owns public fields by map ID and a separate set of [private instances](../src/game/instance.ts). Two parties entering the same map template get different monsters, drops, timers and participants. A party quest ends for the group on cancellation, disconnect or timeout. The channel clock and random source can be replaced in tests.

The store upgrades previous TypeScript databases to schema version 8 and rejects newer versions. Version 7 clears progress saved under the hand-written quests that came before v55's, which reuse some of their IDs. Version 8 turns Cash Shop points into NX, ten to the old point, as prices moved to v55's own catalogue. Buddy requests, reputation limits and account wallets have dedicated tables. Quests and equipment upgrades live in character snapshots. A locker transfer commits inventory and wallet together. A gift commits both wallets together. Parties, invitations, messenger rooms and private fields are transient. Reconnecting from a saved private field sends the character to a public map.

See [operations](operations.md) for backup, recovery and load tests.
