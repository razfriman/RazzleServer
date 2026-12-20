// The Cave of Life's trial grounds: the party quest that tests a team before
// Horntail, and where the Marks of the Squad drop for Moira's squad quest.
//
// The Room of Maze's Cornians carry the 1st Room's Crystal Key, and the rest of
// the team goes on through four sealed rooms. Each room's monsters carry the
// next room's key; dropped in that room's root hole, it breaks the seal and
// reappears back in the Room of Maze, where someone must stay to gather them.
// The fifth room's Skelegon carries the Red Key, which lets the leader back to
// the Room of Maze. With all five Crystal Keys, Horntail's Schedule sends the
// team to the Cave of Choice: the lamp there, struck once, lights the way to the
// Cave of Light, and struck three times darkens it to the Cave of Darkness.
// There, six Blue Keys (from the T-Skelegons in the light, from the boxes in
// the dark) and the Red Key open the way to the Entrance to Horntail's Cave.
// Rules follow the game of the v55 client's day; the code and wording are our own.
import { choose, say, type Script } from '../scripts/dialogue.ts';
import { exchange, held } from '../scripts/exchange.ts';
import { PartyQuest, type QuestSpec } from './partyquest.ts';
import { CaveOfLife } from './bosses.ts';
import type { Player } from './player.ts';

export const Trials = {
  /** Cave of Life - Cave Entrance, where Horntail's Schedule takes teams. */
  recruit: CaveOfLife.entrance,
  /** The Room of Maze, where the keys gather. */
  maze: 240050100,
  /** The 1st to 5th Rooms of Maze follow it. */
  firstRoom: 240050101,
  fifthRoom: 240050105,
  choice: 240050200,
  light: 240050300,
  dark: 240050310,
  /** The 1st Room's key, then one key for each room after it. */
  crystalKeys: [4001087, 4001088, 4001089, 4001090, 4001091],
  redKey: 4001092,
  blueKey: 4001093,
  schedule: 2083001,
} as const;

const rooms = [240050101, 240050102, 240050103, 240050104, 240050105];

