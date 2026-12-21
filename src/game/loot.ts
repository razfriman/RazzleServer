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
  return table;
}
export function rollLoot(
  table: LootTable,
  mob: number,
  rate: number,
  mesoRate: number,
  random: Dice,
  wants: (quest: number, item: number) => boolean = () => false,
) {
  const drops: { item: number; quantity: number }[] = [];
  for (const rule of table.get(mob) ?? []) {
    if (rule.quest && !wants(rule.quest, rule.item)) continue;
    if (random() * rule.denominator >= rate) continue;
    const amount = rule.min + Math.floor(random() * (rule.max - rule.min + 1));
    const quantity = rule.item ? amount : Math.floor(amount * mesoRate);
    if (quantity > 0) drops.push({ item: rule.item, quantity });
  }
  return drops.sort((a, b) => a.item - b.item);
}
