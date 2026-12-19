# v40b coverage

This is a server-side implementation. The automated playthrough uses a protocol client. Graphical client compatibility remains unverified.

| Area | Implemented | Remaining limitations |
| --- | --- | --- |
| Network | v40b handshake, Shanda frames, IV rotation, fragmentation, coalescing, ping, bounded writes and shutdown | No other client versions or AES variants |
| Login | Double-submit auto-registration, password checks, duplicate session prevention, worlds, channels, creation, name checks, deletion and selection | New SQLite schema. No legacy account import or birthday verification |
| Fields | 621 cached maps, player visibility, movement, portals, NPCs, monsters, respawns, drops, map chat, whispers, emotes and channel transfers | Special scripted portals, travel schedules and event instances are incomplete |
| Progression | Experience through level 200, AP, SP, four job families, second and third job choices, starter equipment | Simplified advancement and stat growth. Skill prerequisites and effects are partial |
| Combat | Basic melee, ranged and magic attacks, ammo, HP and MP, selected timed buffs, death, revival, shared damage credit and loot | Client-assisted movement and damage, approximate damage bounds, incomplete monster AI, boss mechanics, summons and skill effects |
| NPCs | Generator scripts, travel, tutorials, one-time rewards, job instructors, NPC shops, shared storage | The supplied quest cache is empty. Many NPCs use fallback dialogue. No complete quest or party quest catalog |
| Economy | Inventory stacking, equipment changes, potions, town scrolls, item and meso drops, pickups, trades and player shops | Equipment restrictions, scroll upgrades and shop stock rules are partial |
| Shop | Shop entry and return, empty wallet, wishlist and locker responses, selected special consumables including teleport rocks | No purchase catalog, payments, gifting or pet system |
| Social | Local and group messaging, whispers, search, reports, direct trades and merchant stalls | No persistent buddy, guild, party or minigame system |
| Operations | Strict configuration, local account CLI, SQLite WAL, Docker Compose, automated checks and loopback smoke test | Single process, no distributed ownership or production capacity claim |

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
