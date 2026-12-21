# NPC scripting

Scripts are trusted TypeScript generator functions. Each conversation has a separate generator. A yield sends one prompt and suspends that conversation until the player replies. No thread sleeps while the player reads.

## Add a script

Create `src/scripts/supplies.ts` with this example.

```ts
import { confirm, say, type Script } from './dialogue.ts';

export const supplies: Script = function* (ctx) {
  const reward = 'supplies.redPotions.v1';
  if (ctx.flag(reward)) {
    yield say('You already collected your potions.');
    return;
  }
  if (!(yield confirm('Take three Red Potions?'))) return;

  if (!ctx.give(2000000, 3)) {
    yield say('Free up space in your Use inventory and try again.');
    return;
  }
  ctx.setFlag(reward, 1);
  yield say('Good luck on the trail!');
};
```

Import `supplies` in [npcs.ts](../src/scripts/npcs.ts) and add `scripts.set(9900001, supplies)` after the registry declaration. Restart and speak to the second NPC in the starting room. Numeric template IDs take precedence over the script name from `Npcs.cache`. Shop and storage templates open their dedicated interfaces first.

For shared behavior, register a script name such as `scripts.set('levelUP2', supplies)`. The built-in travel menu uses `yield* travel(ctx)` to reuse a complete conversation.

## Prompts and actions

| Operation | Result |
| --- | --- |
| `yield say(text, true)` | Shows a Next button. The default shows OK. |
| `yield confirm(text)` | Returns 1 for yes and 0 for no. |
| `yield choose(text, labels)` | Returns a validated zero-based index. |
| `yield numberInput(text, min, max)` | Returns an integer in the inclusive range. |
| `ctx.give(id, count)` | Adds the full quantity or returns false without changing the inventory. |
| `ctx.gainMeso(amount)` | Adds or deducts mesos within the balance limits. Returns a boolean. |
| `ctx.flag(key)`, `ctx.setFlag(key, value)` | Read and write numeric, persistent, character-specific progress. An unset flag reads as zero. |
| `ctx.warp(map)` | Moves the character and closes the interaction. End the script after a successful warp. |
| `ctx.advance(job)` | Applies the level and job path checks and grants the starter kit if it fits. |

The context also includes the name, level, job, map, NPC ID, script key, command prefix and kill count at conversation start. Text can be in any language, with the client's `#` markup.

A cancellation, invalid selection, unexpected prompt type, map change or disconnect ends the conversation. Earlier replies may already have committed changes. Perform a grant and its one-time flag update together before the next yield. Check the outcome of every inventory or balance operation. For a multi-item exchange, plan the full change on a copy before committing, as [job advancement](../src/game/jobs.ts) does.

Scripts execute with server privileges. Register local code you trust. Keep database calls, filesystem work and long loops out of the conversation. Add tests for acceptance, cancellation, repeated claims and full bags in [game.test.ts](../test/game.test.ts).

## Development reload

Run `RAZZLE_WATCH_NPCS=1 pnpm start` to watch the registry in `src/scripts/npcs.ts`. A valid replacement affects new conversations. Existing generators finish with their original code. A failed import or a registry containing invalid keys or non-generator entries leaves the previous registry active. Restart for changes to imported modules, data or server code. Reload uses dynamic imports, so restart periodically during long editing sessions.

After shops and storage, resolution checks a numeric registration, special travel or event logic, quests, services, then named scripts and the tutorial fallback. A numeric override can shadow an existing quest. Test each branch with a fresh character and a returning one.

## Quests

Add a stable numeric ID in [quests.ts](../src/game/quests.ts). Declare any prerequisite earlier in the list. Use a start NPC, minimum level, EXP and meso awards, plus any of the following fields.

| Field | Meaning |
| --- | --- |
| `end` | Turn-in NPC. Defaults to the start NPC. |
| `requires` | Quest ID that must already be completed. |
| `mob`, `count` | Enemy template and number of credited defeats. |
| `collect`, `reward` | Pair of item ID and quantity. Collection consumes items on successful turn-in. |
| `drop` | Pair of enemy ID and item ID. Drops while the player needs the item. |
| `repeatMs` | Minimum interval after completion. Omit for a one-time reward. |

Run `pnpm audit:game` for missing references and unassigned NPCs. Use the [progression fixtures](../test/progression.test.ts) to test actual dialogue and saved state. The audit checks registrations and IDs. It cannot prove a player can reach every NPC or finish every conversation.
