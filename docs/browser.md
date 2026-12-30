# RazzleServer in the browser

From the repository root with Node 24 and pnpm, run `pnpm install --frozen-lockfile` and `pnpm start`. Open [the local game](http://127.0.0.1:3000). The command compiles the TypeScript client and starts the game with its web server on this machine. The browser needs no plug-ins.

## Original client art and sound

Copy the GMS v55 client's `.wz` files into `Data/WZ/`, or point `ClientArchive` in the settings (or `RAZZLE_WZ`) at another folder of them. Only the `.wz` files are needed, never the client's programs. Symbolic links work. Git ignores the folder, so the client files stay on your machine. With the archive present the browser shows the client's maps, parallax backgrounds, monsters, NPCs, portals, item icons and characters composed from their skin, face, hair and equipment. It plays the field's music and the client's effects for weapon swings, skills, monster hits and deaths, drops, pickups, jumps, portals and level ups. The server also reads ladders and ropes from the archive so characters can climb. Without the archive the browser draws characters, monsters, NPCs, items and skills as built-in pixel art and plays simple tones, and climbing is unavailable. The interface is the same either way.

With the archive the login screens use the client's login field as scenery, with the RazzleServer logo in place of the title logo: the title, world select, character bridge and creation stage. The client's low-resolution signboards are replaced by panels drawn in CSS, so every control stays sharp at any size. The selected character stands in a light beam drawn on the canvas. Creation offers the client's face, hair, hair colour, skin and starting outfit lists and rolls 25 ability points with the dice. The in-game interface follows the client's layout and colours and is drawn entirely in CSS: the status bar with level, HP, MP and EXP gauges and chat line, the map name and corner buttons, the quick slots, the equipment, inventory, character stat and skill windows, NPC chat, the menu, the controls list, the key setting, the shop and storage. No interface bitmaps come from the archive; only item and skill icons, NPC portraits and the scenery do. Without the archive the same screens stand over a painted valley and woods, with [drawn icons](../src/client/icons.ts) for items and skills.

![Razzle at level 3 in the first snail hunting ground](browser-gameplay.jpg)

## First adventure

1. Choose **Play as guest** to start as a guest, or type a name and password and choose **Register** to make an account. Guests use a random login saved in local storage on this browser and origin. Clearing site data loses access. Use a named account to play across browsers. The server's auto-registration setting applies to both.
2. Choose a channel and **Enter world**. For a first character, pick a look and a name with 4–12 letters or numbers, roll the dice for your ability points and choose **Create**. On a returning visit, choose a saved character, or **New** for another. **Delete** removes the chosen one for good, once you type its name; a guild master must first hand over or disband the guild, and anything at the Trading Post must be collected.
3. Press **E** to talk to KIN, or click on the guide. Accept the Red Potions, then choose **Travel → Training grounds**.
4. Move right and hold **X** to attack snails. Hold **Z** and walk over drops to sweep them all up. Open **Stats** after leveling up to allocate ability points. Continue east to the blue portal and press **↑**.
5. To play together, use two different accounts on the same channel and map. Choose **Menu → Change channel** to move to another without leaving the game. Opening another tab in the same browser profile shares the guest account.

## Controls

These are the default keys. Arrow keys, Enter, Esc and Tab remain available for movement, chat and menus. You can rebind W, A, S and D.

| Action | Keyboard |
| --- | --- |
| Move | ← / → or A / D |
| Jump or drop through a platform | Space or ↓ + Space |
| Use portal or climb a ladder or rope | ↑ or W, ↓ or S to climb down |
| Talk | E or select an NPC |
| Attack / pick up | X or Ctrl / Z |
| Red Potion / Blue Potion | H / J |
| Inventory / equipment | I / Q |
| Stats / skills / key setting | C / K / B |
| Quests / friends / guild / minimap | L / P / G / M |
| Settings | O |
| Admin tools (administrators only) | ` |
| Chat | Enter (see below for party, guild and whispers) |
| Close the front window, or open the menu | Esc |

### Controllers and input timing

With a standard gamepad connected, press a button to activate it. The left stick and D-pad move and climb. Using Xbox-style labels, **A** jumps, **X** attacks, **B** picks up items and **Y** talks. The bumpers open inventory and skills. **View** toggles the minimap and **Start** opens the menu. In dialogue or menus, navigate with the D-pad, choose with **A** and go back with **B** where closing is allowed.

In **Key setting → Controller**, assign buttons like any other key. Several inputs can share an action. Replacing an occupied key asks for confirmation, and dragging between two keys swaps them. Touch buttons keep their labelled actions even after changing keyboard bindings. **Export** saves this character’s keyboard and controller bindings and jump setting to a JSON file. **Import** loads that layout for the current character. It references macro slots, so configure the macros themselves on the destination character.

Held attack, pickup and skill buttons repeat once per action, even when pressed on two devices at once. A tap near the end of an attack or skill cooldown waits up to 110 ms for readiness. **Settings → Controls → Jump on landing** also remembers a jump tapped up to 110 ms before touchdown. Opening a modal, changing fields or leaving the tab clears pending taps. The server checks movement and cooldowns when actions arrive.

### Buffs, cooldowns and chat balloons

- **Buffs** show in the top right corner with the time left. Right-click one to end it early.
- **Cooldowns** darken a skill on the quick slots and count down until it is ready.
- **Chat** to the map shows over the speaker's head for five seconds as well as in the log.
- **Rest**: standing still for ten seconds gives back 10 HP and 3 MP, more with the recovery skills.
- **Haste** and speed or jump potions change how you move, up to 140% speed and 123% jump.

### Windows

The inventory, equipment, stats, skills, key setting, shop, storage and admin windows float over the field, and any number can be open at once. You keep moving and fighting while they are open. Drag a window by its title to move it, and click a window to bring it to the front. Each window reopens where you left it; one you have not moved opens in the clearest free space. Press a window's key again to close it, or **Esc** to close the window in front. **Shortcut** on the status bar lists every window with its key and can close them all. In the inventory, double-click an item to use or equip it. Drag an item out of the window onto the field, or select it and press **Delete**, to drop it; for a stack you choose how many. **Drop** beside your mesos drops 10 to 50,000 mesos. The orange arrows spend ability and skill points. The stat window shows each stat's total with its base and equipment parts, what an AP adds to Max HP or MP (a random amount in your job's range), and under **Detail** your attack range, defences, magic, accuracy, avoidability, speed and jump. The skill window has a tab for each job advancement; skills whose prerequisites aren't met are locked and say what they need, and hovering a skill shows its description with this level's and the next level's effect. NPC chat and the menu pause the game: use the arrow keys to move between buttons, **Enter** to choose, and **1**–**9** to pick an NPC's numbered options.

### Hotkeys and quick slots

Any key can hold an action, a window, a skill or a Use item such as a potion. The quick slots beside the status bar show eight of them (H, J, V, F and 1–4) with item counts.

- **Drag** a potion from the inventory, or a skill's icon from the skill window, onto a quick slot.
- **Set key** next to a skill or a selected potion waits for the next key you press; **Esc** cancels.
- **Friends** (**P**): the Party tab lists members with their level, job and where they are (HP bars for those on your map), and invites by name; inviting without a party starts one, and the leader can kick. The Buddies tab adds friends by name, shows who is online and on which channel, and holds requests to accept or decline. The Nearby tab lists players on the map with Party, Buddy and Trade buttons; clicking a player in the world shows the same card.
- **Guild** (**G**): without a guild it shows what founding costs (1,500,000 mesos at level 10 or above) and a name box. In a guild it shows the emblem, rank, member count and guild points, the notice, and every member with their rank, level, job and where they are. The master and junior masters edit the notice, invite by name and expel lower ranks; the master also sets ranks from a list. **Manage** (master only) renames the five ranks, adds five places at a time (up to 100), hands the guild to another member, disbands it, and designs the emblem from six shapes, sixteen marks and twelve colours, with a live preview, before paying for it. **Ranking** lists guilds by points; each member who clears the Kerning party quest earns their guild 10. Guild names and emblems show under each member's name in the field.
- **Players on the map**: click one for a card with Party, Buddy, Trade, Chat, **Info** (their level, job, fame, guild and pet), **Fame +** and **Fame −** (from level 15, once a day, and once a month for the same player) and **Report**, which administrators read in their log.
- **Upgrade scrolls**: double-click a scroll and pick the equipment to try it on, worn or in the bag, or drag the scroll onto it. The number on each is how many upgrades it has left. A failure uses one up, unless you tick the White Scroll; the item details say how often a scroll works and whether it can destroy the item.
- **Chairs and seats**: **R** sits you on a seat of the map's within reach, such as a bench, and gets you up again. Double-click a chair in the Set-up tab to sit anywhere. Both speed up recovery, and saunas multiply it. Any move or blow gets you up.
- **Expressions**: **F2** to **F8** smile, frown, cry, rage and so on. Those from the Cash Shop join them in Key setting, or double-click the item.
- **Moving items**: drag an item onto another slot of the bag to move, stack or swap it. At a shop that sells throwing stars, **Refill** tops up a set.
- **Guild board**: threads with an icon, author, date and reply count, ten to a page, with the notice pinned first. Anyone in the guild posts, reads and replies; authors edit their own posts, and the master and junior masters can pin a notice and delete any post or reply.
- **Chat targets**: the button at the left of the chat line switches between All (the map), Party, Guild and Buddy. For one line, start it with `/p`, `/g`, `/b` or `/a`; `/w name message` whispers and `/r message` answers the last whisper. Each channel has its own colour in the chat log.
- **Invitations** for a party, a guild or a trade appear as cards over the field and above any window, with Join or Trade and No thanks.
- **Trading**: each side puts up to nine items and some mesos on the table, then both press Ready. Offers lock once either side is ready, and the swap happens only when both are; closing the window cancels it.
- **Minimap**: under the map name, the field's platforms, ladders and portals with NPCs (green), other players (red) and you (gold). Press **M** or click the map name to fold it away; the browser remembers. Monsters show their name and HP bar near you and for a few seconds after a hit, and a boss's HP runs across the top of the screen.
- **Item details**: hover over or tab to any item, in a window, shop or storage, to see what it is, the level and stats it needs (in red when you fall short), its stats including what this copy rolled or gained from scrolls, attack speed, upgrades left, the client's description and what a shop pays for it.
- **Quests** (**L**) lists quests in progress with a bar for each goal, who to report to and where, and the reward. The Available tab lists quests you can start now, with their level and starting NPC. Over NPCs, a gold **!** offers a new quest, a grey **?** marks one in progress and a glowing gold **?** means it is ready to turn in.
- **Key setting** (**B**) shows the whole keyboard over a palette of actions, windows, items and skills. Drag an entry onto a key, or click a key and then an entry. Drag a binding from one key to another to move it, which swaps with whatever the key held.
- **Right-click** a key, or drag its binding off it, to clear it. **Defaults** restores the keys above.

An item key uses the first stack of that item you carry, and its count turns grey when you run out. Held attack, pick-up and skill keys repeat. Bindings are saved in this browser for each character.

### NPCs, shops and storage

Select an NPC on screen, or press **E** for the nearest one. The world's ticker message scrolls across the top of the screen. Conversations show the NPC's portrait, the client's coloured text and numbered choices. Shops open with the goods on the left and your items on the right: set a quantity to buy up to a stack at once, and sell from any inventory tab at the shop's price. Storage keepers open your storage the same way: store items for the keeper's fee, take them back, and move mesos in either direction.

The **Messenger** (Menu → Messenger) is a chat room for up to three players on any channel. Invite someone by name, or with **Chat** beside an online buddy or a player nearby; they join from a card on their screen. It works while you trade or mind a stall. Close the window to leave; lines said while it's closed appear in the chat log.

**Skill macros** (Menu → Skill macros, or **Macros** in the skill window) chain up to three skills on one key. Each of the five macros has a name, three slots and its own key: pick a macro, then click or drag active skills into its slots, and click a filled slot to empty it. Drag the macro's badge onto a key or use **Set key**; the Key setting window lists macros too. Pressing the key casts the skills one after another, about 0.6 seconds apart. **Tell party** announces the macro's name in party chat when it runs. Macros are kept in the browser with each character's keys.

The **Trading Post** (Menu → Trading Post) is a market for the whole world. **Browse** what others sell by inventory tab or by name and buy with mesos; **Sell** lists items from your bag at your price; **My listings** shows what you have for sale. Listings last 7 days, up to 10 at a time, and sell while you're offline. When something sells you collect the price, less a 5% commission, from My listings; items that don't sell come back there for you to take back. Cash items and pets can't be listed.

**Omok** and **Match Cards** are played in game rooms. Buy an Omok set or a set of Match Cards from Luna's store in Henesys, then double-click it in a town or the Free Market to open a room with a title (for Match Cards, pick 12, 20 or 30 cards). A blue sign above you shows the room; another player clicks it to sit down and presses **Ready**, and you press **Start**. In Omok, take turns placing your set's monster pieces on the 15 × 15 board; five or more in a row wins. In Match Cards, turn over two cards a turn: a pair scores and earns another turn, a miss shows both briefly and passes the turn, and the most pairs wins. Either player can offer a tie or give up; leaving mid-game counts as a loss. The loser moves first in the next game, and each player's wins, ties and losses are kept.

**Stalls** let players sell to each other in the Free Market rooms of Henesys, Perion, El Nath and Ludibrium. You need a store permit (1,800 NX in the Cash Shop); its design sets the look of your stall's icon, and you keep it. Double-click the permit, name your stall, then put up to 16 goods up for sale, each in bundles (for example 3 bundles of 10 potions) at a price per bundle. **Open stall** puts a sign above you and keeps you in place. Other players click the sign to come in (three at a time), buy bundles and chat with you; you're told about each sale. The stall closes when you close it, leave, or sell everything. Stalls need room: keep away from doorways and other stalls.

### Admin tools

Accounts with the admin flag (`pnpm account <name> male admin`, then sign in again) get an **Admin** window (**`** or Shortcut → Admin). Other players never see it, and the server refuses its commands from them.

