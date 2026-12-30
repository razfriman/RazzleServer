# Runtime architecture

## How a player connects

[The web server](../src/browser/host.ts) serves the browser client from `web/` and `dist/client/`, the original client's art and sound under `/wz/`, and one WebSocket route, `/play`. Only a page from the game's own origin may open `/play`. On a loopback address the `Host` header must also name this machine or one of `PublicHosts`, which stops other websites reaching the game through DNS rebinding.

Each connection is a browser session. It validates every incoming [command](../src/browser/messages.ts) against a schema, allows about 100 commands a second, and closes the connection on malformed input. Sign-in checks the password, then claims the account in the [runtime](../src/server/runtime.ts) so it can play from one connection at a time; the claim is released when the connection closes. Signing in again with the right password takes the account over: the older page saves, ends and says why. The session then lists characters, creates them, and enters one into a channel of the first world. A connection that stops reading is dropped once 1 MiB of messages is waiting for it.

Limits belong to the visitor, not the socket. A [visitor](../src/server/visitors.ts) is the address a request came from, or the one a proxy listed in `TrustedProxies` passes on; a whole IPv6 /64 counts as one. Each may hold `MaxConnectionsPerVisitor` connections, and has an allowance of failed sign-ins, new accounts and art requests that refills steadily. Playing on the server's own machine has no such limits.

## When something fails

A command is carried out whole or not at all: the character and vault are copied first and put back if a handler throws, and the player is told that nothing changed. One failure doesn't end the game; five in a minute close the connection. On the world clock, each map, player, party quest and event runs on its own, so a fault in one is logged, counted in `failures` and skipped while the rest carry on.

Every stack of items has a `uid` that it keeps wherever it goes. Commands name items by it, so a click on a bag that has changed since can never act on a different item.

## From commands to game logic

The game speaks to a player's session in [signals](../src/game/signals.ts): small typed values that say what happened, such as `{ type: 'say', id, text }` or `{ type: 'stats' }`, never how it looks. [Adventure](../src/browser/adventure.ts) sits between the browser and the game. It turns each validated command into a call to an ordinary game function, such as `sell(player, item, n)`, and each signal into the event the page draws, reading anything larger from the live game. Every call goes through `Player.act`, which keeps one set of rules for who may do what: the dead can only talk and leave, and someone trading or minding a stall can move and chat but not open their bag. It then saves what changed. To add an action, write the game function, call it from `Adventure`, and add a signal only if the existing ones can't say what happened.

The server simulates the player's movement against the map's footholds 30 times a second and sends each player what changed nearby with each tick: rows for whoever moved, names and looks when they first come into view or change, and the ids of what left. Frames are binary: each number that changed goes out as its difference from the one the browser has, which usually fits in a byte ([layout](../src/browser/frames.ts)). Everything else is JSON. The large reports, on the character and bag, the quests and the people around, go out whole once and then as [changes](../src/browser/reports.ts), and the page [puts them back together](../src/client/wire.ts). All that a tick sends one player leaves in a single write. The browser keeps the rest and draws other players and monsters slightly behind the newest snapshot, moving them smoothly between snapshots: 50 ms on a steady connection, up to 220 ms on one whose messages arrive unevenly. Each map moves its own monsters with its [herd](../src/game/herd.ts), which uses each monster's own speed and the original client's stand, walk and turn timing; a map with nobody on it doesn't move them. One clock drives everything: on each tick the monsters move, then the players, then the frames go out, and once a second each channel also runs its events, respawns and timers, on a different tick from the other channels. Every roll on a channel comes from the channel's own [dice](../src/game/dice.ts), so a test that seeds them sees the same fight every time.

## Message processing and benchmarks

### Your own character

Your own character doesn't wait for the server. The [movement code](../src/client/physics.ts) runs on both sides, and the browser's [predictor](../src/client/predict.ts) moves the character as a key is pressed. It numbers each movement key. With its snapshots the server reports the character's exact state, the last key it had reached and how many ticks ago that was. The browser compares that with where it had the character at that moment. If they differ (a blow, a slow, a portal), it takes the server's state, replays the keys pressed since and works the difference off over about a tenth of a second. The server still decides everything: a changed browser only shows its own player something untrue.

### The page

The page is a set of small modules without a bundler. [state.ts](../src/client/state.ts) holds what it knows: the server's last word on everything, and the parts there is one of, such as the scene and the desk. [page.ts](../src/client/page.ts) holds the helpers for building it. These two import none of the windows, so they load first; everything else may import anything, as long as it only uses it once the page is running. Each window or subject has a file of its own, [connection.ts](../src/client/connection.ts) passes on what arrives, and [main.ts](../src/client/main.ts) starts it all.

