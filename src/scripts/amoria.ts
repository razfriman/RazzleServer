// The NPCs of the Amorian Challenge: Amos the Strong runs each trial and the
// Glimmer Man guards the Magik Mirror. Rules follow the game of the v55
// client's day; the wording is our own.
import { choose, confirm, say, type Script } from './dialogue.ts';
import { exchange, held } from './exchange.ts';
import { PartyQuest } from '../game/partyquest.ts';
import {
  CODE_PIECES,
  ROPE_TRIES,
  STANDERS,
  amoria,
  apq,
  apqItems,
  apqMobs,
  apqStage,
  endGateRun,
  gateOpen,
  gates,
  inArea,
  isAmoria,
  onAreas,
  openMirrorGate,
  ropeAnswer,
  ropeMonsters,
  slimes,
  startGateRun,
  switchAnswer,
} from '../game/amoria.ts';
import type { Player } from '../game/player.ts';

const ASK_LEADER = 'Please have your party leader speak with me.';
const OPEN = 'The way on is open. Hurry to the next trial!';

/** Amos at his training ground: tickets in, keys traded for tickets. */
function trainingAmos(p: Player): Script {
  return function* () {
    const pick = yield choose(
      "I'm Amos the Strong. Couples and friends alike come to prove themselves in my Amorian Challenge.",
      ['Go to the entrance of the Amorian Challenge', 'Trade 10 Lip Lock Keys for an Entrance Ticket'],
    );
    if (pick === 0) {
      if (!held(p, apqItems.ticket))
        return void (yield say(
          'You need an Entrance Ticket to go in. Lip Lock Keys from the monsters of the challenge buy one.',
        ));
      if (!(yield confirm('Use your Entrance Ticket and go to the entrance?'))) return;
      exchange(p, [[apqItems.ticket, 1]]);
      p.warp(apq.entrance);
      return;
    }
    if (held(p, apqItems.ticket)) return void (yield say('You already have an Entrance Ticket.'));
    if (held(p, apqItems.lipKey) < 10) return void (yield say('Bring me 10 Lip Lock Keys first.'));
    if (!exchange(p, [[apqItems.lipKey, 10]], [[apqItems.ticket, 1]]))
      return void (yield say('Make some room in your Etc inventory first.'));
    yield say('Here is your Entrance Ticket. Good luck in there!');
  };
}

/** Amos at the entrance: the leader starts the run. */
function entranceAmos(p: Player): Script {
  return function* () {
    const [low] = amoria.levels;
    const pick = yield choose(
      'Welcome to the Amorian Challenge! Six of you will face my trials together. Brains and teamwork matter more than strength here.',
      ['Start the Amorian Challenge', 'What are the rules?', 'Leave'],
    );
    if (pick === 1) {
      yield say(
        `Bring a party of exactly ${amoria.size[0]}, every member level ${low} or above, with at least one lady and one gentleman. ` +
          `You have ${amoria.minutes} minutes for six trials. Beat them all and my vault is yours for a minute. The party leader must speak with me to begin.`,
      );
      return;
    }
    if (pick === 2) {
      p.warp(apq.training, 'st00');
      return;
    }
    const why = PartyQuest.start(p, amoria);
    if (why) yield say(why);
  };
}

/** The Glimmer Man: the mirror stage's guide, and the way out at the exit. */
function glimmerMan(p: Player): Script {
  return function* () {
    const pq = isAmoria(p);
    if (!pq || p.c.map !== apq.mirror) {
      if (!(yield confirm('Are you leaving? I can take you back to the training ground.'))) return;
      if (pq) pq.quit(p, apq.training);
      else p.warp(apq.training, 'st00');
      return;
    }
    if (pq.cleared.has(1) || pq.state.mirror)
      return void (yield say('You have the shard. Report to Amos at the top!'));
    const explain =
      'A shard of the Magik Mirror is what Amos wants. Only the Wing Hammer breaks the mirror, and the Magik Fierry carries it. ' +
      'It comes out once every other monster here is gone. Ladies, take the portal on the left; gentlemen, the one on the right.';
    if (!pq.leader || pq.leader !== p)
      return void (yield say(`${explain} Your leader must bring me the shard.`));
    if (held(p, apqItems.shard)) {
      exchange(p, [[apqItems.shard, 1]]);
      pq.state.mirror = 1;
      yield say('The Magik Mirror Shard! Splendid. Tell Amos at the top you have done it.');
      return;
    }
    if (!pq.state.fierry && !p.field.mobs.size) {
      pq.state.fierry = 1;
      // The stage's loot comes back for the Fierry, which carries the Wing Hammer.
      p.field.loot = true;
      pq.place(p.field, apqMobs.fierry, -245, 810);
      pq.notice('The Magik Fierry has appeared! Defeat it for the Wing Hammer.');
      yield say(
        'The Magik Fierry is here! Take its Wing Hammer and drop it on the mirror to break off a shard.',
      );
      return;
    }
    yield say(
      pq.state.fierry ? 'Drop the Wing Hammer on the mirror, then bring me the shard.' : explain,
    );
  };
}

