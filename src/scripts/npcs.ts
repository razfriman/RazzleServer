import { heroQuest, promotions } from '../game/jobs.ts';
import { choose, confirm, say, type Script } from './dialogue.ts';

const travel: Script = function* (ctx) {
  const routes = [
    ['Maple Island', 0],
    ['Training grounds', 40000],
    ['Henesys', 100000000],
    ['Ellinia', 101000000],
    ['Perion', 102000000],
    ['Kerning City', 103000000],
    ['Lith Harbor', 104000000],
    ['Orbis', 200000000],
    ['El Nath', 211000000],
    ['Ludibrium', 220000000],
    ['Omega Sector', 221000000],
    ['Job instructors', -1],
  ] as const;
  const choice = yield choose(
    'Where would you like to go?',
    routes.map(([name]) => name),
  );
  let map: number = routes[choice]![1];
  if (map === -1) {
    const index = yield choose('Which instructor?', ['Warrior', 'Magician', 'Bowman', 'Thief']);
    map = [102000003, 101000003, 100000201, 103000003][index]!;
  }
  if (!ctx.warp(map)) yield say('That route is closed today.');
};

const guide: Script = function* (ctx) {
  if (!ctx.flag('starter')) {
    if (yield confirm('Welcome, ' + ctx.name + '! Would you like five Red Potions for the road?')) {
      if (!ctx.give(2000000, 5)) {
        yield say('Make room in your Use inventory first.');
        return;
      }
      ctx.setFlag('starter', 1);
    }
  }
  if (!ctx.flag('firstHunt') && ctx.kills >= 5) {
    if (ctx.gainMeso(300)) {
      ctx.setFlag('firstHunt', 1);
      yield say('Five monsters down! Here are 300 mesos for your supplies.', true);
    }
  }
  const option = yield choose('Ready for your next step?', ['Travel', 'How do I train?']);
  if (option === 0) yield* travel(ctx);
  else
    yield say(
      'Choose Training grounds, then attack the snails with Ctrl. Pick up drops with Z. Visit a guide after five kills for a reward. Type ' +
        ctx.prefix +
        'town to return to town.',
    );
};
function instructor(family: number): Script {
  return function* (ctx) {
    const jobs = promotions(ctx.job, family);
    if (!jobs.length) {
      yield say('Keep practicing your skills.');
      return;
    }
    const required = jobs[0]!.level;
    if (ctx.level < required) {
      yield say('Come back at level ' + required + ' for your next advancement.');
      return;
    }
    const choice =
      jobs.length === 1
        ? 0
        : yield choose(
            'Choose your path.',
            jobs.map((job) => job.name),
          );
    const job = jobs[choice]!;
    if (yield confirm('Become a ' + job.name + '? This decision is permanent.')) {
      if (ctx.advance(job.id))
        yield say('Your training begins now. Spend your skill points in the Skills window.');
      else yield say('Make room for your training equipment and try again.');
    }
  };
}
/**
 * Leafre's fourth-job instructors: once their trials end with "Hero's
 * Quality", a level 120 third-job adventurer of their family advances.
 */
function master(family: number): Script {
  return function* (ctx) {
    const [job] = promotions(ctx.job, family);
    if (Math.floor(ctx.job / 100) * 100 !== family || ctx.job % 10 === 2) {
      yield say(
        ctx.job % 10 === 2
          ? 'You carry the strength of a true hero now. Keep training.'
          : 'I teach only those of my own path.',
      );
      return;
    }
    if (!job || ctx.level < 120) {
      yield say('Come back when you are level 120 and have made your third job advancement.');
      return;
    }
    if (!ctx.done(heroQuest[family / 100]!)) {
      yield say(
        'You have not passed my trials yet. Bring a letter from your third job instructor, then prove your quality.',
      );
      return;
    }
    if (!(yield confirm(`You have shown a hero's quality. Will you become a ${job.name}?`))) return;
    if (ctx.advance(job.id))
      yield say(
        'Your fourth job begins. Some of its skills need skill books and mastery books before you can master them.',
      );
    else yield say('Make room in your inventory and try again.');
  };
}
export const scripts = new Map<string | number, Script>([
  ['levelUP', guide],
  [
    'levelUP2',
    function* () {
      yield say('Welcome to RazzleServer! Talk to the guide to travel.');
    },
  ],
  ['warrior4', master(100)],
  ['magician4', master(200)],
  ['archer4', master(300)],
  ['thief4', master(400)],
  ['fighter', instructor(100)],
  ['magician', instructor(200)],
  ['bowman', instructor(300)],
  ['rogue', instructor(400)],
  ['rithTeleport', travel],
  ['mTaxi', travel],
  ['bari', travel],
  ['bics', travel],
]);
for (const [i, key] of ['swordman', 'magician', 'archer', 'rogue'].entries()) {
  scripts.set('change_' + key, instructor(100 * (i + 1)));
}
for (const [i, key] of ['warrior3', 'wizard3', 'bowman3', 'thief3'].entries())
  scripts.set(key, instructor(100 * (i + 1)));
for (let i = 1; i <= 4; i++) scripts.set('taxi' + i, travel);
/** An NPC's own script, if it has one beyond the general greeting. */
export function ownScript(id: number, key: string): Script | undefined {
  return scripts.get(id) ?? scripts.get(key) ?? (key.startsWith('begin') ? guide : undefined);
}
export function resolveScript(id: number, key: string): Script {
  return (
    scripts.get(id) ??
    scripts.get(key) ??
    (key.startsWith('begin')
      ? guide
      : function* (ctx) {
          yield say('Safe travels! Type ' + ctx.prefix + 'help to see available commands.');
        })
  );
}
