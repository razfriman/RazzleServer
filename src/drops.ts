// Fill the drop table for monsters that have none, from server SQL dumps.
//
//   pnpm drops [CACHE_FOLDER] DUMP.sql [MORE.sql ...]
//
// Two layouts are read, as numbers only (never run as SQL):
// - drop_data rows (monster, item, min, max, quest, chance per million), as
//   Cosmic and HeavenMS ship them. Item 0 is a pile of mesos.
// - monsterdrops rows (row id, monster, item, one-in-N), as OdinMS ships them.
// Earlier dumps win: a monster takes its whole list from the first dump that
// has one. Monsters already in Loot.cache keep theirs. Items the client does
// not have are left out. Drops that need an active quest are added to every
// monster's list, marked with the quest, when the client has that quest.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

interface LootRow {
  MobId: number;
  ItemId?: number;
  IsMeso?: boolean;
  Chance: number;
  MinimumQuantity?: number;
  MaximumQuantity?: number;
  /** Falls only for a player with this quest under way. */
  QuestId?: number;
}

export function readDropDump(text: string): Map<number, LootRow[]> {
  const out = new Map<number, LootRow[]>();
  const add = (row: LootRow) => {
    const list = out.get(row.MobId) ?? [];
    list.push(row);
    out.set(row.MobId, list);
  };
  // Only the drop tables' own INSERT statements are read; a dump holds others.
  const table = (name: string) =>
    [...text.matchAll(new RegExp('INSERT INTO `?' + name + '`?[^;]*', 'g'))].map((m) => m[0]).join('\n');
  for (const m of table('drop_data').matchAll(
    /\((\d+),\s*(\d+),\s*(\d+),\s*(\d+),\s*(-?\d+),\s*(\d+)\)/g,
  )) {
    const [mob, item, min, max, quest, chance] = m.slice(1).map(Number) as number[];
    if (!chance || (quest && !item)) continue;
    const amount = min! > 1 || max! > 1 ? { MinimumQuantity: min!, MaximumQuantity: max! } : {};
    add(
      item
        ? {
            MobId: mob!,
            ItemId: item,
            Chance: Math.min(1000000, chance!),
            ...amount,
            ...(quest! > 0 && { QuestId: quest! }),
          }
        : { MobId: mob!, IsMeso: true, Chance: Math.min(1000000, chance!), ...amount },
    );
  }
  for (const m of table('monsterdrops').matchAll(/\((\d+),(\d+),(\d+),(\d+)\)/g)) {
    const [, mob, item, oneIn] = m.slice(1).map(Number) as number[];
    if (oneIn! > 0) add({ MobId: mob!, ItemId: item!, Chance: Math.round(1000000 / oneIn!) });
  }
  return out;
}

export function fillDrops(
  current: Record<string, LootRow[]>,
  dumps: Map<number, LootRow[]>[],
  hasMob: (id: number) => boolean,
  hasItem: (id: number) => boolean,
) {
  const filled: number[] = [];
  for (const dump of dumps)
    for (const [mob, rows] of dump) {
      if (current[mob]?.some((r) => !r.QuestId) || !hasMob(mob)) continue;
      const kept = [
        ...(current[mob] ?? []),
        ...rows.filter((r) => !r.QuestId && (r.IsMeso || hasItem(r.ItemId!))),
      ];
      if (kept.length === (current[mob]?.length ?? 0)) continue;
      if (!kept.length) continue;
      current[mob] = kept;
      filled.push(mob);
    }
  return filled;
}

/** Add each dump's quest drops, first dump first, for quests and items the client has. */
export function addQuestDrops(
  current: Record<string, LootRow[]>,
  dumps: Map<number, LootRow[]>[],
  hasMob: (id: number) => boolean,
  hasItem: (id: number) => boolean,
  hasQuest: (id: number) => boolean,
) {
  let added = 0;
  for (const dump of dumps)
    for (const [mob, rows] of dump) {
      if (!hasMob(mob)) continue;
      for (const r of rows) {
        if (!r.QuestId || !hasQuest(r.QuestId) || !hasItem(r.ItemId!)) continue;
        const list = (current[mob] ??= []);
        if (list.some((x) => x.ItemId === r.ItemId && x.QuestId === r.QuestId)) continue;
        list.push(r);
        added++;
      }
    }
  return added;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const folder = args[0] && !args[0].endsWith('.sql') ? args.shift()! : 'Data/DataCache';
  if (!args.length) {
    console.error('Usage: pnpm drops [CACHE_FOLDER] DUMP.sql [MORE.sql ...]');
    process.exitCode = 1;
  } else {
    const read = (file: string) => JSON.parse(readFileSync(join(folder, file), 'utf8'));
    const loot: Record<string, LootRow[]> = read('Loot.cache');
    const mobs = read('Mobs.cache').Data as Record<string, unknown>;
    const items = read('Items.cache').Data as Record<string, unknown>;
    const quests = (read('Quests.cache').Data ?? {}) as Record<string, unknown>;
    const dumps = args.map((f) => readDropDump(readFileSync(f, 'utf8')));
    const filled = fillDrops(
      loot,
      dumps,
      (id) => id in mobs,
      (id) => id in items,
    );
    const quested = addQuestDrops(
      loot,
      dumps,
      (id) => id in mobs,
      (id) => id in items,
      (id) => id in quests,
    );
    const sorted = Object.fromEntries(Object.entries(loot).sort(([a], [b]) => Number(a) - Number(b)));
    writeFileSync(join(folder, 'Loot.cache'), JSON.stringify(sorted));
    console.info(
      `Added drops for ${filled.length} monsters and ${quested} quest drops; ${Object.keys(sorted).length} have drops.`,
    );
  }
}