/** Amos in the first three trials. */
function trialAmos(p: Player): Script {
  return function* () {
    const pq = isAmoria(p);
    if (!pq) return;
    const stage = apqStage(p.c.map);
    if (pq.cleared.has(stage)) return void (yield say(OPEN));
    if (stage === 1) {
      if (pq.leader !== p)
        return void (yield say(
          'Talk to the Glimmer Man below. He will tell you about this trial. ' + ASK_LEADER,
        ));
      if (!pq.state.mirror)
        return void (yield say(
          'Talk to the Glimmer Man below. Come back once he has the mirror shard.',
        ));
      openMirrorGate(pq, p.field);
      yield say('Well done! One of the three gates up here is now open. Find it and go on.');
      return;
    }
    if (pq.leader !== p) return void (yield say(ASK_LEADER));
    if (p.field.mobs.size) return void (yield say('Defeat every monster here before you try again.'));
    if (stage === 2) return yield* ropes(p, pq);
    if (stage === 3) return yield* switches(p, pq);
  };
}

/** The second trial: five members hang on three ropes in the right numbers. */
function* ropes(p: Player, pq: PartyQuest) {
  const counts = onAreas(pq, p.field);
  if (counts.reduce((a, b) => a + b, 0) !== STANDERS) {
    yield say(
      `Exactly ${STANDERS} of you must hang on the three ropes above. Each rope wants a certain number of you. ` +
        `Talk to me when you are in place. After ${ROPE_TRIES} wrong tries, monsters come and the answer changes.`,
    );
    return;
  }
  if (!pq.state.ropeSet) {
    ropeAnswer(() => pq.channel.random()).forEach((n, i) => (pq.state[`rope${i}`] = n));
    pq.state.ropeSet = 1;
  }
  const right = counts.filter((n, i) => n === pq.state[`rope${i}`]).length;
  if (right === 3) {
    pq.clear(2, p.field);
    yield say('The ropes hold! The portal on the right is open.');
    return;
  }
  pq.wrong(p.field);
  pq.state.ropeTries = (pq.state.ropeTries ?? 0) + 1;
  if (pq.state.ropeTries >= ROPE_TRIES) {
    pq.state.ropeTries = 0;
    pq.state.ropeSet = 0;
    ropeMonsters(pq, p.field);
    pq.notice(
      'Amos: Too many wrong tries! Defeat the monsters, then start over: the answer has changed.',
    );
    yield say('That was your last try. Monsters are coming, and the answer has changed. Start over!');
    return;
  }
  const hint = right
    ? `${right === 1 ? 'One rope has' : 'Two ropes have'} the right weight.`
    : 'No rope has the right weight.';
  pq.notice(`Amos: ${hint}`);
  yield say(`${hint} ${ROPE_TRIES - pq.state.ropeTries} tries left.`);
}

/** The third trial: five members on five of the nine switches. */
function* switches(p: Player, pq: PartyQuest) {
  const counts = onAreas(pq, p.field);
  if (counts.reduce((a, b) => a + b, 0) !== STANDERS || counts.some((n) => n > 1)) {
    yield say(
      `${STANDERS} of you must each stand on a different switch. Talk to me when you are in place. ` +
        'If you are wrong, count the slimes that appear: one for each member on a right switch.',
    );
    return;
  }
  if (!pq.state.switchSet) {
    switchAnswer(() => pq.channel.random()).forEach((n, i) => (pq.state[`switch${i}`] = n));
    pq.state.switchSet = 1;
  }
  const right = counts.filter((n, i) => n && pq.state[`switch${i}`]).length;
  if (right === STANDERS) {
    pq.clear(3, p.field);
    yield say('The switches click into place! The portal ahead is open.');
    return;
  }
  pq.wrong(p.field);
  slimes(pq, p.field, right);
  pq.notice(`Amos: Wrong! Count the slimes.`);
  yield say('Not quite. Defeat the slimes, and count them: one for each of you on a right switch.');
}

