# Game content and balance

## What to try first

1. Use a market gate, switch rooms, then exit the lobby to return to the same town. Follow the [travel and advancement guide](routes.md) for fourth-job rooms, the airships, seasonal areas and boss approaches.
2. Take the caravan portal in Perion to Sunwell Caravan. Saltwind Pass is an original five-map route for installations missing the desert destination. The west gate leads back. The four eastern fields have seven desert monster types. The courier hand-ins use the existing boxes and award 1,500 or 3,000 base EXP. An archive with conflicting maps takes priority.
3. Check the journal with L. Use `!abandon <id>` or `!recover <id>` for eligible quests. Level-zero skill unlocks now record mastery. All 110 books have an indexed source. The supplemental monster rates and Mos’s fifteen level-110 weapon recipes in Leafre are local balance choices.
4. Ask Mr. Goldstein, Robert Holly, Corine, Malady or Mong from Kong for a side trip. Follow each clue and return to the last stop if the reward did not fit. Each route pays once per character. Mr. Moneybags in Henesys exchanges 15 Blue Snail Shells for 10 White Potions once per UTC day.
5. Try `!party guide`, `!party match kerning` and `!party status`. The [party board](party-board.md) describes joining, consent, score bands and Carnival guardian rules. Check [Achievements](achievements.md) for boss and party records.
6. Use [Mail](mail.md) for offline packages. Visit [Fredrick](consignment.md) in the Free Market to consign goods and collect proceeds. Active hired merchant permits double the listing limit. The [Trading Post](market-records.md) also has public prices, personal receipts and world rankings.
7. Complete the hidden note and Follow the Lead quests to call up to three pets. Visit both pet parks. See [browser controls and balance](browser.md) for pet equipment, training, name tags, UTC rate cards, field death and Safety Charms. An eligible death can cost 5% of one level, capped at current EXP. This is a new progression rule.

### Weddings

Meet Nana in town to visit Amoria. On separate accounts, meet in the same channel. Use the configured command prefix in place of `!` if needed.

- Send `!wedding propose Name`. The other player has a minute to use `!wedding accept Name`.
- Either partner reserves a venue with `!wedding chapel` or `!wedding cathedral`. The venue is booked for 15 minutes. No ticket is required. Invite a guest on this channel with `!wedding invite Name`.
- At Amoria use `!wedding enter`. Both partners must use `!wedding vow` at the altar within one minute of each other. Leave a free equipment slot for the ring. Each character receives at most one ring, even after remarriage.
- Try `!wedding photo` and `!wedding exit`. Talk to Mr. Sandman for the one-time gift. Complete the Amorian Challenge together to enter the couples’ vault. Other members enter the standard vault.
- Proposals, guest invitations and pending vows end with the session. Relationships and reservations survive restarts. Use `!wedding separate` and follow the confirmation prompt to end a relationship. Deleting either character also ends it.

## Live editing

Open **Admin → Game content**. Search maps, items, monsters, NPCs, skills or quests by ID or name. Follow prerequisites, related objectives and sources. Select a map and enter the starting map ID for a candidate route. Check access requirements in the game. The graph includes direct portals, registered destinations and transit. It does not model every NPC, ticket, instance, dynamic return or quest condition.

- **Drop rules** adds or replaces a non-quest item chance on one monster. The displayed rate is a base estimate. A withdrawal restores the bundled or imported table.
- **NPC dialogue** adds up to six questions and replies alongside normal dialogue. Shopkeepers and storage NPCs are excluded.
- **Hunt quests** defines a level gate, monster count and base EXP at a fixed NPC. Use IDs 80000–89999. Choose once, daily or weekly. A withdrawn hunt remains available for existing participants to finish. Use a fresh ID for a different objective.
- **Schedule** opens registration for an activity or doubles monster EXP or item drops on one channel. Registration lasts up to 60 minutes, then the activity starts. Busy channels skip registration. Same-kind scheduled bonuses do not stack. A personal card can apply on top of a channel bonus.
- **History** tracks author, reason and revisions. Review before confirming. Stale changes are rejected. Withdrawal does not reverse player rewards already collected. The editor accepts data, never executable scripts.

Back up SQLite before upgrading an existing world. Startup expands the item ownership constraint for parcels and adds sale records, couples and content revisions. Keep the backup with the corresponding server version for rollback. Do not run the old binary against a live upgraded database.

## Scope of verification

Run `pnpm audit:game` against the bundled data. It checks registered route targets, quest dependencies, book sources and NPC handling. These are structural checks. They do not establish a full playthrough of all 893 quests.

| Check | Result for this release |
| --- | --- |
| Maps | 1,154 including Saltwind Pass |
| Blocked quests by the dependency and NPC checks | 0 |
| Books without a monster, shop or quest source | 0 |
| Missing direct or registered destinations | 0 |
| NPCs requiring special state in the audit | 4 of 649 placed, including Kenta, Tylus, Moose and the ice stone |
| Maps with no incoming edge in the partial graph | 231 |
| Other portal script names, including event and instance handlers | 61 |
| Placed monster types with no ordinary drop table | 39 of 437, including tutorials and encounter-specific actors |
| Cash Shop | 1,155 of 1,508 archive offers enabled, plus one local offer |

For an installation with the game archive, `pnpm data` also emits `Mechanics.cache` with ladder, rope and reactor data. Keep this alongside the matching game cache. Selected rooms have original fallback objects when no layout is available, including Primrose Hill, the Maze, stages of Dimensional Schism, the Dollhouse, Amoria gates and both vaults. Imported layouts take precedence. Other puzzles and platform routes can still require the archive. Verify those with the actual files.

This release does not include later-version job families or a full later-version desert region. Unsupported cosmetics, character services, wedding tickets, packages and some other Cash Shop products remain disabled. The channel board uses chat commands. Consignments share Trading Post escrow. Multi-party raid expeditions, guild alliances and full visual quest scripting remain open work.
