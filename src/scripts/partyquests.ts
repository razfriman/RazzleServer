// The NPCs who run the party quests: they start a run, check each stage and
// hand out the prizes. Rules follow the game of the v55 client's day; the
// wording is our own.
import { choose, confirm, say, type Script } from './dialogue.ts';
import { exchange, held } from './exchange.ts';
import {
  PartyQuest,
  henesys,
  ludibrium,
  lpqPasses,
  lpqStage,
  maze,
  type QuestSpec,
} from '../game/partyquest.ts';
import { award } from '../game/combat.ts';
import type { Player } from '../game/player.ts';

const run = (p: Player, spec: QuestSpec) =>
  p.instance instanceof PartyQuest && p.instance.spec === spec ? p.instance : undefined;
const leader = (p: Player, pq: PartyQuest) => pq.leader === p;

/** The recruiter: explain the quest and let the leader start it. */
function recruiter(spec: QuestSpec, intro: string): (p: Player) => Script {
  return (p) =>
    function* () {
      const [low, high] = spec.levels,
        [min, max] = spec.size;
      const pick = yield choose(intro, ['Enter the party quest', 'What is this place?']);
      if (pick === 1) {
        yield say(
          `Bring a party of ${min} to ${max}, every member level ${low}${high < 200 ? ` to ${high}` : ' or above'}. ` +
            `You will have ${spec.minutes} minutes. The party leader must speak with me to begin.`,
        );
        return;
      }
      const why = PartyQuest.start(p, spec);
      if (why) yield say(why);
    };
}

/** Take the leader's items for a stage and clear it. */
function* turnIn(p: Player, pq: PartyQuest, stage: number, id: number, count: number) {
  if (pq.cleared.has(stage)) {
    yield say('This stage is clear. Hurry on to the next one!');
    return false;
  }
  if (!leader(p, pq)) {
    yield say('Please have your party leader speak with me.');
    return false;
  }
  const name = p.data.names.Items[id] ?? 'item';
  if (held(p, id) < count) {
    yield say(`Bring me ${count} × ${name}. You have ${held(p, id)}.`);
    return false;
  }
  exchange(p, [[id, count]]);
  pq.clear(stage, p.field);
  yield say('Well done! The way ahead is open.');
  return true;
}

// ---- Henesys: Primrose Hill ----
const riceCakes = 4001101;
function growlie(p: Player): Script {
  return function* () {
    const pq = run(p, henesys);
    if (!pq) return void (yield say('Growl! Only those who brave the full moon may pass.'));
    const pick = yield choose('Growl! I am Growlie. What brings you here?', [
      'What is this place?',
      'I brought the rice cakes',
      'I want to leave',
    ]);
    if (pick === 0) {
      yield say(
        'Collect primrose seeds from the leaves below and plant each on its footing up the hill. ' +
          'When all six bloom, the full moon rises and the Moon Bunny pounds rice cakes. ' +
          'Protect it from the monsters and bring me 10 rice cakes. Growl!',
      );
    } else if (pick === 1) {
      if (!leader(p, pq)) return void (yield say('Your party leader should hand them to me.'));
      if (held(p, riceCakes) < 10)
        return void (yield say(`Ten rice cakes, no fewer! You have ${held(p, riceCakes)}. Growl!`));
      exchange(p, [[riceCakes, 10]]);
      const field = p.field;
      for (const m of [...field.mobs.values()]) if (!m.friendly) field.kill(m);
      pq.clear(1, field);
      pq.finish();
      pq.notice('Growlie: Mmm, delicious! Thank you. Down the hill you go.');
      pq.warpAll(910010100);
    } else if (yield confirm('Leave now? You will lose your progress.')) pq.quit(p);
  };
}
function tory(p: Player): Script {
  if (p.c.map === henesys.recruit)
    return recruiter(
      henesys,
      "Hi, I'm Tory. The full moon's aura covers Primrose Hill, and no one may enter alone. Will your party help the Moon Bunny?",
    )(p);
  return function* () {
    const pq = run(p, henesys);
    if (p.c.map === 910010100 && pq) {
      if (
        !(yield confirm(
          'Thank you for feeding Growlie! Shall I give you your reward and send you to Henesys?',
        ))
      )
        return;
      if (!pq.prize(p)) return void (yield say('Make some room in your inventory first.'));
      pq.quit(p, 100000200);
      return;
    }
    if (yield confirm('Head back to Henesys now?')) {
      if (pq) pq.quit(p, 100000200);
      else p.warp(100000200);
    }
  };
}
function tommy(p: Player): Script {
  return function* () {
    const pq = run(p, henesys);
    if (p.c.map === 910010100 && pq) {
      const ask =
        "I'm Tommy. The pigs of Pig Town nearby have stolen piles of loot. " +
        'Will your party go teach them a lesson? You will have 5 minutes.';
      if (!(yield confirm(ask))) return;
      if (!leader(p, pq)) return void (yield say('Ask your party leader to talk to me.'));
      if (!pq.together(910010100)) return void (yield say('Wait until your whole party is here.'));
      pq.warpAll(910010200);
      pq.setTime(300);
      return;
    }
    if (!(yield confirm('Leave now? I will take you out.'))) return;
    if (pq) pq.quit(p, p.c.map === 910010200 ? 910010400 : 100000200);
    else p.warp(100000200);
  };
}

