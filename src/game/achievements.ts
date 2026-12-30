import type { Player } from './player.ts';
import type { Character } from './character.ts';

// Keep the existing Kerning and PQ flags so veterans retain their clears.
// No per-kill history or whole-character flags cross the wire.
const quests: Record<string, string> = {
  pq_henesys: 'Henesys',
  kerning: 'Kerning City',
  pq_ludibrium: 'Ludibrium',
  pq_ludimaze: 'Ludibrium Maze',
  pq_orbis: 'Orbis',
  pq_pirate: 'Pirate Ship',
  pq_amoria: 'Amoria',
  pq_guild: 'Sharenian Guild Quest',
  pq_horntailTrials: 'Horntail’s Trial Grounds',
};
const bosses: Record<string, string> = {
  boss_papulatus: 'Papulatus',
  boss_horntail: 'Horntail',
  boss_zakum: 'Zakum',
  boss_manon: 'Manon',
  boss_griffey: 'Griffey',
  boss_pianus: 'Pianus',
};
const fieldBosses = new Map([
  [8800002, 'boss_zakum'], // Final form only, never the arms.
  [8180000, 'boss_manon'],
  [8180001, 'boss_griffey'],
  [8510000, 'boss_pianus'],
  [8520000, 'boss_pianus'],
]);

/** Only the highest damage dealer's living party in this field shares the kill. */
export function recordFieldBoss(owner: Player, id: number) {
  const key = fieldBosses.get(id);
  if (!key) return;
  if (owner.c.hp > 0) recordClear(owner, key);
  for (const q of owner.social.nearby(owner)) if (q !== owner) recordClear(q, key);
}

/** Called once at a successful final stage, independent of bonus clocks and prize collection. */
export function recordClear(p: Player, key: string, elapsed?: number) {
  const flags = p.c.flags;
  flags[key] = (flags[key] ?? 0) + 1;
  const best = 'best_' + key;
  const improved = elapsed !== undefined && elapsed > 0 && (!flags[best] || elapsed < flags[best]);
  if (improved) flags[best] = elapsed;
  const name = quests[key] ?? bosses[key];
  if (name && flags[key] === 1) p.notice('First clear! ' + name + ' added to Achievements.');
  else if (name && improved) p.notice('New personal best for ' + name + '!');
  p.dirty = true;
  p.flush();
}

/** Personal records are read on demand. Never send unrelated or private script flags. */
export function achievements(c: Character) {
  const records = (names: Record<string, string>) =>
    Object.entries(names).map(([key, name]) => ({
      name,
      clears: c.flags[key] ?? 0,
      best: c.flags['best_' + key],
    }));
  const party = records(quests);
  const raids = records(bosses);
  const completed = Object.keys(c.completed).length;
  const milestones = [
    { name: 'First steps', value: c.level, goal: 10, unit: 'levels' },
    { name: 'Seasoned explorer', value: c.level, goal: 70, unit: 'levels' },
    { name: 'Veteran', value: c.level, goal: 120, unit: 'levels' },
    { name: 'Helping hand', value: completed, goal: 10, unit: 'quests completed' },
    { name: 'Town hero', value: completed, goal: 100, unit: 'quests completed' },
    { name: 'Monster hunter', value: c.kills, goal: 1000, unit: 'monsters defeated' },
    {
      name: 'Team player',
      value: party.reduce((n, r) => n + r.clears, 0),
      goal: 10,
      unit: 'party quest clears',
    },
    {
      name: 'On the hunt',
      value: raids.reduce((n, r) => n + r.clears, 0),
      goal: 25,
      unit: 'boss clears',
    },
    {
      name: 'Party tour',
      value: party.filter((r) => r.clears).length,
      goal: party.length,
      unit: 'different party quests',
    },
    {
      name: 'Boss tour',
      value: raids.filter((r) => r.clears).length,
      goal: raids.length,
      unit: 'different bosses',
    },
  ];
  return { party, raids, milestones };
}
