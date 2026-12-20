import type { Character } from './character.ts';
import type { Player } from './player.ts';
import { grant, remove } from './inventory.ts';
import { Writer } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';
import type { ItemInfo } from './data.ts';
import { permanent } from '../protocol/character.ts';
import { skillCap } from './ability.ts';

interface Job {
  id: number;
  name: string;
  parent: number;
  level: number;
  kit: [number, number][];
}
const jobs = new Map<number, Job>();
function add(id: number, name: string, parent: number, level: number, kit: Job['kit'] = []) {
  jobs.set(id, { id, name, parent, level, kit });
}
add(100, 'Warrior', 0, 10);
add(200, 'Magician', 0, 8, [[1372005, 1]]);
add(300, 'Bowman', 0, 10, [
  [1452002, 1],
  [2060000, 500],
]);
add(400, 'Thief', 0, 10, [
  [1332005, 1],
  [1472000, 1],
  [2070000, 500],
]);
const paths: [number, string, string][] = [
  [110, 'Fighter', 'Crusader'],
  [120, 'Page', 'White Knight'],
  [130, 'Spearman', 'Dragon Knight'],
  [210, 'Fire / Poison Wizard', 'Fire / Poison Mage'],
  [220, 'Ice / Lightning Wizard', 'Ice / Lightning Mage'],
  [230, 'Cleric', 'Priest'],
  [310, 'Hunter', 'Ranger'],
  [320, 'Crossbowman', 'Sniper'],
  [410, 'Assassin', 'Hermit'],
  [420, 'Bandit', 'Chief Bandit'],
];
// The fourth job, from Leafre's instructors at level 120.
const fourth: Record<number, string> = {
  110: 'Hero',
  120: 'Paladin',
  130: 'Dark Knight',
  210: 'Arch Mage (F/P)',
  220: 'Arch Mage (I/L)',
  230: 'Bishop',
  310: 'Bowmaster',
  320: 'Marksman',
  410: 'Night Lord',
  420: 'Shadower',
};
for (const [id, name, next] of paths) {
  add(id, name, Math.floor(id / 100) * 100, 30);
  add(id + 1, next, id, 70);
  add(id + 2, fourth[id]!, id + 1, 120);
}
/** The quest that ends each family's fourth-job trials, "Hero's Quality". */
export const heroQuest: Record<number, number> = { 1: 6904, 2: 6914, 3: 6924, 4: 6934 };
/** Every job with its name, for admin tools: beginner, the advancements and GM. */
export function jobList(): { id: number; name: string; level: number }[] {
  return [
    { id: 0, name: 'Beginner', level: 1 },
    ...[...jobs.values()].map(({ id, name, level }) => ({ id, name, level })),
    { id: 500, name: 'GM', level: 1 },
  ];
}
export function promotions(current: number, family: number) {
  return [...jobs.values()].filter(
    (j) => j.parent === current && Math.floor(j.id / 100) * 100 === family,
  );
}
export function canLearn(c: Character, id: number) {
  const required = Math.floor(id / 10000);
  // Down the job's line to the beginner, whose book every job keeps.
  for (let job = c.job; ; job = jobs.get(job)?.parent ?? 0) {
    if (job === required) return true;
    if (!job) return false;
  }
}
export function advance(p: Player, id: number) {
  const job = jobs.get(id),
    { c } = p;
  if (!job || job.parent !== c.job || c.level < job.level) return false;
  if (
    p.config.RequireJobTrials &&
    job.level === 120 &&
    c.completed[heroQuest[Math.floor(id / 100)]!] === undefined
  ) {
    p.notice("Finish your instructor's trials in Leafre first.");
    return false;
  }
  if (
    p.config.RequireJobTrials &&
    (job.level === 30 || job.level === 70) &&
    !c.flags[job.level === 30 ? 'secondTrial' : 'thirdTrial']
  ) {
    p.notice('Pass the advancement trial with the specialist instructor first.');
    return false;
  }
  const copy = structuredClone(c);
  const packets: Writer[] = [];
  // The third job also asks for the Holy Stone's Necklace of Wisdom.
  const necklace =
    p.config.RequireJobTrials &&
    job.level === 70 &&
    copy.items.find((i) => i.id === 4031058 && i.slot > 0);
  if (p.config.RequireJobTrials && job.level === 70 && !necklace) {
    p.notice('Bring the Necklace of Wisdom from the Holy Stone first.');
    return false;
  }
  if (necklace) packets.push(remove(copy, necklace, 1));
  for (const [item, amount] of job.kit) {
    const changes = grant(copy, p.data, item, amount);
    if (!changes) return false;
    packets.push(...changes);
  }
  c.items = copy.items;
  c.job = id;
  c.sp += 1 + (job.parent ? 0 : 3 * (c.level - job.level));
  c.maxHp = Math.min(30000, c.maxHp + (id < 200 ? 200 : 80));
  c.maxMp = Math.min(30000, c.maxMp + (id >= 200 && id < 300 ? 200 : 40));
  c.hp = c.maxHp;
  c.mp = c.maxMp;
  p.stats('job', 'sp', 'hp', 'maxHp', 'mp', 'maxMp');
  for (const w of packets) p.send(w);
  p.send(new Writer(Out.Effect).u8(8));
  p.field.broadcast(new Writer(Out.RemotePlayerEffect).i32(c.id).u8(8), p);
  return true;
}

/**
 * Read a skill or mastery book: it serves one skill of the reader's job,
 * which must already be at the level the book asks. It works by its chance
 * and is used up either way, raising the skill's master level (a skill book
 * also brings a hidden skill into the skill window). False when it can't be
 * read, and is kept.
 */
export function readBook(p: Player, book: NonNullable<ItemInfo['Book']>) {
  const { c, data } = p;
  const id = book.Skills.find((s) => data.skills.has(s) && canLearn(c, s));
  const name = id && (data.names.Skills[id] ?? 'that skill');
  if (!id) {
    p.notice('This book is written for another job.');
    return false;
  }
  if ((c.skills[id] ?? 0) < book.Required) {
    p.notice(`Raise ${name} to level ${book.Required} before reading this book.`);
    return false;
  }
  if (skillCap(c, data, id) >= book.Master) {
    p.notice(`You already know more of ${name} than this book teaches.`);
    return false;
  }
  if (p.channel.random() * 100 >= book.Success) {
    p.notice(`The book crumbles as you read it. ${name} is unchanged.`);
    return true;
  }
  (c.masters ??= {})[id] = book.Master;
  const level = c.skills[id] ?? 0;
  p.send(
    new Writer(Out.SkillsAddPoint).u8(1).i16(1).i32(id).i32(level).i32(book.Master).i64(permanent).u8(4),
  );
  p.notice(`You can now raise ${name} to level ${book.Master}.`);
  p.dirty = true;
  return true;
}
