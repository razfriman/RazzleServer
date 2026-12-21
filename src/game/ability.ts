// Ability points (AP) and skill points (SP), handed out and spent as in the
// game: 5 AP every level and, once a job is chosen, 3 SP. Max HP and MP grow by
// a random amount for the job at each level, and by another for each AP put
// into them. Improving Max HP Increase and Improving Max MP Increase add their x
// at a level-up and their y per AP. Skills open only once the skills the client
// lists as their prerequisites reach the level it asks for.
import type { Character } from './character.ts';
import type { Data } from './data.ts';

type Range = readonly [number, number];
/** By branch: beginner, warrior, magician, bowman, thief (the GM job grows like a thief). */
const levelHp: Range[] = [
  [12, 16],
  [24, 28],
  [10, 14],
  [20, 24],
  [20, 24],
];
const levelMp: Range[] = [
  [10, 12],
  [4, 6],
  [22, 24],
  [14, 16],
  [14, 16],
];
const apHp: Range[] = [
  [8, 12],
  [20, 24],
  [6, 10],
  [16, 20],
  [16, 20],
];
const apMp: Range[] = [
  [6, 8],
  [2, 4],
  [18, 20],
  [10, 12],
  [10, 12],
];
export const statCap = 999;
export const healthCap = 30000;
/** Beginners earn 1 SP a level from 2 to 7, when the client has beginner skills to spend it on. */
export const beginnerSpLevels = 7;
const improvingHp = 1000001,
  improvingMp = 2000001;

const branch = (job: number) => Math.max(0, Math.min(4, Math.floor(job / 100)));
const roll = ([lo, hi]: Range, random: () => number) => lo + Math.floor(random() * (hi - lo + 1));
function improving(c: Character, data: Data | undefined, id: number, key: 'ParameterA' | 'ParameterB') {
  const level = c.skills[id] ?? 0;
  return level ? (data?.skills.get(id)?.[level]?.[key] ?? 0) : 0;
}
export const hasBeginnerSkills = (data: Data | undefined) =>
  !!data && [...data.skills.keys()].some((id) => id < 10000);

/** Max HP and MP gained, and a beginner's SP, for the level just reached. */
export function levelGrowth(c: Character, data: Data | undefined, random: () => number) {
  const b = branch(c.job);
  c.maxHp = Math.min(
    healthCap,
    c.maxHp + roll(levelHp[b]!, random) + improving(c, data, improvingHp, 'ParameterA'),
  );
  c.maxMp = Math.min(
    healthCap,
    c.maxMp +
      roll(levelMp[b]!, random) +
      improving(c, data, improvingMp, 'ParameterA') +
      Math.floor(c.int / 10),
  );
  if (!c.job && c.level >= 2 && c.level <= beginnerSpLevels && hasBeginnerSkills(data)) c.sp++;
}

/** Max HP or MP gained from one AP. */
export function apGrowth(
  c: Character,
  data: Data | undefined,
  key: 'maxHp' | 'maxMp',
  random: () => number,
) {
  const b = branch(c.job);
  return key === 'maxHp'
    ? roll(apHp[b]!, random) + improving(c, data, improvingHp, 'ParameterB')
    : roll(apMp[b]!, random) + improving(c, data, improvingMp, 'ParameterB');
}

/** The least and most one AP adds to Max HP or MP, for the stat window. */
export function apRange(c: Character, data: Data | undefined, key: 'maxHp' | 'maxMp'): [number, number] {
  return [apGrowth(c, data, key, () => 0), apGrowth(c, data, key, () => 0.999999)];
}

/** The skills, with levels, that must come before this one. */
export function requirements(data: Data, id: number): [number, number][] {
  return Object.entries(data.skillReqs.get(id) ?? {}).map(([k, v]) => [Number(k), v]);
}
/**
 * The highest level a character may raise a skill to. Most go to their last
 * level; fourth-job skills stop at their master level, which starts at the
 * client's (or 0 for ones a skill book teaches) and books raise.
 */
export function skillCap(c: Character, data: Data, id: number) {
  const top = Object.keys(data.skills.get(id) ?? {}).length;
  const start = data.skillMasters.get(id);
  if (start === undefined) return top;
  return Math.min(top, Math.max(start, c.masters?.[id] ?? 0, c.skills[id] ?? 0));
}
/** Why a skill can't take another point, or nothing when it can. */
export function skillRefusal(c: Character, data: Data, id: number, known: (id: number) => boolean) {
  const levels = data.skills.get(id);
  const level = c.skills[id] ?? 0;
  if (!levels || !known(id)) return "That skill isn't in your skill book.";
  // Beginner skills take only the SP earned as a beginner.
  if (id < 10000 && c.job) return 'Beginner skills can only be raised before your first job.';
  if (!levels[level + 1]) return 'That skill is already mastered.';
  const cap = skillCap(c, data, id);
  if (!cap) return 'Learn that skill from a skill book first.';
  if (level >= cap) return `Read a mastery book to raise it past level ${cap}.`;
  for (const [req, need] of requirements(data, id))
    if ((c.skills[req] ?? 0) < need)
      return `Raise ${data.names.Skills[req] ?? 'skill ' + req} to level ${need} first.`;
  if (c.sp < 1) return 'You have no skill points.';
}

/**
 * The base of a basic weapon hit, from stats with equipment included: the
 * weapon's attack scaled by the main stat
 * times four plus DEX, or for bows, crossbows and claws the higher of DEX and
 * LUK. Each hit rolls 80% to 130% of it, before a skill's damage percentage.
 */
export function weaponBase(
  s: { str: number; dex: number; luk: number },
  data: Data,
  weapon: number | undefined,
  ranged: boolean,
) {
  const power = (weapon && data.items.get(weapon)?.WeaponAttack) || 1;
  return (((ranged ? Math.max(s.dex, s.luk) : s.str) * 4 + s.dex) * power) / 100;
}
export const hitRoll = [0.8, 1.3] as const;
export const rangedWeapon = (id: number | undefined) =>
  !!id && [145, 146, 147].includes(Math.trunc(id / 10000));

/**
 * What ten seconds' rest gives back: 10 HP and 3 MP, more with Improved HP
 * Recovery, a Crusader's or White Knight's Improving MP Recovery, and Improved
 * MP Recovery, which gives a tenth of the magician's level for each of its own.
 */
export function recovery(c: Character, data: Data) {
  const learned = (id: number) => data.skills.get(id)?.[c.skills[id] ?? 0];
  return {
    hp: 10 + (learned(1000000)?.Hp ?? 0),
    mp:
      3 +
      (learned(1110000)?.Mp ?? learned(1210000)?.Mp ?? 0) +
      Math.floor(((c.skills[2000000] ?? 0) * c.level) / 10),
  };
}
