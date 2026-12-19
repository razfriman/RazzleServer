# v40b coverage

The automated suite exercises the server with TypeScript protocol clients and direct game fixtures. Graphical v40b compatibility remains unverified. See [playtest operations](operations.md) for diagnostics and recovery.

| Area | Implemented | Remaining limitations |
| --- | --- | --- |
| Transport | v40b handshake, IV rotation, fragmented and coalesced frames, shared broadcasts, backpressure, liveness and shutdown | Version 40.1 only. Packet layouts need client validation |
| Login | Account registration, duplicate session prevention, world and channel selection, character creation and deletion, single-use transfers | No EF Core import or birthday verification |
| Fields | 621 maps, portals, four scheduled ship routes, hazards, respawns, loot, events and private instances | Some scripted transitions and map restrictions are approximate. Portal `top00` in map 800020000 leads to absent map 800020100 and is blocked |
| Progression | Level 200 cap, AP, SP, four job families, optional advancement trials, 72 custom quests, Kerning party quest | The supplied quest cache is empty. Stories, objectives and rewards are server-authored. Original quest journal rendering is unverified |
| Combat | Melee, ranged and magic attacks, ammo, equipment and defense bounds, timed effects, healing, party bonuses, summons, doors, shared EXP, death and revival | Movement and hit rolls depend on client reports. Skill effects, prerequisites, monster AI, status packets, bosses and formulas are partial |
| NPCs | 281 placed template IDs including 45 shops and 9 storage providers. Scripts include travel, tutorials, refining, makeovers, quests and services | Several NPCs share behavior. Coverage by template does not establish historical accuracy |
| Economy | Equipment requirements, upgrade rolls, item instances, potions, drops, trades, player shops and shared storage | 204 scroll rules. Some equipment, pet gear and stock rules are unsupported |
| Shop | Account points, local products, wishlist, locker deposit and withdrawal, gifts via command, expiring pets | Seven local products use server IDs. No original commodity catalog, real payments or coupon redemption |
| Social | Chat, whispers, reports, buddy requests and presence, fame limits, parties across channels, messenger rooms | Parties and rooms last for the session. No guild system or complete minigame collection |
| Operations | Validated settings, local CLI, SQLite WAL and verified backups, counters, Docker Compose, CI, benchmarks and TCP tests | Single process. No distributed world coordination or production capacity guarantee |

## Playtest routes

- Talk to the guide for supplies and travel. Visit Mai in map 1010000, accept training and defeat five snails. Use `!quests` to check progress. Return to Mai for the reward.
- Choose **Job instructors** through the guide or taxi. First advancement requires level 8 for magicians or 10 for the other families. Second and third advancement open at 30 and 70. Set `RequireJobTrials` to `true` to require the specialist trials. It defaults to `false`.
- For Kerning, assemble four living players at levels 21–30 in Kerning City on the same channel. The leader speaks to the entrance NPC. Each teammate defeats three Ligators and checks in with Cloto. Have the leader check each combination on the ropes, platforms and barrels. Clear the final monsters for a one-minute bonus stage. The run has a 30-minute limit. `!leave` ends the run for everyone. `!party leave` leaves the party.
- Ship tickets cost 1,000 mesos. Boarding opens for the first five minutes of each ten-minute interval. A crossing takes five minutes. Disconnecting during a crossing returns the character to the departure station on login.
- Use `!catalog` and `!points` to check products and balances. `!exchange 5` spends 5,000 mesos for five points. `!buy 1` purchases product 1. `!gift 1 Name` sends that product to another character's account. `!claim 1` withdraws the first item in the locker. Commands use the configured `CommandIndicator`.
- Administrators can start a three-minute coconut event using `!coconut` on maps 109080000–109080002 and cancel it with `!reset`. For the Zakum encounter, a level 50 or higher character can activate the altar three times on map 280030000.

## Client acceptance checklist

Use a disposable database and record the client build, channel and map for each check. Avoid capturing credentials.

- [ ] Submit a new login twice, select a channel and create a character. Confirm equipped items and stats render correctly in the roster and starting field.
- [ ] Open the guide, accept supplies, cancel a menu and reopen it. Check there is no duplicate reward.
- [ ] Travel to the training grounds. Walk, jump, attack a moving monster, pick up mesos and items, use a potion and spend AP.
- [ ] Cross a portal, change channel, disconnect and log back in. Confirm the map, equipment, experience and balances persist.
- [ ] Join with a second account. Check appearance, movement, attacks, chat and monster control after the first player leaves.
- [ ] Buy, sell, deposit and withdraw items. Confirm a cancelled trade leaves both inventories intact.
- [ ] Advance a job and test an attack and a timed buff. Verify death and revival.
- [ ] Visit the shop and return to the same channel.
- [ ] Accept and complete a quest. Check progress after reconnecting and try a turn-in with a full inventory.
- [ ] Invite buddies and party members, switch channels and test party chat and HP updates. Run Kerning with two parties on the same channel and verify isolation.
- [ ] Test ticket refunds, ship arrival, scroll success and failure, summon expiry, a pet, a gift and locker withdrawal.
- [ ] Exercise each boss phase, verify reactor updates and collect any packet or rendering mismatches with the client build and reproduction steps.