- **Spawn** searches monsters by name or id, with pictures, and spawns up to 30 beside you. **Defeat all here** clears the field.
- **Items** searches items and gives up to 1000, and adds or removes mesos.
- **Warp** searches maps and takes you there.
- **Character** sets job, level, STR, DEX, INT, LUK, max HP and MP, AP, SP and fame, sets any skill's level, masters all skills and heals.
- **Behaviour** turns on auto-loot (drops within reach are picked up as they land), god mode and one-hit kills for your character.
- **Players** lists everyone online in the world with their level, job, map and channel. Go to, Bring, Mute, Kick and Ban act on a player; mute and ban lengths and the ban reason are picked above the list, and a ban asks first. **By name** lifts bans and mutes, or bans, any character whether or not they are online. The announcement box sends a gold banner to everyone in the world.
- **Log** lists open player reports to resolve, and every administrator action (spawns, items, warps, character changes, settings, moderation) with who did it and when.
- **Server** changes the world's EXP, meso, drop and spawn rates (type a value or pick a preset, or set EXP, mesos and drops at once) and what one NX costs in mesos. The spawn rate speeds up or slows down how fast killed monsters come back, and 0 stops them. It also sets or clears the scrolling ticker everyone in the world sees, and switches character creation, auto-registration, multi-levelling and job trials. Changes apply at once and are saved to the settings file; see [live settings](../README.md#live-settings).

