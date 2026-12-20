// The Lord Pirate's ship: Herb Town's party quest. Three to six adventurers
// board the pirate ship to free Wu Yang, Guon's son. Each stage has its own
// clock, and the Lord Pirate grows stronger for every treasure chest the
// party opens on the way. Rules follow the game of the v55 client's day; the
// code is our own.
import { PartyQuest, type QuestSpec } from './partyquest.ts';
import type { Field } from './field.ts';
import type { Player } from './player.ts';
import { point, type Spawn } from './data.ts';

export const ppq = {
  /** Over the Pirate Ship, where Guon gathers parties. */
  recruit: 251010404,
  way: 925100000,
  head: 925100100,
  decks: [925100200, 925100300],
  /** Each deck's side room of hiding bellflowers, with the Lord Pirate's chest. */
  gardens: [925100201, 925100301],
  /** Each deck's other side room, of the Lord Pirate's devoted servants. */
  servants: [925100202, 925100302],
  engine: 925100400,
  captain: 925100500,
  thanks: 925100600,
  exit: 925100700,
};
export const ppqItems = {
  /** Seals the doors of the ship's engine room; its pirates carry them. */
  oldKey: 4001117,
  /** The Marks of the Rookie, Rising and Veteran Pirate Guon asks for, in order. */
  marks: [4001120, 4001121, 4001122],
  /** Opens a Lord Pirate's chest; the Lord Pirate himself sometimes carries one. */
  chestKey: 4031437,
};
export const ppqMobs = {
  /** The Enraged Mr. Alli, Kru and Captain at the ship's head, who carry each kind of mark. */
  marks: [9300114, 9300115, 9300116],
  /** The Lord Pirate, angrier for each chest opened: none, one, two or more. */
  lords: [9300119, 9300105, 9300106],
  /** The Kru and Captains guarding each deck. */
  deck: [9300124, 9300125],
};
/** Marks of each kind Guon wants. */
export const MARKS = 20;
/** The engine room's four doors, named on the map. */
export const doors = ['sMob1', 'sMob2', 'sMob3', 'sMob4'];
/** Each stage's clock in minutes, from the way to the ship to the Lord Pirate. */
const stageMinutes = [4, 6, 6, 6, 6, 8];
/** The EXP each member earns for freeing Wu Yang, by chests opened. */
export const rescueExp = [28000, 35000, 42000];
/** Where the Lord Pirate waits, and Wu Yang appears once he falls. */
const lordAt = { x: 777, y: 140 };
/** A sealed door stops the pirates spawning this close to it. */
const SEAL = { x: 160, y: 75 };

/** Which stage a map holds, from 1; side rooms belong to their deck. */
export function ppqStage(map: number) {
  if (map === ppq.way) return 1;
  if (map === ppq.head) return 2;
  for (const i of [0, 1])
    if (map === ppq.decks[i] || map === ppq.gardens[i] || map === ppq.servants[i]) return 3 + i;
  if (map === ppq.engine) return 5;
  if (map === ppq.captain) return 6;
  if (map === ppq.thanks) return 7;
  return 0;
}

export const sealed = (field: Field, name: string) => (field.reactors.named(name)?.state ?? 0) >= 1;
const allSealed = (field: Field) => doors.every((d) => sealed(field, d));
/** Whether a sealed door stands over a spawn point of the engine room. */
function sealedNear(field: Field, s: Spawn) {
  return doors.some((name) => {
    const r = field.reactors.named(name);
    const at = point(s.Position);
    return (
      !!r && r.state >= 1 && Math.abs(at.x - r.spawn.x) <= SEAL.x && Math.abs(at.y - r.spawn.y) <= SEAL.y
    );
  });
}

/** Which mark Guon wants now: 0 to 2, or 3 once all are in. */
export const markStage = (pq: PartyQuest) => pq.state.mark ?? 0;
/** The ship's head brings only the pirates whose mark Guon wants now. */
export function nextMark(pq: PartyQuest) {
  const head = pq.field(ppq.head);
  pq.state.mark = markStage(pq) + 1;
  const want = ppqMobs.marks[pq.state.mark];
  head.remove();
  if (want === undefined) {
    head.respawn = false;
    return;
  }
  head.refill();
}

/** The Lord Pirate for the chests opened, placed once. */
export function callLord(pq: PartyQuest) {
  if (pq.state.lord) return;
  const captain = pq.field(ppq.captain);
  const id = ppqMobs.lords[Math.min(2, pq.state.chests ?? 0)]!;
  const at = captain.ground(lordAt);
  pq.place(captain, id, at.x, at.y);
  pq.state.lord = id;
}

/** Where the Kru and Captains of a deck stand when the party arrives. */
const deckGuards: [number, number, number][] = [
  [ppqMobs.deck[0]!, 430, 75],
  [ppqMobs.deck[1]!, 1600, 75],
  [ppqMobs.deck[0]!, 430, 238],
  [ppqMobs.deck[1]!, 1600, 238],
];

const notOpen = (p: Player) => {
  p.notice('The portal is not opened yet.');
  return false;
};

