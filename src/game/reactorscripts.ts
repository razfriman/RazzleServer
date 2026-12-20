// What v55 reactors do when they finish. The client names a script for each
// (its Reactor/<id>.img "action") but leaves the outcome to the server, so the
// outcomes are written here, keyed by the reactor's own ID: several reactors
// share a script name but give different things. A reactor not listed still
// breaks and resets; it just leaves nothing behind.
import type { ReactorAction } from './reactors.ts';

/** Zakum's eight arms, raised with his body. */
export const zakumArms = [8800003, 8800004, 8800005, 8800006, 8800007, 8800008, 8800009, 8800010];
/**
 * Zakum's parts in spawn order. The client draws a later monster over an earlier one (Horntail's
 * own data revives its tails and wings first and its heads last), so the arms come before the
 * body to sit behind it.
 */
export const zakumParts = [...zakumArms, 8800000];

type Outcome = ReactorAction extends infer A ? (A extends unknown ? Omit<A, 'state'> : never) : never;
/** An item; with `chance` N it drops one time in N, before the world's drop rate. */
const item = (id: number, chance?: number): Outcome =>
  chance ? { kind: 'item', item: id, count: 1, chance } : { kind: 'item', item: id, count: 1 };
/** A pile of mesos between `min` and `max`, one time in `chance`. */
const mesos = (min: number, max: number, chance?: number): Outcome =>
  chance ? { kind: 'meso', amount: min, max, chance } : { kind: 'meso', amount: min, max };
const mob = (id: number, count = 1, at?: { x: number; y: number }): Outcome =>
  at ? { kind: 'mob', mob: id, count, at } : { kind: 'mob', mob: id, count };
const warp = (...maps: number[]): Outcome => ({ kind: 'warp', map: maps[0]!, maps });

// The Dead Mine boxes on the way to Zakum hold potions, keys, the document and
// mesos; some hold monsters, and some send you back to the start.
const deadMine: Record<number, Outcome[]> = {
  2110000: [warp(280010000)],
  2111000: [mob(9300004, 3)],
  2112000: [item(2000004)],
  2112001: [item(2020001)],
  2112002: [item(2020001)],
  2112003: [item(2000005)],
  2112004: [item(4001016)],
  2112005: [item(4001015)],
  2112006: [mesos(12500, 17500)],
  2112007: [item(2022001)],
  2112008: [item(2000004)],
  2112009: [item(2020001)],
  2112010: [item(2000005)],
  2112011: [item(4001016)],
  2112012: [item(4001015)],
  2112013: [mesos(125, 175)],
  2112014: [item(4001018)],
  // Zakum's altar: the Eye of Fire brings Zakum's body and its eight arms.
  2111001: zakumParts.map((id) => mob(id, 1, { x: -10, y: -204 })),
};

// Boxes, flowers and pots around the world, with the quest items found in them.
const fieldBoxes: Record<number, Outcome[]> = {
  // Maple Island's boxes.
  2000: [
    mesos(8, 15, 2),
    item(4031161),
    item(4031162),
    item(2010009, 2),
    item(2010000, 4),
    item(2000000, 4),
    item(2000001, 7),
    item(2000002, 10),
    item(2000003, 15),
  ],
  // Ellinia's flowers and the Sleepywood pots.
  1012000: [mesos(20, 40, 2), item(2000000, 6), item(4000003, 6), item(4031150, 3)],
  1072000: [item(4031165, 4)],
  // Florina Beach's coconut trees.
  1102000: [item(4000136)],
  1102001: [item(4000136)],
  1102002: [item(4000136)],
  // Orbis's boxes.
  2002000: [mesos(60, 80, 2), item(2000002, 4), item(2000001, 2), item(4031198, 2)],
  // Omega Sector's quest boxes.
  2212000: [mesos(80, 100, 2), item(4031142, 2), item(2000002, 3)],
  2212001: [mesos(80, 100, 2), item(4031141, 2), item(2000002, 3)],
  2212002: [mesos(80, 100, 2), item(4031143, 2), item(2000002, 3)],
  2212003: [mesos(80, 100, 2), item(4031107, 2)],
  2212004: [mesos(80, 100, 2), item(4031116, 2), item(2000001, 2)],
  2212005: [item(4031136, 8)],
  // Korean Folk Town's boxes.
  2222000: [mesos(80, 120, 2), item(4031231, 2), item(4031258, 2), item(2000002, 3)],
  // Aqua Road's shells.
  2302000: [
    mesos(75, 90, 2),
    item(2000001, 3),
    item(2022040, 6),
    ...[4031274, 4031275, 4031276, 4031277, 4031278].map((id) => item(id, 50)),
  ],
  2302001: [mesos(105, 140, 2), item(2000002, 3), item(2022040, 4)],
  2302002: [mesos(55, 70, 2), item(2000001, 3), item(2022040, 8)],
  // Mu Lung's herb patches.
  2502000: [item(2022116)],
  2502001: [item(2022116)],
};