Press **Enter** in a search box to act on the selected or top result.

The same moderation, the audit log, accounts and settings are also in the web [admin portal](../README.md#admin-portal) at `/admin`, which also lists accounts and their characters, changes who is an administrator and resets passwords.

Administrators can also moderate from chat: `!kick <name>`, `!ban <name> [hours] [reason]` (no hours bans for good), `!unban <name>`, `!mute <name> [minutes]` (10 by default), `!unmute <name>`, `!goto <name>`, `!summon <name>` and `!notice <text>`. A banned account cannot sign in and sees the reason and when the ban ends; a muted one can still use commands but not chat. The audit log lives in the save database's `audit` table.

### Cash Shop and settings

**Cash Shop** on the status bar opens the shop: v55's own catalogue at its NX prices, under the client's tabs (New, Equip, Use, Etc, Pet) and their sub-tabs, with a search across every product. Buy NX with mesos (100 mesos each unless an administrator changes it), then buy an item for yourself or gift it to another character by name. You see the products for your character's gender. Purchases and gifts wait in your locker (up to 50 entries) until you **Take** them into your inventory; a pack such as 11 Megaphones takes a slot for each. Most goods last the days shown; pets are permanent. The shop sells only what works here: equipment you can wear, megaphones, weather, Teleport Rocks, AP Reset, the Congratulatory Song, meso sacks, store permits, pets, the Rock of Evolution, Pet Snacks, premium pet food, Pet Name Tags, Safety Charms and EXP and drop cards. `!catalog <words>` finds products by name in chat.

Double-click a special item, or press its hotkey, to use it:

- **Megaphone** shouts a line to everyone on your channel; **Super Megaphone** reaches every channel of the world and shows as a pink banner, with an option to let people whisper back. Muted players can't use either, and keep the item.
- **Weather** items (snow, petals, soap bubbles, presents and the rest) fill the map with their falling art for 30 seconds, with your message across the top.
- **The Teleport Rock** saves up to five maps to return to, or takes you to any player by name. Saving and forgetting are free; a trip uses one rock. Some maps, such as party quests, can't be saved or reached.
- **AP Reset** moves one point from one stat to another.
- **Meso sacks** and the congratulatory song work at once.
- **EXP and drop cards** activate automatically in the Cash tab. A scheduled card works in the three-hour UTC window shown in the shop. A special coupon runs from purchase, including time spent in the locker. Double-click to check its schedule, status and expiration. One EXP card doubles your share of monster EXP. One drop card doubles the drop chance when you earn the loot. Matching cards do not stack. Both work alongside channel events.
- **Safety Charms** prevent the EXP loss from a death. An ordinary field death costs 5% of the EXP needed for your next level, capped at your current EXP. Beginners, max-level characters and administrators are exempt, as are deaths in towns, private instances, active GM events or transit. A charm is only spent when it protects EXP.

**Pets** from the Cash Shop live in the Cash tab. Tell one what to do in chat, such as "sit" or "good boy", or with the buttons in the equipment window's Pet tab: it knows more words as it grows, and obeying brings you closer. Double-click one to call it out, and again to send it back. It trots after you, hangs beside you on ropes, naps when you stand still, and, as in v55, picks up loot only with the right gear: an **Item Pouch** for items, a **Meso Magnet** for mesos, and **Magic Scales** for what players threw down. The equipment window's **Pet** tab holds its hat (only hats drawn for that pet fit) and its skill pieces: the **Auto HP** and **Auto MP Potion Pouches** hand you your first potion when you fall under half, **Wing Boots** send it running to nearby loot, and the **Binocular** lets it reach three times as far. Each minute out it grows hungrier; feed it **Pet Food** from the Use tab, and a starving pet goes back to the bag. Fed while hungry, it sometimes grows closer, and closeness raises its level. Hover over a pet to see its level, closeness and fullness.

**Pet training** takes place on Pet-Walking Road in Henesys and the Ludibrium Pet Walkway. Call your pet, then talk to Bartos or Weaver at the bottom. Bring the letter to Frod or Neru at the summit with the same pet in front to gain 5 or 4 closeness, respectively. You can repeat either climb. Leaving the map or changing leaders ends the run. Return to the bottom to start again.

For Bartos’s **Pet Instructor Test**, look for the hidden note near the top of Pet-Walking Road. Bring it back and follow up with a Pet Snack to learn **Follow the Lead** and call up to three pets at once. Double-click any active pet in your Cash tab to put it away. In **Equipment → Pet**, choose who leads. The leader gets the hat, commands, food and name changes. Each pet grows hungry independently. All share the worn pickup gear and potion pouches. Together they can collect one drop every 150 milliseconds, subject to ownership and inventory limits.

Double-click **premium pet food** to restore the leader to full and add 100 closeness. Use a **Pet Name Tag** to give the leader a new name of 4–12 letters or numbers. You can also enter `!petname <name>` in chat. A pack of treats or charms takes one Cash slot.

**Summons** such as the Silver Hawk, Golden Eagle and Summon Dragon fly beside you and attack nearby monsters on their own; puppets stay where they were placed. A Priest's **Mystic Door** opens beside you and in the nearest town: press Up at either door to go through, for you and your party.

**Settings** (**O**, or Menu → Settings) turns sound on and off, sets the music and effects volumes, picks the interface size (Small, Normal, Large or Larger, on top of the size chosen for your screen), picks the art (Original, New or Mark gaps; see [replacement art and sound](../README.md#replacement-art-and-sound)) and shows or hides the minimap. The browser remembers each choice.

Touch controls appear on smaller screens and touch devices. Sound is on by default and starts with your first click or key press, as browsers require. **Menu → Sound** turns music and effects off, and the browser remembers the choice. The menu also has **Full screen** and **How to play**, and the login screens have a Menu button of their own. The page doesn't zoom when you pinch, double-tap or press Ctrl or Cmd with + or −; use the interface size in Settings. Combat continues while menus are open.

## Running a shared world

- The web server listens on `127.0.0.1:3000` by default. Change the port with `WebPort` in the settings or `RAZZLE_WEB_PORT=3100 pnpm start`.
- To let other machines on your network join, set `Bind` to `0.0.0.0` (or `RAZZLE_BIND=0.0.0.0`) and have them open `http://<your address>:3000`. Behind a reverse proxy that keeps a loopback `Bind`, list the proxy's host name in `PublicHosts`.
- Every player shares the same accounts, channels and fields. Run only one server per save database.
- The web server checks that game connections come from its own pages and serves a fixed file list. Put it behind HTTPS before opening it to the internet.

## Implementation and coverage

The [archive reader](../src/wz/archive.ts) parses the PKG1 format, reading a folder of split archives as one tree, and decodes canvases to PNG. [Client assets](../src/wz/assets.ts) turn fields, life, icons and looks into JSON that the [renderer](../src/client/scene.ts) draws through [art loading](../src/client/art.ts). The browser routes under `/wz/` serve only canvases, sounds and derived JSON. Movement uses the client's constants: 125 pixels a second walking, a 555 pixels a second jump under 2000 pixels a second squared of gravity, vertical footholds as walls, and equipment speed and jump bonuses. Monsters in a field a browser player controls move like the client drives them: each walks at its own speed from its `speed` stat (a snail at about 27 pixels a second, a speed-0 monster at about 78), stands or walks a random way for a second or two at a time, hops if it has a jump animation, turns at the ends of its platform and at walls, flinches and slides back when hit, then follows its attacker for a while. They move every tick and the browser draws their stand, move, jump and hit animations with the facing the server sends. Skills play as the client draws them: the caster takes the skill's pose (`magic3` for Explosion, `shoot1` for Fire Arrow), its effect plays on the caster, a projectile flies to each target, and each monster hit shows the skill's burst and its own damage number. Other players' skills show the same way. Drops fly from the monster in an arc to the foothold below, spaced 25 units apart, and picked-up items fly to the player. The server sends up to 30 snapshots a second, each with its server time. Each field builds its players, monsters and drops once a tick, already encoded, and each player gets the ones within about a screen of them as short arrays of position, action and HP. Names, looks, monster templates and drop contents go out only when something first comes into view or changes. When nothing in view has changed, one repeat goes out so motion settles, then none until something moves. The browser expands frames in [wire.ts](../src/client/wire.ts) and draws an image only after it has decoded off the main thread, so new sprites do not stutter. The browser draws players and monsters 50 milliseconds behind the newest snapshot, interpolating between the two around that moment. Motion therefore stays smooth at the display's full refresh rate, with sprites and the camera snapped to whole device pixels. Some skills and special maps need additional client mechanics.

[Browser sessions](../src/browser/host.ts) validate [commands](../src/browser/messages.ts) and claim accounts in the runtime. [Gameplay](../src/browser/adventure.ts) calls the game's functions for each action. The server simulates movement at 30 Hz against cached footholds, sends static terrain on field entry and a [frame](../src/browser/frames.ts) of nearby players, monsters and drops each tick. Every player moves before any frame is built, so all players see the same tick. Party, buddy and trade updates go out five times a second, or at once after your own action. See [architecture](architecture.md) for how the pieces fit.

Run `node --test test/browser.test.ts test/play.test.ts` for physics and live WebSocket tests. Run `pnpm start` again after editing browser code or assets.