The [renderer](../src/client/scene.ts) draws only what is in view, and [keeps](../src/client/kept.ts) names, bars, balloons and composed characters as finished pictures instead of painting them every frame. A kept picture's key must name everything it shows. Both of the field's canvases [match the screen pixel for pixel](../src/client/screen.ts). Names, balloons, damage numbers and bars are on a canvas of their own above the art, so they stay sharp whatever happens to the art below: on a dense screen that stays slow, the page [draws the art with fewer pixels](../src/client/sharpness.ts), and goes back if that doesn't help. PNG compression of client art runs off the main thread, because one large background takes longer than a step of the game.

At 2,560 pixels across, with Henesys and 60 monsters in view, a frame takes the page under 1 ms of the 16.7 it has, so there is no reason to move the drawing to WebGL.

### Art

A character is made of up to 400 tiny pictures and a town of some 200, so asking for them one at a time took far longer than sending them. The page asks for [packs](../src/client/packs.ts) instead: every picture of one piece of clothing, one tile set, one of a monster's actions. Packs follow the client's own folders, so maps and characters that share art share its packs. They are unpacked as they arrive, and pictures are drawn before the rest of their pack is in. A map seldom uses everything in its scenery's packs, so pictures above 32,000 pixels stay out and are fetched alone by the maps that use them. On a walk through 20 maps that makes 566 requests in place of 1,387, for 7% more data.

[The art server](../src/browser/artserver.ts) names everything it serves with one version, made from the client's files, the code that reads them, and any replacement art. The page learns the version before it asks for anything, and what it asks for by version the browser keeps for good. Changing any of them changes the version. The page's code works the same way under `/build/<build>/`. Replacement drawings are the exception: they are checked again after a minute, so a redrawn file shows without a restart.

### Lost connections

When a connection drops without being closed, the player stands still in the game for `ReconnectSeconds` (30 by default). They can still be hurt. The page keeps trying to connect and presents the ticket it was given on entering, which works once and brings back the same game, party quest included. If the time is up or the server restarted, the page signs in again and enters with the same character, using the sign-in it holds in memory while it is open. Closing the page or leaving ends the game at once. A page left open across an update reloads itself, because the greeting names the build of the page's code.

Run `pnpm bench` repeatedly under the same Node version and machine load. The [benchmark](../test/bench.ts) signs in 16 browser players on one map, has one walk back and forth, and reports how evenly another player's frames arrive (median and 95th-percentile gap, ideally about 33 ms) and how many bytes each player receives a second. Last, 24 players hunt on Henesys Hunting Ground I (about 40 monsters), walking, jumping and attacking for ten seconds; it reports how busy the event loop was (`huntEventLoopPercent`, which includes the players' own sockets in the same process) and the bytes each player receives a second. Real network latency and rendering need separate measurement.

## Channel and field ownership

Each channel maintains its own player index and creates a field on first use. The fields share static cache definitions. Live monsters, drops, shops, respawn timers and players belong to the field. One channel cannot see another channel's live objects. A world-scoped lookup handles whispers.

The web server moves monsters and players in fixed steps, 30 a second, and checks that connections are alive. Once a second the same clock processes respawns, drop expiry, buffs, events, ships and trade timeouts. If the process falls behind, it catches up by at most a few steps. An empty field can be evicted after two minutes once pending respawns are resolved.

The server runs on a single Node event loop. A game handler completes synchronously before the next command can change the same state. Account hashing is asynchronous. SQLite writes and broadcasts to crowded maps can limit throughput. Use the smoke command to compare changes under the same conditions. A distributed deployment would need shared account leases, durable writes and routed world messages. Running multiple copies against the same database is unsupported.

## Durable state

A successful game action marks its character as changed. Once a second, right after a tick's frames have gone out, [the store](../src/server/store.ts) saves every changed character in one transaction, so an item that changed hands is saved with its new owner and without its old one. Trades, Cash Shop and Trading Post purchases and fame are saved at once, together with whatever was waiting. Pure movement and chat require no character write. If the server process crashes, at most the last second is lost. A power cut can lose the last few seconds, but doesn't corrupt the database. Pending offers, active buffs, drops and monsters are transient.

[The tables](../src/server/schema.ts) keep every item as a row of its own, in exactly one place: a character's bag, an account's storage or Cash Shop locker, or a listing. Its `uid` is unique, so the database refuses to save a copy; the server reports the attempt and carries on. A save writes only the items that changed. The rest of a character is a JSON column beside the fields that need indexes. One character that can't be saved is reported and tried again, and doesn't hold back the others. Names are unique per world, ignoring case. An account can create three characters per world and has one vault per world.

