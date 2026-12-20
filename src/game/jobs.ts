import type { Character } from './character.ts';
import type { Player } from './player.ts';
import { grant, remove } from './inventory.ts';
import { Writer } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';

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
for (const [id, name, next] of paths) {
  add(id, name, Math.floor(id / 100) * 100, 30);
  add(id + 1, next, id, 70);
}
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
    job.level >= 30 &&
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
