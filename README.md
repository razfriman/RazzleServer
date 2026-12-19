<h1 align="center">
  <img src="docs/brand/razzle-logo.png" alt="RazzleServer" width="430">
</h1>

A TypeScript server targeting MapleStory v40b. Node.js 24 runs the source directly. Login, channels, the shop listener, NPC scripts and SQLite storage run in one process.

**Compatibility status** — The automated suite connects over TCP and exercises a starter playthrough. The original Windows v40b client remains unverified. See [feature coverage and the client test checklist](docs/features.md) before hosting a playtest.

## Play in the browser

With Node.js 24 and pnpm installed, run the following from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm play
```

Open [RazzleServer](http://127.0.0.1:3000), choose **Play now**, and create a character. Press **E** to meet KIN and choose **Travel → Training grounds**. The [browser guide](docs/browser.md) covers controls, guest saves, shared TCP play and current limitations.

## Start the standalone TCP server

Use Node.js 24 and pnpm 11.9.0. The repository pins pnpm in `package.json`. If pnpm is missing, run `corepack enable pnpm` first. From the repository root, run the following commands.

```sh
pnpm install --frozen-lockfile
pnpm start
```

The default configuration listens on loopback. Login uses TCP 8484, Tespia channels use 7575–7577, and the shop uses 8787. Supply your own compatible v40b client. The server uses the checked-in data cache and needs no WZ files, reference projects or external database. For the browser client, place your v40b `Data.wz` at `Data/WZ/Data.wz` to play with the client's own art, music, sound effects and ladders. See the [browser guide](docs/browser.md#original-client-art-and-sound).

1. Connect to `127.0.0.1:8484`. For a new account, submit the same username and password twice on the same connection. The first attempt returns the unknown-account response. Use a unique test password.
2. Choose Tespia, select a channel and create a character. Account names accept 3–16 letters, digits or underscores. Character names accept 4–12 letters or digits.
3. Talk to the guide in the starting room. Accept the potions and choose **Travel → Training grounds**. Hunt snails, pick up drops and speak to a guide again after five kills.
4. Use the guide or a town taxi to reach **Job instructors**. The first advancement opens at level 8 for magicians and 10 for other classes. The next choices open at levels 30 and 70.

Use `!where` to see the map, channel and kill count, `!town` to use the map's return destination and `!help` for commands. Press Ctrl+C to shut down.

### Run without a client

```sh
pnpm check
pnpm smoke 32
pnpm bench
pnpm build
```

The checks run strict TypeScript, formatting and tests. The smoke test starts an isolated loopback server with an in-memory database and ephemeral ports. It registers the requested number of simulated players, enters one field and verifies every player receives every chat message. It accepts 2–100 players. The compiled entry point is `node dist/main.js`.

Run `pnpm bench` to compare [packet processing, buffer use and TCP latency](docs/architecture.md#packet-processing-and-benchmarks) across changes. It prints JSON and uses an isolated in-memory database.

### Accounts and saves

The server creates `Data/DB/razzle.sqlite` on first boot. It stores salted scrypt password digests, characters, shared vaults and player reports. Use a new database for this version. The previous EF Core database has a different schema and is left untouched. Stop the server before copying a database backup.

New accounts default to male characters and ordinary player access. Set both fields explicitly for an existing account with the local CLI. Changes take effect on the next login and leave existing characters unchanged.

```sh
pnpm account myaccount female player
pnpm account myaccount male admin
```

Administrators can use `!map 40000` and `!item 2000000 5`, and in the browser the Admin window (`` ` ``) to spawn monsters, give items, warp, edit their character and change [live settings](#live-settings). Disable `EnableAutoRegister` after provisioning accounts for a closed playtest.

### Configuration

Edit [Data/appsettings.json](Data/appsettings.json) or set `RAZZLE_CONFIG` to a different JSON file with the same structure. Paths are relative to the working directory. Startup validates the settings in [src/config.ts](src/config.ts).

| Setting | Meaning |
| --- | --- |
| Bind | IPv4 address for every listener. Overridden by `RAZZLE_BIND`. |
| Advertise | Optional IPv4 address returned during transfers. Defaults to the accepted socket's local address. Overridden by `RAZZLE_ADVERTISE`. |
| LoginPort, ChannelPort, ShopPort | Dedicated login and shop ports plus the first of a contiguous range of channel ports. |
| Worlds | Each world has a unique numeric ID. Channels use zero-based indices within each world. Ports advance across worlds in configuration order. |
| ExperienceRate, MesoRate, DropRate | Per-world multipliers for experience, currency quantity and drop probability. |
| DefaultMapId | Starting field. The supplied guide is on map 180000000. |
| EnableMultiLeveling | Allow a single award to cross more than one level. |
| PingTimeout, MaxConnections | Pong deadline in seconds and total socket limit, including pending transfers. |
| CacheFolder, Database | Paths to the cache directory and SQLite file. Use `:memory:` for disposable saves. |
| ClientArchive | Optional path to the v40b client's `Data.wz`, default `Data/WZ/Data.wz`. Overridden by `RAZZLE_WZ`. Supplies browser art, sound, ladders and ropes. |

#### Live settings

Administrators can change these while the server runs, from any client. Changes apply at once and are written back to the settings file, keeping everything else in it as it was. If the file cannot be written, as with the read-only Docker mount, the change lasts until the next restart and the administrator is told so.

| Chat name | Setting | Applies to |
| --- | --- | --- |
| `exp`, `meso`, `drop` | ExperienceRate, MesoRate, DropRate (0–1000, decimals allowed) | The administrator's world. Everyone in the world is told. |
| `ticker` | TickerMessage, the scrolling message, up to 200 characters | The world. It updates for everyone at once. |
| `creation` | EnableCharacterCreation | The world. |
| `register`, `multilevel`, `trials` | EnableAutoRegister, EnableMultiLeveling, RequireJobTrials | The whole server. |

In chat, `!settings` lists them and `!set <name> <value>` changes one, for example `!set exp 2`, `!set ticker Double EXP all weekend` or `!set trials off`. In the browser, **Admin → Server** has the same settings with rate presets. Any player can type `!rates` to see their world's rates. Ports, worlds, channels and paths still need a restart.

Use a trusted network for playtesting. The legacy protocol relies on client movement and damage reports. The transfer request carries a character ID and is matched to a short-lived server record, source address and destination listener. Clients sharing an address cannot be distinguished by address alone.

### Docker

```sh
docker compose up --build
```

Compose publishes loopback ports and persists saves in the `saves` volume. When changing ports or channel count, also adjust the published ports. The configuration file is mounted read-only. The image runs as the Node user.

### Extending the server

- [NPC scripting guide](docs/scripting.md) covers prompts, rewards and adding scripts.
- [Architecture](docs/architecture.md) explains session ownership, field lifetimes, persistence and data imports.
- [Feature coverage](docs/features.md) lists implemented systems, limitations and client acceptance checks.

Use `pnpm dev` for restart-on-change development and `pnpm format` before submitting changes. Restarting disconnects players.

The C# implementation is preserved at Git revision `46bf198`. The local `REFERENCE/` directory is ignored by Git and excluded from the Docker build. The server code is distributed under the [MIT license](LICENSE).