SQLite uses WAL mode with `synchronous=NORMAL`, so a commit doesn't wait for the disk. Moving the log into the database does, so [another thread](../src/server/checkpoint.ts) does that every five seconds. There are no migrations yet: the server refuses a database from before this layout and leaves it unchanged.

## Game data

The runtime reads the JSON tables under `Data/DataCache`. `src/wz/extract.ts` builds them from a client (`pnpm data`), and `test/extract.test.ts` checks that the shipped tables are exactly what the v40b `Data.wz` holds. `src/wz/archive.ts` reads both a single `Data.wz` and the split files of later clients, detecting the version and the GMS or KMS string key; `test/wzwriter.ts` writes small keyed archives so tests cover every layout without client files. The archive adds what the cache lacks, such as ladders and ropes. Zero-valued properties are often omitted in this data. Map 0 and portal 0 are valid. New numeric identifiers should be tested against the v40 cache before adding content.

The original application stored 3,069 loot entries separately in `RazzleServer/InitialData/loot.json`. The same file now lives at `Data/DataCache/Loot.cache`. Chance uses a one-million-point scale. Meso entries apply the world's quantity multiplier after rolling.

An optional local supplement reads numeric rows from an OdinMS-style monsterdrops dump.

```sh
RAZZLE_DROP_SQL="REFERENCE/OdinMS v55/odinms.sql" pnpm start
```

The importer reads text, filters unknown monsters and unsupported items, and preserves the v40 rule when both sources specify the same item. Supplemental chance values are interpreted as denominators. The file remains external and no SQL from it executes. Check the source license before distributing imported data.

## Game routing and instance isolation

The web server owns sign-in and character selection. Game functions take live objects (the player, an item in their bag, a monster on their map) that `Adventure` looks up from the identities a command names, so a stale or invented identity finds nothing. Each function still validates state, permissions, field membership, range and quantities before changing live state.

Channels within a world share a [social directory](../src/game/social.ts). Parties use character IDs and resolve online players on demand. Leaving the game removes a member. If the leader leaves, the party disbands.

A channel owns public fields by map ID and a separate set of [private instances](../src/game/instance.ts). Two parties entering the same map template get different monsters, drops, timers and participants. A party quest ends for the group on cancellation, disconnect or timeout. The channel clock and random source can be replaced in tests.

Buddy requests, reputation limits and account wallets have dedicated tables. Quest progress lives in the character's JSON column, and upgrades on the item's own row. A locker transfer commits inventory and wallet together. A gift commits both wallets together. Parties, invitations, messenger rooms and private fields are transient. Reconnecting from a saved private field sends the character to a public map.

See [operations](operations.md) for backup, recovery and load tests.

## Verifying frame performance and browser behavior

Run `pnpm bench:frames` for a deterministic comparison on the same machine and Node version. It measures building one shared field and encoding updates for 64 viewers, then replays one viewer's packets through the browser decoder in Node. The field contains 60 monsters and 150 drops. Every eighth player and every fourth monster moves. Compare the median of repeated runs and check the total byte count. No graphics, sockets, AI or persistence run in this measurement. To study allocation pressure separately, use `node --trace-gc-nvp test/bench-frames.ts`. Cumulative allocations include setup and differ from retained memory.

Rows are shared across viewers and frames while unchanged. The encoder replaces changed rows so a lagging viewer keeps an accurate baseline. The browser likewise treats expanded arrays as immutable, reusing an index when that group is unchanged. Cache entries for decoded sprites and audio are budgeted using estimated uncompressed bytes. Pack blobs use their compressed size. In-flight downloads, references from active scenes and the most recent oversized asset can exceed the cache budgets.

Run `pnpm bench:scene` for three headless Chrome trials of frame expansion, scene updates, interpolation and position tracking for 90 players, 60 monsters and 150 drops. Each trial warms up for 1,000 updates and times 12,000 more. To interleave two already built revisions, use `node test/bench-scene.ts ../baseline/dist/client dist/client`. These times exclude rendering and do not measure FPS. Both browser tools respect `RAZZLE_CHROME`.

Run `pnpm smoke:browser` with Chrome installed, or set `RAZZLE_CHROME` to a Chromium executable. This launches a local in-memory world, signs into the administrator portal, uses quick search, contacts a player, tests a map, publishes and reverses a temporary change, then creates and moves a guest. It uses the fallback artwork.
