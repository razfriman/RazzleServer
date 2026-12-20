import { confirm, say, type Script } from '../scripts/dialogue.ts';
import { Writer } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';
import type { Player } from './player.ts';
import { maxMeso, type Character } from './character.ts';
import { grant, remove } from './inventory.ts';
import { award } from './combat.ts';

export interface Quest {
  id: number;
  title: string;
  start: number;
  end?: number;
  level: number;
  requires?: number;
  mob?: number;
  count?: number;
  collect?: [number, number];
  drop?: [number, number];
  reward?: [number, number];
  meso: number;
  exp: number;
  repeatMs?: number;
}
// Original server-side stories for the supplied maps. IDs are stable save keys.
export const quests: Quest[] = [
  {
    id: 1001,
    title: 'A shell for Pio',
    start: 10000,
    level: 1,
    mob: 100101,
    count: 3,
    collect: [4000000, 1],
    drop: [100101, 4000000],
    exp: 65,
    meso: 100,
    reward: [2000000, 5],
  },
  {
    id: 1002,
    title: 'A message for Lucas',
    start: 10000,
    end: 12000,
    level: 1,
    requires: 1001,
    exp: 100,
    meso: 200,
  },
  {
    id: 1003,
    title: 'Practice with Mai',
    start: 12100,
    level: 1,
    mob: 100100,
    count: 5,
    exp: 75,
    meso: 75,
    reward: [2000000, 3],
  },
  {
    id: 1004,
    title: 'Rain on the trail',
    start: 12101,
    level: 2,
    mob: 130101,
    count: 4,
    exp: 125,
    meso: 125,
  },
  { id: 1005, title: 'Harbour mail', start: 20100, end: 1002001, level: 5, exp: 200, meso: 300 },
  {
    id: 1006,
    title: 'A new blade',
    start: 20000,
    level: 4,
    mob: 130100,
    count: 5,
    exp: 150,
    meso: 175,
    reward: [1302000, 1],
  },
  {
    id: 1101,
    title: 'A remedy for Maya',
    start: 1010100,
    end: 1012101,
    level: 8,
    collect: [4000004, 5],
    drop: [210100, 4000004],
    exp: 600,
    meso: 500,
    reward: [2000001, 10],
  },
  {
    id: 1102,
    title: 'Mushrooms by the gate',
    start: 1012003,
    level: 10,
    mob: 1110100,
    count: 12,
    exp: 900,
    meso: 750,
    repeatMs: 86400000,
  },
  {
    id: 1103,
    title: 'A bundle for Blackbull',
    start: 1020000,
    level: 10,
    collect: [4000003, 10],
    drop: [130100, 4000003],
    exp: 950,
    meso: 1000,
    reward: [2040000, 1],
  },
  {
    id: 1104,
    title: 'The pig patrol',
    start: 1002001,
    level: 8,
    mob: 1210100,
    count: 10,
    exp: 500,
    meso: 600,
  },
  {
    id: 1105,
    title: 'Silk ribbons',
    start: 1002100,
    level: 12,
    collect: [4000002, 5],
    drop: [1210101, 4000002],
    exp: 1000,
    meso: 1000,
  },
  {
    id: 1106,
    title: 'Ingredients for Arwen',
    start: 1032100,
    level: 15,
    mob: 2110200,
    count: 12,
    exp: 1800,
    meso: 1200,
  },
  { id: 1107, title: 'A letter home', start: 1052000, end: 1012003, level: 15, exp: 1250, meso: 1000 },
  {
    id: 1108,
    title: 'Tracks in the dust',
    start: 1022002,
    level: 20,
    mob: 2230102,
    count: 15,
    exp: 2600,
    meso: 2000,
    reward: [2000002, 10],
  },
  {
    id: 1109,
    title: 'Lost in the tunnels',
    start: 1052102,
    level: 20,
    collect: [4000006, 6],
    exp: 2500,
    meso: 2200,
  },
  {
    id: 1110,
    title: 'Across Victoria',
    start: 1032101,
    end: 1022100,
    level: 25,
    requires: 1106,
    exp: 4000,
    meso: 3200,
  },
];
// Two delivery routes tie the cached Orbis and Ludibrium NPCs together.
for (const [base, level, route, title] of [
  [
    1200,
    30,
    [2020005, 2012012, 2012010, 2020006, 2032001, 2030003, 2032000, 2012011, 2030004, 2020007, 2030005],
    'The lost archive',
  ],
  [
    1300,
    25,
    [
      2040015, 2040004, 2040005, 2040006, 2040007, 2040008, 2040009, 2040010, 2040011, 2040012, 2040013,
      2040015,
    ],
    'Factory inspection',
  ],
] as const) {
  for (let i = 1; i < route.length; i++)
    quests.push({
      id: base + i,
      title: title + ' ' + i,
      start: route[i - 1]!,
      end: route[i]!,
      requires: i > 1 ? base + i - 1 : undefined,
      level,
      exp: 500 + i * 100,
      meso: 250 * i,
      reward: i === route.length - 1 ? [2000002, 25] : undefined,
    });
}
// Regional hunting commissions and deliveries, in their own ID range.
const commissions: [number, number, string, number, number, number][] = [
  [1401, 1012102, 'Pia and the blue caps', 8, 2220100, 6],
  [1402, 1061004, 'A path through the temple', 25, 2230100, 12],
  [1403, 1052103, 'Night shift for Nella', 15, 1210103, 10],
  [1404, 1061003, 'Keeping the baths clear', 20, 2130103, 8],
  [1405, 1040001, 'Clear the west road', 12, 1210101, 8],
  [1406, 1040000, 'Timber for the gate', 12, 1130100, 10],
  [1407, 1081100, 'Shore patrol', 25, 3230102, 8],
  [1408, 1081101, 'The clattering pier', 30, 4230104, 10],
  [1409, 1081102, 'Tortie watch', 30, 4130101, 12],
  [1410, 1052012, 'A bat in the wiring', 15, 2300100, 10],
  [1411, 2010000, 'Orbis patrol', 25, 3230200, 12],
  [1412, 2030002, 'Outpost supply line', 40, 5130104, 15],
  [1413, 2030012, 'The tower keepers', 25, 5200000, 10],
  [1414, 2002002, 'Winter lights', 30, 5200001, 8],
  [1415, 2020003, 'White Fang tracks', 40, 5140000, 10],
  [1416, 2030007, 'An inscription in the ice', 45, 5130107, 20],
  [1417, 2030001, 'A safe passage', 45, 5130108, 20],
  [1418, 2041004, 'A broken spring', 25, 3230306, 8],
  [1419, 2041005, 'Toys on the loose', 25, 3000005, 10],
  [1420, 2050005, 'A signal from space', 35, 4230119, 12],
  [1421, 2050001, 'Laboratory perimeter', 40, 4230116, 15],
  [1422, 2040003, 'Maintenance day', 30, 4230111, 8],
  [1423, 2040023, 'Find the patrol', 25, 3110102, 12],
  [1424, 2040001, 'Guard the blocks', 30, 4230109, 8],
  [1425, 2040002, 'A royal challenge', 35, 4230110, 8],
  [1426, 2041011, 'Yellow alert', 35, 4230120, 8],
  [1427, 2041012, 'Pink alert', 35, 4230121, 8],
  [1428, 2050006, 'Interference', 40, 4230117, 12],
  [1429, 2040017, 'Green alert', 35, 4230116, 10],
  [1430, 2050007, 'Odd transmissions', 40, 4230118, 12],
  [1431, 2040018, 'Black alert', 40, 4230118, 15],
  [1432, 2050002, 'Truce at the base', 35, 4230119, 15],
  [1433, 9110002, 'An unexpected visitor', 25, 1210102, 15],
  [1434, 1002003, 'A friend in need', 8, 210100, 6],
];
for (const [id, start, title, level, mob, count] of commissions)
  quests.push({
    id,
    start,
    title,
    level,
    mob,
    count,
    exp: level * 80,
    meso: level * 40,
    repeatMs: 86400000,
  });
