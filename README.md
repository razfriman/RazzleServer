<h1 align="center">
  <img src="docs/brand/razzle-logo.webp" alt="RazzleServer" width="430">
</h1>

RazzleServer is a MapleStory v55–era game you play in the browser. One Node.js process runs the game world, NPC scripts, SQLite saves and the web server, and serves the browser client that draws the game.

## Play

With Node.js 24 and pnpm installed, run the following from the repository root. The repository pins pnpm 11.9.0 in `package.json`; if pnpm is missing, run `corepack enable pnpm` first.

```sh
pnpm install --frozen-lockfile
pnpm start
```

Open [RazzleServer](http://127.0.0.1:3000), choose **Play as guest**, enter a world and create a character. Press **E** to meet KIN and choose **Travel → Training grounds**. The [browser guide](docs/browser.md) covers controls, windows, hotkeys and admin tools. Press Ctrl+C to shut down.

The game runs on the checked-in data cache. For the original art, music, sound effects, ladders and ropes, copy a GMS v55 client's `.wz` files (`Base.wz`, `Character.wz`, `Map.wz`, `Mob.wz` and the rest) into `Data/WZ/`; without them the same v55-style interface uses painted backdrops and drawn stand-ins for characters, monsters, items and skills. See [Original client art and sound](docs/browser.md#original-client-art-and-sound).

### Game data from a client

The checked-in data cache is built from the GMS v55 client. `pnpm data` rebuilds it from `Data/WZ`, or builds one from another client:

```bash
pnpm data path/to/client Data/DataCacheOther
```

The first argument is a folder of split `.wz` files, as v55 ships, or a single older `Data.wz`. The reader detects the client's version and its string encryption (none, GMS or KMS) by itself, separately for folder names and for images, because some repacked clients mix them. Maps with their portals, footholds, seats, music and life, monsters with their attacks, items and equipment, NPCs, skills, monster skills and every name come from the client. Shops, storage fees, drop tables, quizzes and character creation are not in a client, so they are carried over from the current `CacheFolder`. To fill drop tables or shops for monsters and NPCs that have none, `pnpm drops` and `pnpm shops` read the drop and shop rows of a server's SQL dump as plain numbers (OdinMS `monsterdrops`, or Cosmic and HeavenMS `drop_data`, `shops` and `shopitems`) and keep only monsters, NPCs and items the client has:

```bash
pnpm drops path/to/drop-data.sql path/to/odinms.sql
pnpm shops path/to/shops-data.sql path/to/shopitems-data.sql
```

The checked-in drop tables were filled this way from Cosmic's GMS v83 data first and OdinMS's v40 data second, for the monsters v55 places that had none. Point `CacheFolder` at the new folder and `ClientArchive` at the client to play on it. `test/extract.test.ts` checks that the shipped cache is exactly what the v55 client holds.

1. Choose **Play as guest** for a guest save, or type an account name and password and choose **Log in**, or **Register** for a new account. Account names accept 3–16 letters, digits or underscores. Character names accept 4–12 letters or digits.
2. Talk to the guide in the starting room. Accept the potions and choose **Travel → Training grounds**. Hunt snails, pick up drops and speak to a guide again after five kills.
3. Use the guide or a town taxi to reach **Job instructors**. The first advancement opens at level 8 for magicians and 10 for other classes. The next choices open at levels 30 and 70.

Use `!where` to see the map, channel and kill count, `!town` to use the map's return destination and `!help` for commands.

### Checks and load tests

```sh
pnpm check
pnpm smoke 32
pnpm soak 16 60
pnpm bench
```

The checks run strict TypeScript, formatting and tests. The smoke test starts an isolated server with an in-memory database on a free port, signs in the requested number of browser players (2–100) over WebSockets, puts them on one map and verifies every player receives every chat message. The soak test keeps players walking and chatting for the given number of seconds. Run `pnpm bench` to compare [message handling and frame delivery](docs/architecture.md#message-processing-and-benchmarks) across changes. Each prints JSON.

To build or test a feature with real clients but no screenshots, start the server with `pnpm probe`. Every browser page then reports its whole game state as JSON and takes scripted actions over a local `/debug` API, and the server can start headless clients of its own. See [The probe](docs/probe.md).

### Accounts and saves

The server creates `Data/DB/world.sqlite` on first boot. It stores salted scrypt password digests, characters, items, shared vaults and player reports. Databases from earlier versions, such as `Data/DB/razzle.sqlite`, have a different layout and are left untouched. Stop the server before copying a database backup.

New accounts default to male characters and ordinary player access. Set both fields explicitly for an existing account with the local CLI. Changes take effect on the next login and leave existing characters unchanged.

```sh
pnpm account myaccount female player
pnpm account myaccount male admin
```

Administrators can use `!map 40000` (with a portal name to arrive there, as in `!map 101030104 east00`) and `!item 2000000 5`, and in the browser the Admin window (`` ` ``) to spawn monsters, give items, warp, edit their character (job, level, stats, skills) and change [live settings](#live-settings). Its Character tab can also master every skill, put on the best gear for the job (for the character's level or the best in the game, each piece with the best roll), or max out a character in one click: level 200, top main stat, Max HP and MP, every skill and the best gear. Disable `EnableAutoRegister` after provisioning accounts for a closed playtest.

#### Admin portal

Open [the admin portal](http://127.0.0.1:3000/admin) and sign in with an administrator's game account. Other accounts are refused. It has:

- **Overview**: players online, account and character totals, open reports, bans, uptime and memory, each world's rates, ticker and channels, and the latest administrator actions.
- **Players online**: everyone playing in every world, with level, job, map and channel. Mute, kick or open their account from here.
- **Accounts**: search by account or character name. An account shows when it joined and last signed in, its characters with level, job, map and mesos, and its bans and mutes. From there you can make it an administrator or remove the role, kick, mute, ban for a time or for good with a reason, lift bans and mutes, and set a new password. Role changes apply at once, even to a player in the game.
- **Reports**: open player reports, to look up and resolve.
- **Audit log**: every administrator action from the game and the portal, searchable, newest first. Portal actions are logged as `<account> (portal)`, including each sign-in.
- **Settings**: the [live settings](#live-settings) for each world, and an announcement box for a gold banner.
- **Assets**: the [asset tracker](#replacement-art-and-sound).

The portal answers only on the hosts the game itself does (this machine, or the names in `PublicHosts`), and only the portal's own pages can send it changes. Sessions use an HttpOnly, SameSite=Strict cookie and end after two hours without use, or at once if the account loses its administrator role or is banned. Eight failed sign-ins from one address lock it out for ten minutes. You cannot remove your own role or ban yourself. Set `EnableAdminPortal` to `false` to turn the portal off. Serve it over HTTPS, as with the game, before opening it to the internet.

#### Replacement art and sound

The plan is to replace the client's art and sound with our own, high-resolution or vector, a piece at a time. The asset tracker keeps count of all of it; nothing is converted automatically.

- **Where replacements go:** put each file in `assets/replacements` (the `ReplacementFolder` setting) under the asset's path in the client archive: `Mob/0100100.img/stand/0.png` replaces the Snail's first standing frame, and `Sound/UI.img/BtMouseClick.mp3` replaces the click sound. Images can be PNG, WebP, AVIF or SVG at any resolution: the game draws them in the original's box, so a 4× PNG or an SVG just looks sharper. Sounds can be MP3, OGG or WAV. When a PNG and an SVG both exist, the SVG wins.
- **Tracking:** the portal's **Assets** section lists all 185,000 or so images and sounds by category and by group (one monster, item, skill, hat or map object). For each it shows how much is redrawn, how much players have actually seen, and which files match no asset (usually a typo in the name). A group opens with each original beside its replacement.
- **Switching:** a group, or a single asset, can be set to use ours or keep the original, for example while a set is half done. Those choices and notes for whoever draws the group are saved in `manifest.json` in the replacement folder, so they can be committed with the art. Use **Rescan folder** after adding files.
- **Work lists:** **Download work list** saves JSON listing each asset's size, origin, frame timing, a link to the original image and the file name its replacement should have. Filter it to what still needs art, a category, a group, or the art players have seen but we haven't redrawn.
- **In the game:** each player picks under Settings → Art: **Original** (the client's art), **New** (ours where it exists, the default) or **Mark gaps** (ours where it exists, and everything still waiting for a replacement tinted pink).

### Configuration

Edit [Data/appsettings.json](Data/appsettings.json) or set `RAZZLE_CONFIG` to a different JSON file with the same structure. Paths are relative to the working directory. Startup validates the settings in [src/config.ts](src/config.ts).

| Setting | Meaning |
| --- | --- |
| Bind | IPv4 address the web server listens on. Default `127.0.0.1`, this machine only. Use `0.0.0.0` to let other machines connect. Overridden by `RAZZLE_BIND`. |
| WebPort | Web server port, default 3000. Overridden by `RAZZLE_WEB_PORT`. |
| PublicHosts | Host names a reverse proxy forwards to this server, such as `play.example.com`. Needed only when `Bind` is a loopback address. |
| Worlds | Each world has a unique numeric ID and a number of channels. The browser plays the first world. |
| ExperienceRate, MesoRate, DropRate | Per-world multipliers for experience, currency quantity and drop probability. |
| SpawnRate | Per-world multiplier for how fast killed monsters come back: 2 halves each spawn point's wait (7 seconds unless the map sets one), 0 stops respawns. Defaults to 1. |
| NxPrice | Per-world price of one NX of Cash Shop points, in mesos (1 to 1,000,000). Defaults to 100. |
| DefaultMapId | Starting field. The supplied guide is on map 180000000. |
| EnableMultiLeveling | Allow a single award to cross more than one level. |
| MaxConnections | Most players connected at once. |
| ReconnectSeconds | How long a player whose connection drops stays in the game, waiting for it to come back (0 to 300, default 30). 0 ends the game at once. |
| EnableAdminPortal | Serve the [admin portal](#admin-portal) at `/admin`. Defaults to `true`; only administrators can sign in. |
| CacheFolder, Database | Paths to the cache directory and SQLite file. Use `:memory:` for disposable saves. |
| ClientArchive | Optional path to the client: a `Data.wz`, or a folder of split `.wz` files. Default `Data/WZ`. Overridden by `RAZZLE_WZ`. Supplies art, sound, ladders and ropes. |
| ReplacementFolder | Our own art and sound to use in place of the client's, default `assets/replacements`. See [replacement art and sound](#replacement-art-and-sound). |

#### Live settings

Administrators can change these while the server runs. Changes apply at once and are written back to the settings file, keeping everything else in it as it was. If the file cannot be written, the change lasts until the next restart and the administrator is told so.

| Chat name | Setting | Applies to |
| --- | --- | --- |
| `exp`, `meso`, `drop`, `spawn` | ExperienceRate, MesoRate, DropRate, SpawnRate (0–1000, decimals allowed) | The administrator's world. Everyone in the world is told. |
| `nx` | NxPrice, the mesos one NX costs (1–1,000,000) | The administrator's world. |
| `ticker` | TickerMessage, the scrolling message, up to 200 characters | The world. It updates for everyone at once. |
| `creation` | EnableCharacterCreation | The world. |
| `register`, `multilevel`, `trials` | EnableAutoRegister, EnableMultiLeveling, RequireJobTrials | The whole server. |

In chat, `!settings` lists them and `!set <name> <value>` changes one, for example `!set exp 2`, `!set spawn 3`, `!set ticker Double EXP all weekend` or `!set trials off`. In the browser, **Admin → Server** has the same settings with rate presets. Any player can type `!rates` to see their world's rates. Ports, worlds, channels and paths still need a restart.

The server simulates movement, attacks and monsters itself, so a browser only sends what the player pressed. Only pages served by the game itself may open a game connection. Serve it over HTTPS through a reverse proxy before opening it to the internet: passwords travel inside the WebSocket.

### Docker

```sh
docker compose up --build
```

Compose builds the client, publishes the game on [127.0.0.1:3000](http://127.0.0.1:3000) and keeps saves in the `saves` volume. The settings live in the `settings` volume: the first start copies `Data/appsettings.json` there, and changes made in the game or the portal are kept across rebuilds. It mounts `Data/WZ` for the client's `.wz` files; copy them there rather than linking them, because a link to a file outside the folder does not resolve inside the container. The image runs as the Node user.

To put the game on the internet from a home server and have it update itself from this repository, see [Hosting a server](docs/hosting.md): a Cloudflare Tunnel service is built into the Compose file, and [deploy/install.sh](deploy/install.sh) sets up a timer that deploys each new commit on `master` once its checks pass.

### Extending the server

- [NPC scripting guide](docs/scripting.md) covers prompts, rewards and adding scripts.
- [Architecture](docs/architecture.md) explains how the server and browser client fit together, field lifetimes, persistence and data imports.
- [Feature coverage](docs/features.md) lists implemented systems and limitations.
- [The probe](docs/probe.md) reads and drives browser clients, visible or headless, as data.

Use `pnpm dev` for restart-on-change server development (run `pnpm build` again after changing the browser client in `src/client`) and `pnpm format` before submitting changes. Restarting disconnects players.

The C# implementation is preserved at Git revision `46bf198`. The local `REFERENCE/` directory is ignored by Git and excluded from the Docker build. The server code is distributed under the [MIT license](LICENSE).