// Quest and party quest reactors.
const quests: Record<number, Outcome[]> = {
  // Third-job and fourth-job trials.
  2112016: [item(4001113)],
  2112017: [item(4001114)],
  2302003: [item(4161017)],
  2302005: [item(4031508)],
  2401001: [mob(9300089)],
  2401002: [mob(9300090)],
  // Ludibrium: the toy factory trap, its secret entrances, the party quest
  // boxes and the Papulatus clock.
  2200000: [warp(221024400)],
  2200001: [warp(922000020, 922000021)],
  2201000: [mob(9300011, 10)],
  2201004: [mob(8500000, 1, { x: -410, y: -400 })],
  // Horntail's crystal: Summon Horntail hatches into his parts.
  2401000: [mob(8810026, 1, { x: 71, y: 260 })],
  2202000: [item(4031094)],
  2202001: [item(4031092)],
  // Korean Folk Town's goblin kings and the quest monster.
  2221000: [mob(7130400)],
  2221001: [mob(7130401)],
  2221002: [mob(7130402, 1, { x: -340, y: 100 })],
  2221003: [mob(9500400)],
  2221004: [mob(9500400)],
  // The guild quest: Sharenian's boxes and Ergoth with his four guards.
  9201002: [
    mob(9300028),
    mob(9300031, 1, { x: 130, y: 90 }),
    mob(9300032, 1, { x: 540, y: 90 }),
    mob(9300029, 1, { x: 130, y: 150 }),
    mob(9300030, 1, { x: 540, y: 150 }),
  ],
  9202000: [item(1032033)],
  9202009: [item(1032033)],
  // Their rooms' chests: the Longinus Spears, the Rusty Key, the vassals' food
  // and drink, and Sharen III's clothes, one in each maze's end. The banquet
  // and cellar also hold empty look-alikes (9202010 and 9202011).
  9202001: [item(4001025)],
  9202002: [item(4001037)],
  9202003: [item(4001029)],
  9202004: [item(4001030)],
  9202005: [item(4001031)],
  9202006: [item(4001032)],
  9202007: [item(4001033)],
  9202008: [item(4001034)],
  // The Gargoyle's offering wakes eight Jr. Gargoyles, who carry Marks of Evil.
  9201000: [mob(9300033, 8, { x: -100, y: 50 })],
  // The Amorian Challenge: the Wing Hammer breaks the Magik Mirror into a
  // shard, and the boxes of Amos' vault hold capes, earrings, scrolls,
  // potions, ores and the Amorian Relaxer.
  6702000: [item(4031595)],
  ...Object.fromEntries(
    [6702003, 6702004, 6702005, 6702006, 6702007, 6702008, 6702009, 6702010, 6702011, 6702012].map(
      (id) => [
        id,
        [
          ...[2000005, 2020010, 2020013, 2020020, 2022015, 2022180, 4020007].map((x) => item(x, 5)),
          ...[2022181, 2022182].map((x) => item(x, 10)),
          item(2022179, 15),
          ...[2040005, 2041035, 2041037, 2041039, 2041041, 4011006, 4021007, 4021008].map((x) =>
            item(x, 20),
          ),
          ...[1032043, 1032044, 1032045].map((x) => item(x, 25)),
          ...[1102099, 1102100].map((x) => item(x, 30)),
          item(3010011, 50),
        ],
      ],
    ),
  ),
  // The pirate party quest: the Lord Pirate's boxes hide more of his crew or
  // concentrates, and his treasure chests, opened with a Lord Pirate's Key to
  // Chest, spill ores and potions.
  2511000: [mob(9300109, 3), mob(9300110, 5)],
  2511001: [mob(9300124, 6), mob(9300125, 6)],
  2512000: [item(2022131, 2), item(2022132, 2), mesos(30, 60)],
  2512001: [
    ...[4010004, 4010005, 4010006, 4010007, 4020007, 4020008].flatMap((x) => [item(x, 2), item(x, 2)]),
    ...[2020000, 2020001, 2020003, 2020004, 2020009, 2020010].map((x): Outcome => ({
      kind: 'item',
      item: x,
      count: 3,
      chance: 3,
    })),
    item(2020028, 3),
  ],
  // Ludibrium party quest: boxes that hold Passes of Dimension.
  2201001: [item(4001022)],
  2202003: [item(4001022)],
  // Henesys party quest: primrose leaves hold the seeds, the shrubs a potion.
  ...Object.fromEntries(
    [4001095, 4001096, 4001097, 4001098, 4001099, 4001100].map((seed, i) => [
      9102002 + i,
      [item(seed, 3)],
    ]),
  ),
  ...Object.fromEntries(
    [9102000, 9102001].map((id) => [
      id,
      [2010000, 2010001, 2010002, 2010003, 2010004, 2020000, 2020001, 2020002].map((x) => item(x, 2)),
    ]),
  ),
};

export const reactorOutcomes: Record<number, Outcome[]> = { ...deadMine, ...fieldBoxes, ...quests };