/** Amos in the last three trials. */
function laterAmos(p: Player): Script {
  if (p.c.map === apq.couples) return vaultAmos();
  return function* () {
    const pq = isAmoria(p);
    if (!pq) return;
    const stage = apqStage(p.c.map);
    if (stage === 4) {
      if (pq.cleared.has(4)) return void (yield say(OPEN));
      if (pq.leader !== p)
        return void (yield say(
          `Gather ${CODE_PIECES} Cupid Code Pieces from the monsters here. ${ASK_LEADER}`,
        ));
      if (held(p, apqItems.code) < CODE_PIECES)
        return void (yield say(
          `I need ${CODE_PIECES} Cupid Code Pieces. You have ${held(p, apqItems.code)}. The monsters here carry them.`,
        ));
      exchange(p, [[apqItems.code, CODE_PIECES]]);
      startGateRun(pq);
      pq.clear(4, p.field);
      pq.notice(
        'Amos: Time is short now! Break the seven gates ahead and gather at the far end of the next stage.',
      );
      yield say(
        'Well done! The way is open. In the next trial, break down every gate and meet me at the far end. Be quick!',
      );
      return;
    }
    if (stage === 5) {
      if (pq.cleared.has(5)) {
        pq.warpAll(apq.love);
        return;
      }
      if (pq.leader !== p) return void (yield say(ASK_LEADER));
      const away = pq.players.filter((q) => q.c.hp > 0 && (q.c.map !== apq.hearts || !inArea(q, 2)));
      if (away.length)
        return void (yield say(
          `Your party is not all here yet: ${away.map((q) => q.c.name).join(', ')}.`,
        ));
      if (!gates.every((g) => gateOpen(p.field, g)))
        return void (yield say(
          'Some of you skipped ahead! Every gate on the way must be broken. Go back and finish the job if there is time.',
        ));
      endGateRun(pq);
      pq.clear(5, p.field);
      yield say('Everyone made it! Talk to me again when you are ready to face the Geist Balrog.');
      return;
    }
    if (stage === 6) {
      if (pq.cleared.has(6)) {
        if (pq.leader !== p) return void (yield say('Your leader will start the bonus stage.'));
        for (const member of pq.players) {
          const pair = member.store.couple(member.c.id);
          const together =
            pair?.married &&
            pq.players.some(
              (other) => other !== member && (other.c.id === pair.first || other.c.id === pair.second),
            );
          pq.enter(member, together ? apq.couples : apq.vault);
          member.flush();
        }
        pq.setTime(60);
        pq.notice('Amos: My vault is yours for one minute. Break open as many boxes as you can!');
        return;
      }
      // The leader hands in the fang from anywhere; otherwise the start of the stage leads to the fight.
      if (pq.leader !== p || !held(p, apqItems.fang)) {
        if (inArea(p, 0)) {
          if (!p.c.hp) return void (yield say('Stand back. You are in no state to fight.'));
          if (!(yield confirm('Join the fight against the Geist Balrog?'))) return;
          pq.enter(p, apq.love, 'st01');
          return;
        }
        return void (yield say(
          pq.leader === p
            ? 'Defeat the Geist Balrog and bring me its Geist Fang. That is your last trial!'
            : ASK_LEADER,
        ));
      }
      exchange(p, [[apqItems.fang, 1]]);
      pq.clear(6, p.field);
      pq.finish();
      yield say(
        'You beat the Geist Balrog and completed the Amorian Challenge! Talk to me again to open my vault.',
      );
    }
  };
}

/** Amos in his vault. */
function vaultAmos(): Script {
  return function* () {
    yield say('Break open as many boxes as you can before time runs out!');
  };
}

export const amoriaNpcs: [number, (p: Player) => Script][] = [
  [9201043, trainingAmos],
  [9201048, entranceAmos],
  [9201047, glimmerMan],
  [9201044, trialAmos],
  [9201045, laterAmos],
  [9201046, vaultAmos],
];
