// The Amorian Challenge: Amoria's party quest. Six adventurers, at least one
// of each gender, work through Amos the Strong's six trials and then raid his
// vault. Rules follow the game of the v55 client's day; the code is our own.
import { PartyQuest, type QuestSpec } from './partyquest.ts';
import type { Field } from './field.ts';
import type { Player } from './player.ts';

export const apq = {
  /** Amos' Training Ground, where tickets are traded and checked. */
  training: 670010000,
  /** Where the party gathers to start. */
  entrance: 670010100,
  mirror: 670010200,
  /** Three copies of the rope stage; clearing the mirror opens a gate to one of them. */
  strings: [670010300, 670010301, 670010302],
  switcher: 670010400,
  standing: 670010500,
  hearts: 670010600,
  love: 670010700,
  couples: 670010750,
  vault: 670010800,
  exit: 670011000,
};
export const apqItems = {
  ticket: 4031592,
  lipKey: 4031593,
  fang: 4031594,
  shard: 4031595,
  hammer: 4031596,
  code: 4031597,
};
export const apqMobs = {
  /** Called by the Glimmer Man once the mirror stage is empty: it carries the Wing Hammer. */
  fierry: 9400518,
  /** The Geist Balrog's first form; its last form drops the Geist Fang. */
  balrog: 9400536,
  /** Called when the party gives up on the ropes. */
  strings: [9400515, 9400516, 9400517],
  /** One per member standing on a right platform, after a wrong try at the switcher. */
  slimes: [9400519, 9400520, 9400521, 9400522],
};
/** Cupid Code Pieces Amos wants on the fourth stage. */
export const CODE_PIECES = 50;
/** Tries at the ropes before monsters come and the answer changes. */
export const ROPE_TRIES = 7;
/** Members who stand on the ropes and switches. */
export const STANDERS = 5;
/** The fourth stage's clear leaves this long for the gates, while the rest of the clock is kept. */
export const GATE_SECONDS = 240;

/** Which trial a map holds, from 1. */
export function apqStage(map: number) {
  if (map === apq.mirror) return 1;
  if (apq.strings.includes(map)) return 2;
  if (map === apq.switcher) return 3;
  if (map === apq.standing) return 4;
  if (map === apq.hearts) return 5;
  if (map === apq.love) return 6;
  return 0;
}

/** How many of the quest's members stand in each of a map's areas. */
export function onAreas(pq: PartyQuest, field: Field) {
  const areas = field.info.Areas ?? [];
  const counts = areas.map(() => 0);
  for (const q of pq.players) {
    if (q.field !== field) continue;
    const at = q.body.position;
    const i = areas.findIndex(
      (a) => at.x >= a.X1 && at.x <= a.X2 && at.y >= a.Y1 - 10 && at.y <= a.Y2 + 10,
    );
    if (i >= 0) counts[i]!++;
  }
  return counts;
}
/** Whether a member stands inside one area of their map. */
export function inArea(p: Player, index: number) {
  const a = p.field.info.Areas?.[index];
  const at = p.body.position;
  return !!a && at.x >= a.X1 && at.x <= a.X2 && at.y >= a.Y1 - 10 && at.y <= a.Y2 + 10;
}

/** A combination as one number a slot: members on each rope or switch. */
export const encode = (slots: number[]) => slots.join(',');
/** Five members spread over the three ropes. */
export function ropeAnswer(random: () => number) {
  const slots = [0, 0, 0];
  for (let i = 0; i < STANDERS; i++) slots[Math.floor(random() * 3)]!++;
  return slots;
}
/** Five of the nine switches, one member on each. */
export function switchAnswer(random: () => number) {
  const order = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  const slots = Array<number>(9).fill(0);
  for (const i of order.slice(0, STANDERS)) slots[i] = 1;
  return slots;
}

/** Where the rope stage's monsters come from when the party runs out of tries. */
const ropeSpawns = [619, 299, 47, -140, -471];
/** Where slimes land at the switcher. */
const slimeSpawns: [number, number][] = [
  [2303, 240],
  [1832, 150],
  [1656, 300],
  [1379, 150],
  [1171, 240],
];
export function ropeMonsters(pq: PartyQuest, field: Field) {
  for (const x of ropeSpawns)
    for (let i = 0; i < 2; i++) for (const id of apqMobs.strings) pq.place(field, id, x, -840);
}
export function slimes(pq: PartyQuest, field: Field, count: number) {
  for (let i = 0; i < count; i++) {
    const id = apqMobs.slimes[Math.floor(pq.channel.random() * apqMobs.slimes.length)]!;
    const [x, y] = slimeSpawns[Math.floor(pq.channel.random() * slimeSpawns.length)]!;
    pq.place(field, id, x, y);
  }
}