export const trialGrounds: QuestSpec = {
  key: 'horntailTrials',
  title: "the Cave of Life's trial grounds",
  recruit: Trials.recruit,
  levels: [120, 200],
  size: [6, 6],
  maps: [Trials.maze, ...rooms, Trials.choice, Trials.light, Trials.dark],
  entry: () => Trials.maze,
  exit: Trials.recruit,
  minutes: 25,
  exclusive: [...Trials.crystalKeys, Trials.redKey, Trials.blueKey],
  prizes: [],
  entered(pq, p, map) {
    const room = rooms.indexOf(map) + 1;
    const hint =
      map === Trials.maze
        ? "Defeat the Cornians for the 1st Room's Crystal Key. Someone must stay here to gather the keys the other rooms send back."
        : room >= 1 && room <= 4
          ? "Drop the Crystal Key this room's monsters carry into the root hole to break the seal."
          : room === 5
            ? 'The Skelegons here carry the Red Key. Only the leader holding it can lift the last seal.'
            : map === Trials.choice
              ? 'Strike the lamp once to light the way, or three times to darken it. Then the leader takes the path.'
              : map === Trials.light
                ? 'Gather six Blue Keys from the T-Skelegons, then the leader brings them and the Red Key to the Schedule.'
                : 'Break the boxes for six Blue Keys, then the leader brings them and the Red Key to the Schedule.';
    if (pq.state['hint' + map]) return;
    pq.state['hint' + map] = 1;
    p.notice(hint);
  },
  route(pq, p, portal) {
    const field = p.field;
    switch (portal.Script) {
      case 'hontale_BtoB1':
        if (!p.admin && field.players.size <= 1)
          return refuse(
            p,
            "You're the last one in the Room of Maze: stay and gather the keys the others send back.",
          );
        if (held(p, Trials.crystalKeys[0]))
          return refuse(p, "The 1st Room's Crystal Key can't leave the Room of Maze.");
        return pq.enter(p, Trials.firstRoom);
      case 'hontale_Bopen': {
        const room = rooms.indexOf(field.id) + 1;
        if (room < 1) return false;
        if (room < 5) {
          if (!pq.cleared.has(room)) return refuse(p, "Horntail's seal is blocking this door.");
          return pq.enter(p, rooms[room]!);
        }
        if (!pq.cleared.has(5)) {
          if (p !== pq.leader || !held(p, Trials.redKey))
            return refuse(
              p,
              "Horntail's seal is blocking this door. Only the leader holding the Red Key can lift it.",
            );
          pq.clear(5, field);
          p.notice('The Red Key lifts the seal for a moment.');
        }
        return pq.enter(p, Trials.maze, 'st00');
      }
      case 'hontale_C': {
        if (p !== pq.leader) return refuse(p, "Only your party's leader can choose the way on.");
        const lamp = field.reactors.named('light')?.state;
        if (lamp !== 1 && lamp !== 3)
          return refuse(p, 'Strike the lamp first: once for the light, three times for the dark.');
        pq.warpAll(lamp === 1 ? Trials.light : Trials.dark);
        return true;
      }
    }
    return undefined;
  },
  dropped(pq, _p, field, item, at) {
    const room = rooms.indexOf(field.id) + 1;
    if (room < 1 || room > 4 || item !== Trials.crystalKeys[room]) return false;
    const hole = field.reactors.named('passKey' + room);
    if (!hole || Math.abs(at.x - hole.spawn.x) > 100 || Math.abs(at.y - hole.spawn.y) > 120)
      return false;
    if (pq.cleared.has(room)) return false;
    field.reactors.force(hole, hole.spawn.kind.states.length - 1);
    pq.clear(room, field);
    for (const q of field.players.values())
      q.notice('The key sinks into the roots and vanishes in a flash. The seal is broken.');
    const maze = pq.field(Trials.maze);
    const spot = maze.reactors.named('keyDrop1')?.spawn ?? { x: 874, y: -55 };
    maze.drop(0, 0, maze.ground({ x: spot.x, y: spot.y - 20 }), item, 1);
    for (const q of maze.players.values())
      q.notice('A flash of light, and a Crystal Key appears in the Room of Maze.');
    return true;
  },
  reactor(_pq, _p, field, r) {
    // The Cave of Darkness's boxes each hold a Blue Key.
    if (field.id === Trials.dark && /2002002\.img$/.test(r.spawn.kind.path))
      field.drop(0, 0, { x: r.spawn.x, y: r.spawn.y - 20 }, Trials.blueKey, 1);
  },
  hit(_pq, _p, field, r) {
    if (field.id !== Trials.choice || r.spawn.name !== 'light') return;
    const say =
      r.state === 1
        ? 'The lamp burns bright: the way leads into the light.'
        : r.state === 3
          ? 'The lamp goes dark: the way leads into the darkness.'
          : undefined;
    if (say) for (const q of field.players.values()) q.notice(say);
  },
};

function refuse(p: Player, why: string) {
  p.notice(why);
  return false;
}

/** Horntail's Schedule: starts the trials outside, and moves the team on inside. */
export function schedule(p: Player): Script {
  return function* () {
    const pq =
      p.instance instanceof PartyQuest && p.instance.spec === trialGrounds ? p.instance : undefined;
    if (!pq) {
      const pick: number = yield choose(
        "This is the way to Horntail's lair. Only a team that passes the trial grounds may face him.",
        ['Lead my party into the trial grounds.', 'Tell me about the trials.'],
      );
      if (pick === 1)
        return void (yield say(
          'Bring a party of six, all level 120 or more, and the party leader may lead you in. In the Room of Maze, gather five Crystal Keys: one from the Cornians there, and one from each of the rooms beyond, sent back when its seal breaks. Then choose light or darkness, and bring six Blue Keys and the Red Key back to me. You have 25 minutes.',
        ));
      const why = PartyQuest.start(p, trialGrounds);
      if (why) yield say(why);
      return;
    }
    if (p !== pq.leader) return void (yield say("Only your party's leader may use the Schedule."));
    if (p.c.map === Trials.maze) {
      if (
        !exchange(
          p,
          Trials.crystalKeys.map((id) => [id, 1] as [number, number]),
        )
      )
        return void (yield say('Bring me all five Crystal Keys first.'));
      pq.notice('The Schedule opens the way to the Cave of Choice.');
      pq.warpAll(Trials.choice);
      return;
    }
    if (p.c.map === Trials.light || p.c.map === Trials.dark) {
      if (
        !exchange(p, [
          [Trials.redKey, 1],
          [Trials.blueKey, 6],
        ])
      )
        return void (yield say('Bring me the Red Key and six Blue Keys.'));
      pq.finish();
      pq.notice("You passed the trials. The way to Horntail's cave is open.");
      pq.end(CaveOfLife.squad);
    }
  };
}
