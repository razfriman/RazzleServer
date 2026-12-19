# Playtest operations

Run commands from the project root with Node 24 and the pinned pnpm version. The defaults bind to loopback. Use disposable accounts and a separate database for tests.

## Back up and restore

```sh
mkdir -p backups
pnpm backup "backups/razzle-$(date +%Y%m%d-%H%M%S).sqlite"
```

The command uses the database selected by `RAZZLE_CONFIG` or the default configuration. It reads a consistent SQLite snapshot while the server is running, checks integrity and foreign keys, and publishes to an unused path. The destination filesystem must support hard links. Keep snapshots private and outside version control. They include account password digests, characters and reports.

1. Stop the server. Preserve the current database and its WAL and SHM files together.
2. Copy the verified snapshot to a **new** database filename in a writable directory. Avoid reusing old WAL or SHM files.
3. Set `RazzleServerConfig.Database` to the new path in a copy of the configuration. Start with `RAZZLE_CONFIG=path/to/restored.json pnpm start`.
4. Verify a known account, quest, inventory, storage and wallet. Keep the old files until the restore has been checked. Roll back by stopping the server and selecting the old configuration.

[The backup test](../test/backup.test.ts) opens the restored file, checks a saved quest and point balance under WAL, and verifies overwrite protection.

## Instrumentation and load

Set `MetricsIntervalSeconds` to a positive integer up to 3600 in `RazzleServerConfig` for JSON logs. Zero disables periodic logging. The process reports cumulative connections accepted and refused, bad input, failures, messages and bytes in each direction, and slow readers. It also reports signed-in accounts, memory, per-channel activity and the interval's p99 event-loop delay. Monster counts cover public fields. Private runs have a separate instance count.

```sh
pnpm check
pnpm build
pnpm audit:game
pnpm smoke 100
pnpm soak 32 90
pnpm bench
```

The smoke and soak commands start their own server on a free port with in-memory saves, and sign in browser players over WebSockets. Smoke checks all-to-all chat. Soak accepts 2–100 players and a duration in seconds. Each round, every player walks and sends a chat line, and the test waits until everyone has received every line. The reported p95 measures the time to complete a whole round on loopback, including the test players. Compare runs with the same player count, hardware and Node version. Watch for sustained memory growth, errors, unexpected disconnects and rising delays.

These tests omit graphical rendering, WAN conditions and production disk load. Benchmark your intended workload separately before choosing connection limits. Run one server process per database.