// ---- Ludibrium: the Ludibrium Maze ----
const coupons = 4001106;
function pietri(p: Player): Script {
  return function* () {
    const pq = run(p, maze);
    if (!pq) return;
    if (!leader(p, pq)) return void (yield say('Let your party leader talk to me to end the maze.'));
    if (!pq.together(p.c.map))
      return void (yield say('Wait for every member of your party to get here.'));
    const n = held(p, coupons);
    if (n < 30)
      return void (yield say(`Bring at least 30 coupons from the maze's monsters. You have ${n}.`));
    if (
      !(yield confirm(
        `You found ${n} coupons! Your party shares EXP for them. Ready to leave the maze?`,
      ))
    )
      return;
    exchange(p, [[coupons, n]]);
    for (const q of pq.players) {
      award(q, Math.round(50 * n * pq.channel.world.ExperienceRate));
      if (q !== p) q.flush();
    }
    pq.finish();
    pq.warpAll(809050016);
  };
}
function mazePrize(p: Player): Script {
  return function* () {
    const pq = run(p, maze);
    if (!pq) return void (yield say('Come this way to return to Ludibrium.'));
    if (!(yield confirm('Your party escaped the maze! Would you like your present now?'))) return;
    if (!pq.prize(p)) return void (yield say('Make room in your Equip, Use or Etc inventory first.'));
    pq.quit(p, 809050017);
  };
}
function mazeExit(p: Player): Script {
  return function* () {
    if (yield confirm('Return to Ludibrium?')) p.warp(220000000);
  };
}

