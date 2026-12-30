// Spiegelmann and his assistants, who run the Monster Carnival: into the
// office from town, a room for a party, the lobby while it waits, grades and
// EXP after a match, and Maple Coins traded for prizes. Rules follow the game
// of the v55 client's day; the wording is our own.
import { choose, confirm, say, type Script } from './dialogue.ts';
import { exchange, held } from './exchange.ts';
import { award } from '../game/combat.ts';
import {
  Carnival,
  answerChallenge,
  carnivalExit,
  carnivalLevels,
  enterRoom,
  leaveLobby,
  lobbyMap,
  mapleCoin,
  office,
  room,
  roomMaximum,
  roomMinimum,
  rooms,
} from '../game/carnival.ts';
import type { Player } from '../game/player.ts';

/** Where a player came from, to go back after the Carnival. */
const home = (p: Player) => p.c.flags.mcFrom || 103000000;

/** Spiegelmann in town: into the office, how it works, and the coin trade. */
function spiegelmannInTown(p: Player): Script {
  return function* () {
    const pick = yield choose("Hello there! I'm Spiegelmann. Fancy a round of the Monster Carnival?", [
      'Go to the Monster Carnival',
      'What is the Monster Carnival?',
      `Trade Maple Coins (you have ${held(p, mapleCoin)})`,
    ]);
    if (pick === 1) return yield* explain();
    if (pick === 2) return yield* trade(p);
    const [low, high] = carnivalLevels;
    if (!p.admin && (p.c.level < low || p.c.level > high)) {
      yield say(`The Carnival is for adventurers of level ${low} to ${high}. Come back then!`);
      return;
    }
    p.c.flags.mcFrom = p.c.map;
    p.dirty = true;
    p.warp(office);
  };
}
function* explain() {
  yield say(
    'In the Monster Carnival two parties face each other on one battle field for ten minutes. Defeat monsters to earn CP, the Carnival Points, and pick up the points items they drop.',
    true,
  );
  yield say(
    'Spend CP in the Carnival window: send monsters to swarm the other party, curse them, or place guardians that make your own monsters stronger until someone breaks them. Falling costs you CP.',
    true,
  );
  yield say(
    'When time runs out, the party that earned more CP wins. Speak with me afterwards for your grade and your EXP, and keep any Maple Coins the monsters drop: I trade them for prizes.',
  );
}

/** The prizes for Maple Coins: [item, coins]. */
const prizes: Record<string, [number, number][]> = {
  Accessories: [
    [1122007, 50],
    [2041211, 40],
  ],
  'Warrior weapons': [
    [1302004, 7],
    [1402006, 7],
    [1302009, 10],
    [1402007, 10],
    [1302010, 20],
    [1402003, 20],
    [1312006, 7],
    [1412004, 7],
    [1312007, 10],
    [1412005, 10],
    [1312008, 20],
    [1412003, 20],
    [1322015, 7],
    [1422008, 7],
    [1322016, 10],
    [1422007, 10],
    [1322017, 20],
    [1422005, 20],
    [1432003, 7],
    [1442003, 7],
    [1432005, 10],
    [1442009, 10],
    [1442005, 20],
    [1432004, 20],
  ],
  'Magician weapons': [
    [1372001, 7],
    [1382018, 7],
    [1372012, 10],
    [1382019, 10],
    [1382001, 20],
    [1372007, 20],
  ],
  'Bowman weapons': [
    [1452006, 7],
    [1452007, 10],
    [1452008, 20],
    [1462005, 7],
    [1462006, 10],
    [1462007, 20],
  ],
  'Thief weapons': [
    [1472013, 7],
    [1472017, 10],
    [1472021, 20],
    [1332014, 7],
    [1332031, 10],
    [1332011, 10],
    [1332016, 20],
    [1332003, 20],
  ],
};
function* trade(p: Player): Generator<ReturnType<typeof say>, void, number> {
  const groups = Object.keys(prizes);
  const g = yield choose(`You have ${held(p, mapleCoin)} Maple Coins. What would you like?`, groups);
  const list = prizes[groups[g]!]!.filter(([id]) => p.data.items.has(id));
  const names = list.map(([id, coins]) => `${p.data.names.Items[id] ?? id} (${coins} coins)`);
  const i = yield choose('Which one?', names);
  const [id, coins] = list[i]!;
  if (!(yield confirm(`Trade ${coins} Maple Coins for ${p.data.names.Items[id] ?? id}?`))) return;
  if (held(p, mapleCoin) < coins) return void (yield say("You don't have enough Maple Coins."));
  if (!exchange(p, [[mapleCoin, coins]], [[id, 1]]))
    return void (yield say('Make some room in your inventory first.'));
  yield say('Here you are. Use it well!');
}