/** The seven gates of the fifth stage, named on the map. */
export const gates = ['gate00', 'gate01', 'gate02', 'gate03', 'gate04', 'gate05', 'gate06'];
const GATE_OPEN = 4;
export const gateOpen = (field: Field, name: string) => field.reactors.named(name)?.state === GATE_OPEN;

export const amoria: QuestSpec = {
  key: 'amoria',
  title: 'the Amorian Challenge',
  recruit: apq.entrance,
  levels: [40, 200],
  size: [6, 6],
  maps: [
    apq.mirror,
    ...apq.strings,
    apq.switcher,
    apq.standing,
    apq.hearts,
    apq.love,
    apq.couples,
    apq.vault,
  ],
  entry: () => apq.mirror,
  exit: apq.exit,
  minutes: 75,
  exclusive: [apqItems.fang, apqItems.shard, apqItems.hammer, apqItems.code],
  // The vault's boxes are the reward.
  prizes: [],
  stageExp: [2000, 4000, 6000, 8000, 9000, 11000],
  rule(group) {
    const genders = new Set(group.map((q) => q.c.gender));
    return genders.size < 2
      ? 'Amos asks for at least one lady and one gentleman in the party.'
      : undefined;
  },
  setup(pq) {
    // The mirror's monsters, and the Balrog, stay dead once killed. The first
    // two stages drop nothing, so Cupid Code Pieces come from the fourth.
    const mirror = pq.field(apq.mirror);
    mirror.respawn = false;
    mirror.loot = false;
    for (const map of apq.strings) pq.field(map).loot = false;
    const love = pq.field(apq.love);
    love.respawn = false;
    pq.place(love, apqMobs.balrog, 942, 478);
    pq.state.gate = -1;
  },
  route(pq, p, portal) {
    const field = p.field;
    const name = portal.Label;
    // The mirror stage: each gender takes its own side, and after the clear
    // one of the three gates at the top leads on.
    if (field.id === apq.mirror) {
      if (name === 'male00' || name === 'female00') {
        const female = name === 'female00';
        if (p.c.gender !== (female ? 1 : 0)) {
          p.notice(
            female
              ? "This way leads to the ladies' side. Gentlemen, take the other portal."
              : "This way leads to the gentlemen's side. Ladies, take the other portal.",
          );
          return false;
        }
        return pq.enter(p, apq.mirror, female ? 'female01' : 'male01');
      }
      const gate = /^go0([0-2])$/.exec(name);
      if (gate && pq.cleared.has(1) && Number(gate[1]) === pq.state.gate)
        return pq.enter(p, apq.strings[pq.state.gate]!);
      return undefined;
    }
    // The fifth stage's doors let members through only once their gate is broken.
    if (field.id === apq.hearts) {
      const door = /^gt0([0-6])PCS$/.exec(name);
      if (!door) return undefined;
      if (!gateOpen(field, `gate0${door[1]}`)) {
        p.notice('The gate is not open yet.');
        return false;
      }
      return pq.enter(p, apq.hearts, `gt0${door[1]}PIB`);
    }
    return undefined;
  },
  closed(pq, from, to) {
    const a = apqStage(from),
      b = apqStage(to);
    return b > a && a > 0 && !pq.cleared.has(a);
  },
  timeout(pq) {
    pq.end();
  },
};

/** Clear the mirror stage: one of the three gates at the top opens. */
export function openMirrorGate(pq: PartyQuest, field: Field) {
  pq.state.gate = Math.floor(pq.channel.random() * 3);
  pq.clear(1, field);
  pq.notice(
    `A gate has opened at the top of the stage: the ${['left', 'middle', 'right'][pq.state.gate]} one.`,
  );
}
/** The fourth stage keeps the rest of the clock aside, leaving four minutes for the gates. */
export function startGateRun(pq: PartyQuest) {
  if (pq.seconds >= 300) {
    pq.state.saved = pq.seconds;
    pq.setTime(GATE_SECONDS);
  }
}
/** The gates are down: the kept time comes back, less what the run took. */
export function endGateRun(pq: PartyQuest) {
  if (!pq.state.saved) return;
  const used = GATE_SECONDS - pq.seconds;
  pq.setTime(Math.max(60, pq.state.saved - used));
  pq.state.saved = 0;
}

export const isAmoria = (p: Player) =>
  p.instance instanceof PartyQuest && p.instance.spec === amoria ? p.instance : undefined;
