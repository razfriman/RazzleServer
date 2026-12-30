# Player support and quick search

Sign into `/admin` with an administrator account. Choose **Inspect** in the online list, a character on an account, or a player in the world explorer. You can also open a character directly from `/admin#inspect/player/42` using its character ID. All these routes require an administrator session.

## Find a destination

Use **Quick search**, **Ctrl K** or **⌘ K**. Type a name, game content ID or section. Navigate with the arrow keys and Enter. Escape closes search. Use the star to save a favorite for the current page session. Open search with an empty query to see favorites, recent destinations and portal sections. Signing out or refreshing the page clears this list.

| Query | Opens |
| --- | --- |
| `player:alice` | Matching characters by name prefix across worlds |
| `account:alice` | Accounts by name prefix |
| `map:100000000` | Live world explorer |
| `monster:snail` or `npc:kin` | Template data and related map links |
| `item:2000000`, `skill:heal`, `quest:training` | Definitions |
| `script:levelUP` | Registered NPC script and associated NPCs |
| `setting:exp` | Live settings |
| `audit` | Administrator audit log |

## Compare character state

The header shows the snapshot time. **Refresh** reloads the current player and the last committed save. Opening the inspector does not force a save. Use the inventory and progression selector to compare equipped items, stacks, unique IDs, quests, flags and skills. The inspector lists the ten most recent Trading Post listings by this character. Offline characters have a saved view only.

## Help a player

Use **Account · Restrictions** for mutes, bans and account management. For an online character, choose an action, enter a ticket number or explanation, review the target and values, then confirm. Review the audit log afterward.

* **Message** sends a support notice. The message and reason are logged.
* **Rescue** moves a living player to the configured starting map. Ordinary game saving applies.
* **Grant** accepts a non-cash item ID and a quantity from 1 to 100. The ordinary stack and bag limits apply.
* **Remove** takes up to 100 units from the selected bag stack. Worn and cash items are excluded.
* **Correct a quest** sets its status, clears the quest kill counts and skips rewards. Review the quest definition first. Resetting completed content can allow the player to earn its rewards again.

* **Restore quest progress** reverses the latest eligible correction to one quest. It restores the prior status, completion time and kill counts. It never changes items or replays rewards.

**Recent support actions** shows the last 20 inspector actions for this character, including the administrator, reason and item adjustments. Restores are only available from these entries while the current quest progress still matches the correction. The server checks its own archived progress before applying the change. A restore supersedes the earlier correction and cannot be repeated. See **Audit log** for older entries.

Wait for trades, dialogue, trips and instances to finish before changing a character. If inventory, quest state or map changed during review, refresh and check the new snapshot. Item and quest corrections commit with their audit entries before becoming visible in game. The inspector does not restore an entire character or reconstruct transaction, connection or progression history that the server has never recorded.