// ---- Ludibrium: Dimensional Schism ----
const key = 4001023;
/** Stage 8: five members stand on the right five of nine boxes. */
function* boxes(p: Player, pq: PartyQuest) {
  if (pq.cleared.has(8)) return void (yield say('This stage is clear. Hurry to the next one!'));
  if (!leader(p, pq)) return void (yield say('Please have your party leader speak with me.'));
  const areas = p.field.info.Areas ?? [];
  if (pq.state.combo === undefined) {
    const free = areas.map((_, i) => i);
    let combo = 0;
    for (let n = 0; n < 5 && free.length; n++)
      combo |= 1 << free.splice(Math.floor(pq.channel.random() * free.length), 1)[0]!;
    pq.state.combo = combo;
  }
  let standing = 0,
    count = 0;
  for (const q of pq.players) {
    if (q.field !== p.field) continue;
    const at = q.body.position;
    const box = areas.findIndex(
      (a) => at.x >= a.X1 && at.x <= a.X2 && at.y >= a.Y1 - 10 && at.y <= a.Y2 + 10,
    );
    if (box >= 0 && !(standing & (1 << box))) ((standing |= 1 << box), count++);
  }
  if (count !== 5) {
    yield say(
      'Five of you must stand on five different boxes, one each. The right five open the way. ' +
        `Right now ${count} ${count === 1 ? 'box is' : 'boxes are'} taken.`,
    );
    return;
  }
  if (standing === pq.state.combo) {
    pq.clear(8, p.field);
    yield say('That is the right combination! The way is open.');
    return;
  }
  pq.wrong(p.field);
  yield say(`Not quite. ${countBits(standing & pq.state.combo)} of your boxes are right. Try again.`);
}
const countBits = (n: number) => n.toString(2).replace(/0/g, '').length;
function balloon(p: Player): Script {
  return function* () {
    const pq = run(p, ludibrium);
    if (!pq) return;
    const stage = lpqStage(p.c.map);
    if (stage === 6) {
      yield say(
        'Each row of numbered platforms hides one portal that carries you up; the others send you back down. ' +
          'Find the right number on every row and reach the top!',
      );
      return;
    }
    if (stage === 8) return yield* boxes(p, pq);
    if (stage === 9) {
      if (pq.cleared.has(9)) return void (yield say('Alishar is beaten. Well done!'));
      if (!leader(p, pq)) return void (yield say('Please have your party leader speak with me.'));
      if (!held(p, key)) {
        yield say(
          'Drop a Pass of Dimension on the stone to call Alishar. Defeat it and bring me the Key of Dimension.',
        );
        return;
      }
      exchange(p, [[key, 1]]);
      pq.clear(9, p.field);
      pq.finish();
      pq.notice('You have closed the Dimensional Schism! Enjoy a minute in the bonus room.');
      pq.warpAll(922011000);
      pq.setTime(60);
      return;
    }
    const need = lpqPasses[stage - 1] ?? 0;
    if (need > 0) yield* turnIn(p, pq, stage, 4001022, need);
  };
}
function arturo(p: Player): Script {
  return function* () {
    const pq = run(p, ludibrium);
    if (
      !(yield confirm('You saved Ludibrium! Here is your reward. Shall I send you back to the tower?'))
    )
      return;
    if (pq && !pq.prize(p)) return void (yield say('Make some room in your inventory first.'));
    if (pq) pq.quit(p, 221024500);
    else p.warp(221024500);
  };
}
function bonusExit(p: Player): Script {
  return function* () {
    const pq = run(p, ludibrium);
    if (!(yield confirm('Leave the bonus room and collect your reward?'))) return;
    if (pq) pq.enter(p, 922011100);
  };
}
function anderson(p: Player): Script {
  return function* () {
    const pq = run(p, ludibrium);
    if (
      !(yield confirm(pq ? 'Leave the party quest? You cannot come back in.' : 'Return to Ludibrium?'))
    )
      return;
    if (pq) pq.quit(p, 221024500);
    else p.warp(221024500);
  };
}

const npcs = new Map<number, (p: Player) => Script>([
  [1012112, tory],
  [1012113, tommy],
  [1012114, growlie],
  [
    9103001,
    recruiter(
      maze,
      "I'm Rolly. Ludibrium's maze has swallowed many adventurers. A party may brave it together and gather coupons on the way out.",
    ),
  ],
  [9103000, pietri],
  [9103002, mazePrize],
  [9103003, mazeExit],
  [
    2040034,
    recruiter(
      ludibrium,
      'A crack in dimensions has opened in the tower. Monsters pour out of it. Will your party close the Dimensional Schism?',
    ),
  ],
  ...[2040036, 2040037, 2040038, 2040039, 2040040, 2040041, 2040042, 2040043, 2040044].map(
    (id) => [id, balloon] as [number, (p: Player) => Script],
  ),
  [2040035, arturo],
  [2040045, bonusExit],
  [2040047, anderson],
]);

export function partyNpc(p: Player, id: number): Script | undefined {
  return npcs.get(id)?.(p);
}
