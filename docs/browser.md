# RazzleServer in the browser

From the repository root with Node 24 and pnpm, run `pnpm install --frozen-lockfile` and `pnpm play`. Open [the local game](http://127.0.0.1:3000). The launcher compiles the TypeScript client and starts a game runtime with a loopback HTTP and WebSocket listener. The browser needs no plug-ins.

## Original client art and sound

Place the v40b client's `Data.wz` at `Data/WZ/Data.wz`, or set `ClientArchive` in the settings or `RAZZLE_WZ`. A symbolic link works. Git ignores the folder, so the client files stay on your machine. With the archive present the browser shows the client's maps, parallax backgrounds, monsters, NPCs, portals, item icons and characters composed from their skin, face, hair and equipment. It plays the field's music and the client's effects for weapon swings, skills, monster hits and deaths, drops, pickups, jumps, portals and level ups. The server also reads ladders and ropes from the archive so characters can climb. Without the archive the browser falls back to built-in pixel art and simple tones, and climbing is unavailable.

![Razzle at level 3 in the first snail hunting ground](browser-gameplay.jpg)

## First adventure

1. Choose **Play now** to start as a guest or **Create account** to use a name and password. Guests use a random login saved in local storage on this browser and origin. Clearing site data loses access. Use a named account to play across browsers. The server's auto-registration setting applies to both.
2. Pick a look and a name with 4–12 letters or numbers. On a returning visit, choose a channel and a saved character.
3. Press **E** to talk to KIN, or click on the guide. Accept the Red Potions, then choose **Travel → Training grounds**.
4. Move right and hold **X** to attack snails. Hold **Z** near drops. Open **Stats** after leveling up to allocate ability points. Continue east to the blue portal and press **↑**.
5. To play together, use two different accounts on the same channel and map. Choose **Menu → Switch character** to change channels. Opening another tab in the same browser profile shares the guest account.

## Controls

| Action | Keyboard |
| --- | --- |
| Move | ← / → or A / D |
| Jump or drop through a platform | Space or ↓ + Space |
| Use portal or climb a ladder or rope | ↑ or W, ↓ or S to climb down |
| Talk | E or select an NPC |
| Attack / pick up | X or Ctrl / Z |
| Red Potion / inventory | H / I |
| Stats / skills / use bound skill | C / K / V |
| Chat | Enter |
| Menu or close | Esc |

Touch controls appear on smaller screens and touch devices. The speaker button toggles sound effects. Combat continues while menus are open.

## Running a shared world

- The web port defaults to 3000. Override it with `RAZZLE_WEB_PORT=3100 pnpm play`.
- `pnpm play` starts its own runtime with automatically assigned local TCP ports. It prints the native login port. `pnpm play --tcp` uses the configured TCP ports and addresses, which must be free. Both modes use the same configured SQLite path as `pnpm start`. Run only one process per save database.
- The browser connects to the first configured world. Native and web players share the same accounts, channel state and fields **within that process**. A separate Docker container has its own live world and save volume. The browser launcher does not attach to another running process.
- The HTTP listener is for local play. It checks WebSocket origins and serves a fixed file list. Public internet hosting is outside this setup.

## Implementation and coverage

The [archive reader](../src/wz/archive.ts) parses the unencrypted v40 PKG1 format and decodes canvases to PNG. [Client assets](../src/wz/assets.ts) turn fields, life, icons and looks into JSON that the [renderer](../src/client/scene.ts) draws through [art loading](../src/client/art.ts). The browser routes under `/wz/` serve only canvases, sounds and derived JSON. Movement uses the client's constants: 125 pixels a second walking, a 555 pixels a second jump under 2000 pixels a second squared of gravity, vertical footholds as walls, and equipment speed and jump bonuses. Drops fly from the monster in an arc to the foothold below, spaced 25 units apart, and picked-up items fly to the player. The browser does not provide every desktop interface. Storage, private shops, trading, party management, pets and cash shop screens are outside the current browser UI. Some skills and special maps need additional client mechanics.

[Browser sessions](../src/browser/host.ts) validate [commands](../src/browser/messages.ts) and claim accounts through the same runtime as TCP. [Gameplay](../src/browser/adventure.ts) routes actions through the existing player handlers. The server simulates movement at 30 Hz against cached footholds, sends static terrain on field entry and sends changed nearby entities up to 15 times per second. The browser interpolates positions between updates.

Run `node --test test/browser.test.ts` for physics, live WebSocket and TCP interoperability tests. Run `pnpm play` again after editing browser code or assets.