/** Spiegelmann in his office: choose a room. */
function spiegelmannInOffice(p: Player): Script {
  return function* () {
    const names = [1, 2, 3, 4, 5, 6].map((n) => {
      const at = room(p, n);
      const size = `${roomMinimum[n - 1]} to ${roomMaximum} players`;
      if (at instanceof Carnival) return `Room ${n} (${size}): match on`;
      if (at) return `Room ${n} (${size}): a party of ${at.players.length} is waiting. Challenge it`;
      return `Room ${n} (${size}): free`;
    });
    const n =
      (yield choose(
        "Choose a room for your party. In a free room you'll wait for challengers; challenge a waiting party and stay here for their answer.",
        [...names, 'Back to town'],
      )) + 1;
    if (n === 7) {
      p.warp(home(p));
      return;
    }
    const why = enterRoom(p, n);
    if (why) yield say(why);
  };
}

/** In a lobby: wait, or give up the room. Administrators may start alone. */
function lobby(p: Player): Script {
  return function* () {
    const n = Math.floor((p.c.map - office) / 100);
    const pending = room(p, n);
    if (pending && !(pending instanceof Carnival) && pending.leader === p && pending.challenge) {
      const request = pending.challenge;
      const yes = yield confirm(`Accept ${request.leader.c.name}'s challenge and start the match now?`);
      const why = answerChallenge(p, n, request, !!yes);
      if (why) yield say(why);
      return;
    }
    const options = ['Keep waiting', 'Leave the room'];
    if (p.admin) options.push('Start the match alone (administrator)');
    const pick = yield choose(
      'Your party is waiting for challengers. When challenged, your party leader has one minute to speak to me and accept.',
      options,
    );
    if (pick === 1) leaveLobby(p);
    else if (pick === 2) {
      const at = room(p, n);
      if (at instanceof Carnival) return void (yield say('A match is already on.'));
      const waiting = at?.players ?? [p];
      new Carnival(
        p,
        n,
        waiting.filter((q) => q.c.map === lobbyMap(n)),
        [],
      ).start();
    }
  };
}

/** Grade by points earned in the match. */
export function grade(points: number) {
  return points >= 300 ? 0 : points >= 100 ? 1 : points >= 50 ? 2 : 3;
}
/** EXP for each grade, A to D, for the winners and for the losers. */
export const carnivalExp = {
  win: [50000, 25500, 21000, 19505],
  // Our reading: a published table has 1,200 for a losing B, below a C; we take it as 12,000.
  lose: [17500, 12000, 5000, 2500],
};
/** Spiegelmann after a match: grade and EXP, then out. */
function results(p: Player): Script {
  return function* () {
    const result = p.c.flags.mcResult;
    if (!result) {
      if (yield confirm('Shall I take you out?')) p.warp(carnivalExit);
      return;
    }
    const won = result === 2;
    const g = grade(p.c.flags.mcPoints ?? 0);
    const exp = (won ? carnivalExp.win : carnivalExp.lose)[g]!;
    yield say(
      `${won ? 'Congratulations on your victory!' : 'Better luck next time!'} You earned ${p.c.flags.mcPoints ?? 0} CP, for a grade of ${'ABCD'[g]}.`,
      true,
    );
    delete p.c.flags.mcResult;
    delete p.c.flags.mcPoints;
    p.dirty = true;
    award(p, Math.round(exp * p.channel.world.ExperienceRate));
    p.warp(carnivalExit);
  };
}
/** Spiegelmann at the exit: back to where the player came from. */
function exitHall(p: Player): Script {
  return function* () {
    if (yield confirm('Thanks for playing! Shall I send you back?')) p.warp(home(p));
  };
}

export function carnivalNpc(p: Player, npc: number): Script | undefined {
  const map = p.c.map;
  const inCarnival = map >= office && map < office + 1000;
  switch (npc) {
    case 2042000:
      return spiegelmannInOffice(p);
    case 2042001:
    case 2042003:
    case 2042004:
      return map % 100 === 0 && map !== office ? lobby(p) : undefined;
    case 2042002:
      if (map === carnivalExit) return exitHall(p);
      if (inCarnival && (map % 100 === 3 || map % 100 === 4)) return results(p);
      return spiegelmannInTown(p);
  }
  return undefined;
}
/** The office's way out. */
export function leaveOffice(p: Player) {
  return p.warp(home(p));
}
export { rooms };