quests.push({
  id: 1435,
  start: 1061005,
  title: 'The pink blossom',
  level: 15,
  collect: [4031025, 1],
  meso: 2500,
  exp: 1500,
});
const byId = new Map(quests.map((q) => [q.id, q]));
function progress(p: Player, q: Quest) {
  const w = new Writer(Out.Message).u8(1);
  const n = p.c.quests[q.id];
  w.bool(n !== undefined).i32(q.id);
  if (n !== undefined) w.string(String(n).padStart(3, '0'));
  p.send(w);
}
function available(p: Player, q: Quest) {
  const { completed, quests, level } = p.c;
  return (
    level >= q.level &&
    quests[q.id] === undefined &&
    (!q.requires || completed[q.requires] !== undefined) &&
    (completed[q.id] === undefined || (!!q.repeatMs && p.channel.now() - completed[q.id]! >= q.repeatMs))
  );
}
export function onKill(p: Player, id: number) {
  for (const key of Object.keys(p.c.quests)) {
    const q = byId.get(Number(key));
    if (!q) continue;
    if (q.mob === id && p.c.quests[q.id]! < q.count!) {
      p.c.quests[q.id]!++;
      progress(p, q);
      p.dirty = true;
    }
    if (q.drop?.[0] === id && quantity(p.c, q.drop[1]) < (q.collect?.[1] ?? 1))
      p.field.drop(p.c.id, 0, p.body.position, q.drop[1], 1);
  }
}
function quantity(c: Character, id: number) {
  return c.items.reduce((n, i) => n + (i.id === id && i.slot > 0 ? i.quantity : 0), 0);
}
function objective(p: Player, q: Quest) {
  const lines = [q.title];
  if (q.mob)
    lines.push('Defeat ' + p.data.names.Mobs[q.mob] + ' ' + (p.c.quests[q.id] ?? 0) + '/' + q.count);
  if (q.collect)
    lines.push(
      'Bring ' +
        p.data.names.Items[q.collect[0]] +
        ' ' +
        quantity(p.c, q.collect[0]) +
        '/' +
        q.collect[1],
    );
  lines.push('Report to ' + p.data.names.Npcs[q.end ?? q.start] + '.');
  return lines.join('\r\n');
}
function ready(p: Player, q: Quest) {
  return (
    (p.c.quests[q.id] ?? -1) >= (q.count ?? 0) &&
    (!q.collect || quantity(p.c, q.collect[0]) >= q.collect[1])
  );
}
// Where each NPC stands, for "talk to X in Y". Built once from the map data.
let homes: Map<number, number> | undefined;
function home(p: Player, npc: number) {
  if (!homes) {
    homes = new Map();
    for (const [id, m] of p.data.maps)
      for (const n of m.Npcs) if (!homes.has(n.MapleId)) homes.set(n.MapleId, id);
  }
  const map = homes.get(npc);
  return map === undefined ? '' : (p.data.names.Maps[map] ?? '');
}
export type Mark = 'new' | 'busy' | 'ready';
/** The quest log: active quests with their goals, what is open now, and marks for NPCs here. */
export function journal(p: Player) {
  const { names } = p.data;
  const npcName = (id: number) => (id === 9900000 ? 'KIN' : (names.Npcs[id] ?? 'Villager'));
  const reward = (q: Quest) => ({
    exp: q.exp,
    meso: q.meso,
    ...(q.reward && { item: (names.Items[q.reward[0]] ?? 'Item') + ' ×' + q.reward[1] }),
  });
  const active = quests
    .filter((q) => p.c.quests[q.id] !== undefined)
    .map((q) => {
      const goals: { text: string; have: number; need: number }[] = [];
      if (q.mob)
        goals.push({
          text: 'Defeat ' + (names.Mobs[q.mob] ?? 'monsters'),
          have: Math.min(p.c.quests[q.id]!, q.count!),
          need: q.count!,
        });
      if (q.collect)
        goals.push({
          text: 'Bring ' + (names.Items[q.collect[0]] ?? 'items'),
          have: Math.min(quantity(p.c, q.collect[0]), q.collect[1]),
          need: q.collect[1],
        });
      const to = q.end ?? q.start;
      return {
        id: q.id,
        title: q.title,
        npc: npcName(to),
        where: home(p, to),
        goals,
        reward: reward(q),
        ready: ready(p, q),
      };
    });
  const open = quests
    .filter((q) => available(p, q))
    .sort((a, b) => b.level - a.level)
    .slice(0, 12)
    .map((q) => ({
      id: q.id,
      title: q.title,
      level: q.level,
      npc: npcName(q.start),
      where: home(p, q.start),
      reward: reward(q),
    }));
  const marks: Record<number, Mark> = {};
  const rank = { new: 1, busy: 2, ready: 3 };
  const mark = (npc: number, m: Mark) => {
    if (!marks[npc] || rank[m] > rank[marks[npc]]) marks[npc] = m;
  };
  const here = new Set([...p.field.npcs.values()].map((n) => n.MapleId));
  for (const q of quests) {
    const to = q.end ?? q.start;
    if (p.c.quests[q.id] !== undefined && here.has(to)) mark(to, ready(p, q) ? 'ready' : 'busy');
    else if (here.has(q.start) && available(p, q)) mark(q.start, 'new');
  }
  return { active, open, done: Object.keys(p.c.completed).length, marks };
}
export function showQuests(p: Player) {
  const active = quests.filter((q) => p.c.quests[q.id] !== undefined);
  if (!active.length)
    return p.notice('No active quests. Talk to Mai on Maple Island to begin training.');
  for (const q of active) p.notice(objective(p, q).replaceAll('\r\n', '  '));
}
function complete(p: Player, q: Quest, npc: number) {
  if (
    (q.end ?? q.start) !== npc ||
    (p.c.quests[q.id] ?? -1) < (q.count ?? 0) ||
    p.c.meso > maxMeso - q.meso
  )
    return false;
  const c = structuredClone(p.c),
    changes: Writer[] = [];
  if (q.collect) {
    let needed = q.collect[1];
    for (const item of [...c.items]) {
      if (item.id !== q.collect[0] || item.slot <= 0) continue;
      const n = Math.min(item.quantity, needed);
      changes.push(remove(c, item, n));
      needed -= n;
      if (!needed) break;
    }
    if (needed) return false;
  }
  if (q.reward) {
    const w = grant(c, p.data, ...q.reward);
    if (!w) return false;
    changes.push(...w);
  }
  delete c.quests[q.id];
  c.completed[q.id] = p.channel.now();
  c.meso += q.meso;
  Object.assign(p.c, c);
  for (const w of changes) p.send(w);
  progress(p, q);
  p.stats('meso');
  award(p, q.exp);
  return true;
}
export function questScript(p: Player, npc: number): Script | undefined {
  const current = quests.find((q) => p.c.quests[q.id] !== undefined && (q.end ?? q.start) === npc);
  const q =
    current ??
    quests.find((q) => q.start === npc && available(p, q)) ??
    quests.find((q) => q.start === npc && p.c.quests[q.id] !== undefined);
  if (!q) {
    const here = quests.filter((v) => v.start === npc || v.end === npc);
    if (!here.length) return;
    return function* () {
      const next = here.find((v) => p.c.completed[v.id] === undefined);
      if (!next) {
        yield say(
          here.some((v) => v.repeatMs)
            ? 'Your commission is complete. Come back after a full day.'
            : 'Thanks for helping us.',
        );
        return;
      }
      const before = byId.get(next.requires ?? 0);
      const source = before && p.c.completed[before.id] === undefined ? before : next;
      yield say(
        source.title +
          ' starts at level ' +
          source.level +
          ' with ' +
          p.data.names.Npcs[source.start] +
          '.',
      );
    };
  }
  return function* () {
    if (current) {
      if (
        yield confirm(
          objective(p, q) + '\r\nTurn this in for ' + q.exp + ' EXP and ' + q.meso + ' mesos?',
        )
      ) {
        yield say(
          complete(p, q, npc)
            ? 'Thank you! Your reward is ready.'
            : 'Check the objectives and make room for the reward.',
        );
      }
    } else if (!available(p, q)) yield say(objective(p, q));
    else if ((yield confirm(objective(p, q) + '\r\nAccept this quest?')) && available(p, q)) {
      p.c.quests[q.id] = 0;
      p.dirty = true;
      progress(p, q);
      yield say(objective(p, q));
    }
  };
}
