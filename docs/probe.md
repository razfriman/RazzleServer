# The probe: reading and driving clients as data

The probe lets tools, tests and coding agents work with real browser clients without reading pixels. Each page reports its whole game state as JSON, keeps a log of what the server sent it, runs scripted actions and takes screenshots on request. The server can also start any number of headless clients of its own.

It is for development only and is off by default.

## Turning it on

```sh
pnpm probe
```

That builds and starts the server with the probe on. Setting `RAZZLE_PROBE=1` or `"EnableProbe": true` in `Data/appsettings.json` does the same.

**Never turn it on for a public server.** The probe answers only requests from this machine that came through no proxy, but anyone with access to `/debug` can drive every client.

With the probe on, every page that opens the game connects to it, including the browser you play in and the browser pane of a coding agent. Pages show up in the list as `b0`, `b1` and so on; headless clients started by the server use their character's name.

## Headless clients

```sh
curl -X POST localhost:3000/debug/spawn -d '{"count": 2, "map": 104040000}'
```

That starts two headless Chrome pages and signs each in to its own administrator account (`pb_probe1`, `pb_probe2`), each with a character. Then it moves them to the map and answers `{"clients": ["probe1", "probe2"]}`.

Options for `spawn`:

| Option     | Default   | Meaning                                                                |
| ---------- | --------- | ---------------------------------------------------------------------- |
| `count`    | 1         | How many clients to start, up to 16 a call                             |
| `name`     | `Probe`   | The character's name for one client, or a prefix to number for several |
| `admin`    | true      | Whether the account is an administrator                                |
| `gender`   | 0         | 0 for men, 1 for women, or `mixed` to alternate, for quests that need both |
| `map`      | none      | A map to warp to once in the game                                      |
| `headful`  | false     | Open visible Chrome windows instead                                    |
| `width`, `height` | 1280×800 | The page size                                                   |
| `scale`    | 1         | Device pixels to a page pixel: 2 for a Retina screen, up to 4          |

Accounts and characters are kept, so a client with the same name comes back as it was. Each probe account's password comes from a secret saved beside the database (`Data/DB/probe.secret`). Headless clients need Google Chrome and the `playwright-core` development dependency; set `RAZZLE_CHROME` to use another Chrome or Chromium.

`DELETE /debug/probe1` closes a client. Stopping the server closes them all.

## Reading a client

| Request                                   | Answer                                                      |
| ----------------------------------------- | ----------------------------------------------------------- |
| `GET /debug`                              | Every client in brief: screen, name, level, map, HP         |
| `GET /debug/probe1`                       | The whole state                                             |
| `GET /debug/probe1?only=field,ui`         | Only some parts of it                                       |
| `GET /debug/probe1/events?since=0&types=notice,stats&limit=50` | What the server sent, oldest first, and a `next` cursor |
| `GET /debug/probe1/watch?hz=2`            | The state again and again, as server-sent events            |
| `GET /debug/probe1/screenshot`            | A PNG                                                       |
| `GET /debug/server/Probe1`                | The server's own view of a character, by name: position, HP and MP, buffs, ailments, skill cooldowns, the whole field (each monster's MP, current attack or skill, power-ups and summoner) and its party quest |

The state has these parts:

- **`screen`**: `game`, or the login step, such as `login:title` or `login:roster`.
- **`me`**: the character's full stats as the server last sent them: level, job, HP, MP, stats, skills, items, mesos.
- **`field`**: everything drawn on the field right now, with positions as interpolated on screen:
  - players, monsters, drops, pets and summons, NPCs, reactors and portals;
  - each with `x` and `y` in field units and `screen.x`/`screen.y` in page pixels, for `clickAt`;
  - also the visible part of the field (`view`), damage numbers in flight and the number of skill effects playing.
