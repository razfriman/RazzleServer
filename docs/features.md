# Feature coverage

The automated suite exercises the game through direct fixtures and real browser connections over WebSockets. See [playtest operations](operations.md) for diagnostics and recovery.

| Area | Implemented | Remaining limitations |
| --- | --- | --- |
| Connections | WebSocket sign-in, same-origin checks, schema-checked commands, rate limits, slow-reader cutoff, liveness pings and 30 Hz snapshots | Plain HTTP; use a reverse proxy for HTTPS |
| Login | Account registration and guest saves, one connection per account, channel selection, character creation with the client's looks and dice | Plays the first configured world only. No EF Core import |
| Client | GMS v55: 1,149 maps, 791 monsters, 919 NPCs, 7,091 items and 285 skills, read from the client's split `.wz` files. Saves made on v40 data move to v55's cash items on upgrade, and characters in maps v55 dropped return to the nearest town | v55's 893 client quests, 4th job and beginner skill effects, Monster Carnival, pirates and most v55 NPC and reactor scripts are not implemented yet; new monsters have no drop tables |
| Fields | 1,149 maps, portals, four scheduled ship routes, hazards, respawns, loot, events and private instances | Some scripted transitions and map restrictions are approximate. Portal `top00` in map 800020000 leads to absent map 800020100 and is blocked |
| Progression | Level 200 cap; 5 AP and, after the first job, 3 SP a level; Max HP and MP growing by each job's random range at a level-up and per AP, with Improving Max HP/MP Increase; skill prerequisites from the client's data; four job families, optional advancement trials, 72 custom quests, Kerning party quest, the Zakum missions and altar | The supplied quest cache is empty. Stories, objectives and rewards are server-authored. Original quest journal rendering is unverified |
| Combat | Melee, ranged and magic attacks; skills that hit several monsters hit every one in their area (the client's `lt` and `rb`) up to their target count, nearest first; ammo, equipment and defense bounds, timed effects, healing, party bonuses, summons, doors, shared EXP, death and revival | Movement and hit rolls depend on client reports. Skill effects, prerequisites, monster AI, status packets, bosses and formulas are partial |
| NPCs | 281 placed template IDs including 45 shops and 9 storage providers. Scripts include travel, Maple Island tutorials and errands, 14 crafters and refiners with 614 recipes, makeovers, quests, event hosts, the Holy Stone and the Zakum missions | Makeovers charge mesos rather than v40 coupons; Eos Tower rocks charge mesos rather than scrolls |
| Reactors | 2,323 reactors in 269 maps, read from each map's reactor list and `Reactor.wz`, sharing states and frames through the client's links. They break after their hits and reset after the map's time, or a minute, at the world's spawn rate. [Outcomes](../src/game/reactorscripts.ts) for 57 reactors, keyed by reactor ID: Maple Island, Ellinia, Orbis, Omega Sector, Korean Folk Town, Aqua Road and Mu Lung boxes drop mesos in a range and items by chance at the world's drop rate; the Dead Mine boxes, Florina Beach coconuts and quest boxes give their items; traps warp, summon monsters or raise Zakum, Papulatus, the goblin kings and Ergoth | 182 placed reactors have no outcome yet, mostly party quest pieces (Orbis, Ludibrium, Amoria, pirates, Henesys and Sharenian), event maps and Leafre's boxes; they break and reset without dropping anything. Gate reactors are drawn but stay closed |
| Economy | Equipment requirements, upgrade rolls, item instances, potions, drops, trades, player shops and shared storage | 204 scroll rules. Some equipment, pet gear and stock rules are unsupported |
| Shop | Account points, local products, wishlist, locker deposit and withdrawal, gifts via command, expiring pets. Megaphones (map, channel and world), weather, the Teleport Rock, AP Reset, the Congratulatory Song, sacks of mesos and store permits use v55's cash items | Nine local products. The client's own catalogue (`Etc/Commodity.img`) is not read yet. No real payments or coupon redemption |
| Social | Chat to the map, party, guild and buddies, whispers, reports, buddy requests and presence, fame limits, parties across channels, messenger rooms, guilds with ranks, notice, emblems, capacity, a board and a ranking | Parties and rooms last for the session; guilds are saved. No guild alliances, guild quests or complete minigame collection |
| Operations | Validated settings, local CLI, SQLite WAL and verified backups, counters, Docker Compose, CI, benchmarks and WebSocket load tests | Single process. No distributed world coordination or production capacity guarantee |

## Playtest routes

- Talk to the guide for supplies and travel. Visit Mai in map 1010000, accept training and defeat five snails. Use `!quests` to check progress. Return to Mai for the reward.
- Choose **Job instructors** through the guide or taxi. First advancement requires level 8 for magicians or 10 for the other families. Second and third advancement open at 30 and 70. Set `RequireJobTrials` to `true` to require the specialist trials. It defaults to `false`. With trials on, the third job also needs the Necklace of Wisdom: offer a Dark Crystal at the Holy Stone and answer five questions.
- For Kerning, assemble four living players at levels 21–30 in Kerning City on the same channel. The leader speaks to the entrance NPC. Each teammate defeats three Ligators and checks in with Cloto. Have the leader check each combination on the ropes, platforms and barrels. Clear the final monsters for a one-minute bonus stage. The run has a 30-minute limit. `!leave` ends the run for everyone. `!party leave` leaves the party.
- Ship tickets cost 1,000 mesos. Boarding opens for the first five minutes of each ten-minute interval. A crossing takes five minutes. Disconnecting during a crossing returns the character to the departure station on login.
- Use `!catalog` and `!points` to check products and balances. `!exchange 5` spends 5,000 mesos for five points. `!buy 1` purchases product 1. `!gift 1 Name` sends that product to another character's account. `!claim 1` withdraws the first item in the locker. Commands use the configured `CommandIndicator`.
- Administrators can start a three-minute coconut event using `!coconut` on maps 109080000–109080002 and cancel it with `!reset`. For Zakum, see Adobis at the Door to Zakum (map 211042300) from level 50. Lead your party through the Dead Mine, breaking boxes and stones for Fire Ore and Paper Documents, and bring them to Aura. Climb the Breath of Lava to Lira. Then trade the Piece of Fire Ore, the Breath of Lava and 30 Zombie's Lost Gold Teeth for five Eyes of Fire. Adobis then opens the altar; drop an Eye of Fire on it to raise Zakum. Its body takes no damage until all eight arms fall.

## Browser playtest checklist

Use a disposable database. Avoid capturing credentials.

- [ ] Sign in, create a character and roll its stats. Confirm the look and stats match on the character screen and in the starting field.
- [ ] Open the guide, accept supplies, cancel a menu and reopen it. Check there is no duplicate reward.
- [ ] Travel to the training grounds. Walk, jump, climb, attack a moving monster, pick up mesos and items, use a potion from a hotkey and spend AP.
- [ ] Cross a portal, sign out and back in. Confirm the map, equipment, experience and mesos persist.
- [ ] Join with a second account. Check appearance, movement, attacks, chat and that monsters keep moving after the first player leaves.
- [ ] Buy and sell at a shop, and store and take back items and mesos at storage.
- [ ] Advance a job and test an attack and a timed buff. Verify death and revival.
- [ ] Accept and complete a quest. Check progress after signing back in and try a turn-in with a full inventory.
- [ ] As an administrator, spawn monsters, give items, warp and change a rate; check other players see the rate notice.

Free Market stalls, the messenger, the Omok and Match Cards minigames, the Trading Post and skill macros work in the browser. The Trading Post is a world-wide market in the spirit of the later client's MTS, paid in mesos rather than NX.