export const pirate: QuestSpec = {
  key: 'pirate',
  title: 'the Lord Pirate',
  recruit: ppq.recruit,
  levels: [55, 100],
  size: [3, 6],
  maps: [
    ppq.way,
    ppq.head,
    ...ppq.decks,
    ...ppq.gardens,
    ...ppq.servants,
    ppq.engine,
    ppq.captain,
    ppq.thanks,
  ],
  entry: () => ppq.way,
  exit: ppq.exit,
  minutes: stageMinutes[0]!,
  exclusive: [ppqItems.oldKey, ...ppqItems.marks],
  // Wu Yang's thanks: concentrates, ores and potions, and now and then a Lord Pirate's Hat.
  prizes: [
    [2022131, 10],
    [2022132, 10],
    [2000004, 20],
    [2000005, 10],
    [2020013, 10],
    [2020014, 10],
    [2020015, 10],
    [4010004, 5],
    [4010005, 5],
    [4010006, 5],
    [4010007, 5],
    [4020007, 3],
    [4020008, 3],
    [2040501, 1],
    [2040504, 1],
    [1002572, 1],
    [1002573, 1],
  ],
  setup(pq) {
    pq.state.stage = 1;
    pq.state.mark = 0;
    pq.state.chests = 0;
    // Only the head of the ship and the engine room send more pirates.
    for (const map of [ppq.way, ...ppq.decks, ...ppq.gardens, ...ppq.servants, ppq.captain])
      pq.field(map).respawn = false;
    const head = pq.field(ppq.head);
    head.allow = (s) => s.MapleId === ppqMobs.marks[markStage(pq)];
    head.remove((m) => !head.allow!(m.spawn));
    for (const map of ppq.decks) {
      const deck = pq.field(map);
      for (let i = 0; i < 5; i++) for (const [id, x, y] of deckGuards) pq.place(deck, id, x, y);
    }
    const engine = pq.field(ppq.engine);
    engine.allow = (s) => !sealedNear(engine, s);
  },
  entered(pq, _p, map) {
    // Each stage restarts the clock the first time anyone reaches it.
    const stage = ppqStage(map);
    if (stage <= (pq.state.stage ?? 1) || stage > stageMinutes.length) return;
    pq.state.stage = stage;
    pq.setTime(stageMinutes[stage - 1]! * 60);
  },
  route(pq, p, portal) {
    const field = p.field;
    switch (portal.Script) {
      case 'davy_next0':
        return field.mobs.size ? notOpen(p) : pq.enter(p, ppq.head);
      case 'davy_next1':
        return pq.cleared.has(2) ? pq.enter(p, ppq.decks[0]!) : notOpen(p);
      case 'davy_next2':
        return field.mobs.size ? notOpen(p) : pq.enter(p, ppq.decks[1]!);
      case 'davy_next3':
        return field.mobs.size ? notOpen(p) : pq.enter(p, ppq.engine);
      case 'davy_next4':
        if (!pq.cleared.has(5)) return notOpen(p);
        callLord(pq);
        return pq.enter(p, ppq.captain);
      case 'davy2_hd1':
        return pq.enter(p, ppq.servants[0]!);
      case 'davy3_hd1':
        return pq.enter(p, ppq.servants[1]!);
    }
    return undefined;
  },
  kill(pq, p, mob) {
    const field = p.field;
    if (field.id === ppq.captain && ppqMobs.lords.includes(mob)) {
      pq.notice('As the Lord Pirate falls, Wu Yang is released!');
      const at = field.ground(lordAt);
      field.addNpc(2094001, at.x, at.y, true);
      pq.state.freed = 1;
      return;
    }
    if (field.mobs.size) return;
    const garden = ppq.gardens.indexOf(field.id);
    if (garden >= 0) {
      // The bellflowers are free: the Lord Pirate's chest shows itself.
      const chest = field.reactors.named(`treasure${garden + 1}`);
      if (chest && chest.state === 0) {
        field.reactors.force(chest, 1);
        pq.notice(
          "The Lord Pirate's chest has appeared! Drop a Lord Pirate's Key to Chest beside it to open it.",
        );
      }
      return;
    }
    if (field.id === ppq.way || ppq.decks.includes(field.id)) pq.clear(ppqStage(field.id), field);
    else if (field.id === ppq.engine && allSealed(field)) pq.clear(5, field);
  },
  reactor(pq, _p, field, r) {
    const name = r.spawn.name ?? '';
    if (/^treasure[12]$/.test(name)) {
      pq.state.chests = (pq.state.chests ?? 0) + 1;
      pq.notice(
        "The Lord Pirate's chest bursts open. Somewhere on the ship, the Lord Pirate grows angrier.",
      );
      return;
    }
    if (field.id !== ppq.engine || !doors.includes(name)) return;
    // A sealed door stops the pirates coming back around it.
    for (const s of [...field.waiting.keys()]) if (sealedNear(field, s)) field.waiting.delete(s);
    const count = doors.filter((d) => sealed(field, d)).length;
    if (count < doors.length)
      return pq.notice(`A door of the engine room is sealed: ${count} of ${doors.length}.`);
    field.respawn = false;
    field.waiting.clear();
    if (field.mobs.size) pq.notice('Every door is sealed! Defeat the pirates left in the engine room.');
    else pq.clear(5, field);
  },
  timeout(pq) {
    pq.end(pq.finished ? ppq.recruit : ppq.exit);
  },
};

/** Wu Yang is free and the leader asked him: the EXP for the rescue, then his thanks. */
export function rescue(pq: PartyQuest, award: (p: Player, exp: number) => void) {
  if (pq.finished) return;
  pq.clear(6, pq.field(ppq.captain));
  const exp = rescueExp[Math.min(2, pq.state.chests ?? 0)]!;
  for (const q of pq.players) award(q, Math.round(exp * pq.channel.world.ExperienceRate));
  pq.finish();
  pq.warpAll(ppq.thanks);
  pq.setTime(120);
}

export const isPirate = (p: Player) =>
  p.instance instanceof PartyQuest && p.instance.spec === pirate ? p.instance : undefined;
