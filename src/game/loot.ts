import type { Dice } from './dice.ts';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { canTrade } from './inventory.ts';
import type { Data } from './data.ts';

interface DropRule {
  item: number;
  denominator: number;
  min: number;
  max: number;
  /** Falls only for a player with this quest under way who still needs the item. */
  quest?: number;
}
export type LootTable = Map<number, DropRule[]>;

// Read numeric tuples only. Never pass SQL from the reference dump to SQLite.
export function importDrops(path: string, data: Data): LootTable {
  const table: LootTable = new Map();
  const rows = readFileSync(path, 'utf8').split(/\r?\n/);
  for (const row of rows) {
    if (!row.startsWith('INSERT INTO `monsterdrops` VALUES ')) continue;
    for (const match of row.matchAll(/\(\d+,(\d+),(\d+),(\d+)\)/g)) {
      const mob = Number(match[1]),
        item = Number(match[2]),
        denominator = Number(match[3]);
      if (!denominator || !data.mobs.has(mob) || !canTrade(data.items.get(item))) continue;
      const entries = table.get(mob) ?? [];
      entries.push({ item, denominator, min: 1, max: 1 });
      table.set(mob, entries);
    }
  }
  if (!table.size) throw Error('No compatible monsterdrops rows found');
  return table;
}
interface LootRow {
  MobId: number;
  ItemId?: number;
  IsMeso?: boolean;
  Chance: number;
  MinimumQuantity?: number;
  MaximumQuantity?: number;
  QuestId?: number;
}
export function loadLoot(folder: string, data: Data, extra?: string) {
  const rows: Record<number, LootRow[]> = JSON.parse(readFileSync(join(folder, 'Loot.cache'), 'utf8'));
  const table: LootTable = new Map();
  for (const [key, list] of Object.entries(rows)) {
    const rules: DropRule[] = [];
    for (const r of list) {
      if (!r.Chance || r.MobId !== Number(key) || !data.mobs.has(r.MobId)) continue;
      if (!r.IsMeso && !canTrade(data.items.get(r.ItemId!))) continue;
      rules.push({
        item: r.IsMeso ? 0 : r.ItemId!,
        denominator: 1000000 / r.Chance,
        min: r.MinimumQuantity ?? 1,
        max: r.MaximumQuantity ?? 1,
        ...(r.QuestId && { quest: r.QuestId }),
      });
    }
    table.set(Number(key), rules);
  }
  if (extra)
    for (const [id, rules] of importDrops(extra, data)) {
      const defaults = table.get(id) ?? [];
      const existing = new Set(defaults.map((r) => r.item));
      table.set(id, [...defaults, ...rules.filter((r) => !existing.has(r.item))]);
    }
  for (const [mob, item, denominator, quest] of supplemental) {
    if (!data.mobs.has(mob) || !canTrade(data.items.get(item)) || (quest && !data.quests.has(quest)))
      continue;
    const rules = table.get(mob) ?? [];
    if (rules.some((r) => r.item === item)) continue;
    rules.push({ item, denominator, min: 1, max: 1, ...(quest && { quest }) });
    table.set(mob, rules);
  }
  return table;
}
export function rollLoot(
  table: LootTable,
  mob: number,
  rate: number,
  mesoRate: number,
  random: Dice,
  wants: (quest: number, item: number) => boolean = () => false,
  itemRate?: (item: number) => number,
) {
  const drops: { item: number; quantity: number }[] = [];
  for (const rule of table.get(mob) ?? []) {
    if (rule.quest && !wants(rule.quest, rule.item)) continue;
    if (random() * rule.denominator >= rate * (itemRate?.(rule.item) ?? 1)) continue;
    const amount = rule.min + Math.floor(random() * (rule.max - rule.min + 1));
    const quantity = rule.item ? amount : Math.floor(amount * mesoRate);
    if (quantity > 0) drops.push({ item: rule.item, quantity });
  }
  return drops.sort((a, b) => a.item - b.item);
}

// Local balance defaults for holes in the supplied cache. Imported entries
// for the same source win. The remaining rewards use rates comparable with
// other books from the same tiers of monsters.
const supplemental: readonly [mob: number, item: number, denominator: number, quest?: number][] = [
  // Wild encounters with no ordinary reward in the bundled table.
  [6130201, 2000002, 12],
  [6130201, 4006001, 40],
  [8190001, 4000272, 3],
  [8190001, 2020014, 30],
  [9400559, 4000400, 8, 4953],
  [9400559, 2000003, 15],
  [9400564, 4006000, 30],
  [9400564, 2000005, 75],
  [9400554, 2000002, 15],
  [9400555, 2000003, 15],
  [9400553, 4006000, 40],
  [9400572, 2020012, 35],
  [9400572, 4006001, 25],
  [8140555, 2020014, 40],
  [8150300, 2280000, 2000], // Red Wyvern
  [8150301, 2280011, 2000], // Blue Wyvern
  [8180000, 2290016, 100], // Manon
  [8180001, 2290022, 100], // Griffey
  [8510000, 2290031, 100], // Pianus
  [8520000, 2290039, 100],
  [8150300, 2290040, 2000],
  [8150301, 2290046, 2000],
  [8190003, 2290048, 2000], // Skelegon
  [8190004, 2290074, 2000], // Skelosaurus
  [8150201, 2290084, 2000], // Dark Cornian
  [8150200, 2290094, 2000], // Green Cornian
  [9300091, 4031452, 10, 6201],
  [9400561, 4031769, 3, 4946],
  [9400562, 4031770, 3, 4946],
  [9400560, 4000400, 2, 4953],
];