- **`ui`**: what the page shows outside the field:
  - the open dialog (an NPC's words and options), open windows with their text and controls, the focused element;
  - notices, the clock, the announcement, the ticker, chat lines;
  - on the login screens, each step's buttons and fields.
- **`party`**: the party's members as the page last heard, or null.
- **`fps`**, **`connected`** and how many messages of each type arrived (`received`).

A page only hears about monsters and drops near its character, so a field's `mobs` is not the whole map. The server's view, `/debug/server/<name>`, has every monster, drop and reactor on the field, monsters waiting to respawn, whether the field respawns or drops loot, and the party quest's leader, members, cleared stages, seconds left and its `state` (the answers to its puzzles, for instance).

Screenshots of headless clients started by the server show the whole page. For other pages they show the field canvas only, without windows or the status bar.

## Driving a client

`POST /debug/probe1` with one action, a list, or `{"actions": [...]}` runs the actions in order. It answers with each one's result, or with the first failure and its place in the list. `POST /debug/all` runs the same actions on every client at once.

| Action                                     | Does                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------ |
| `{"chat": "!map 100000000"}`               | Says something, so commands work                                         |
| `{"admin": {"op": "spawn", "id": 100100}}` | An admin window operation                                                |
| `{"admin": {"op": "teleport", "x": -629, "y": -1750}}` | Moves the character to a point on its map, such as onto a rope |
| `{"admin": {"op": "quest", "id": 1027, "value": 2}}` | Sets a quest's state: 0 not started, 1 under way, 2 done |
| `{"admin": {"op": "item", "id": 5380000, "value": 2}}` | Gives items; Cash Shop items come one at a time, as from the locker |
| `{"send": {...}}`                          | Any raw game command                                                     |
| `{"key": "KeyX", "ms": 80}`                | Presses and releases a key (`ArrowLeft`, `KeyZ`, `Space`, `Digit1` and so on) |
| `{"keys": ["ArrowUp", "Space"]}`           | Holds several keys together                                              |
| `{"walk": 450, "within": 15}`              | Walks left or right until standing near that x                           |
| `{"talk": "Shuang"}`                       | Talks to an NPC on the map, by name, template or object id               |
| `{"click": "Register my guild"}`           | Clicks the visible control with that text, or a CSS selector such as `#bag` |
| `{"clickAt": {"x": 640, "y": 472}}`        | Clicks a point on the page, such as an entity's `screen` position        |
| `{"fill": "#message", "value": "hi"}`      | Types into a field                                                       |
| `{"wait": 500}`                            | Waits, in milliseconds                                                   |
| `{"until": "s.field.mobs.length === 0", "timeout": 5000}` | Waits until a JavaScript test of the state `s` holds   |
| `{"message": "field"}`                     | Waits for the next message of that type from the server; one that arrived earlier in the same list counts |
| `{"eval": "s.me.meso"}`                    | Answers any JavaScript expression of the state                           |
| `{"state": true}`, `{"shot": true}`        | The state, or the field canvas as a data URL                             |
| `{"play": {...}}`                          | Signs in, makes a character if needed and enters the game (used by `spawn`) |

## Example: two players, one kill, one loot

```sh
P=localhost:3000/debug
curl -X POST $P/spawn -d '{"count": 2, "map": 104040000}'
# Probe1 kills a snail in one hit.
curl -X POST $P/probe1 -d '[
  {"admin": {"op": "flag", "key": "oneHit", "on": true}},
  {"admin": {"op": "spawn", "id": 100100}},
  {"until": "s.field.mobs.length === 1"},
  {"key": "KeyX"},
  {"until": "s.field.drops.length > 0"},
  {"eval": "s.field.drops.map(d => [d.id, d.item, d.meso, d.x])"}
]'
# Probe2 cannot loot Probe1's drop for 15 seconds, then can.
curl -X POST $P/probe2 -d '[{"wait": 15000}, {"walk": -187, "within": 10}, {"key": "KeyZ"}, {"wait": 500}, {"eval": "s.me.meso"}]'
curl $P/probe2/screenshot -o probe2.png
```
