// The NPCs of the pirate party quest: Guon gathers parties over the pirate
// ship and guides them through it, and Wu Yang thanks them once freed. Rules
// follow the game of the v55 client's day; the wording is our own.
import { choose, confirm, say, type Script } from './dialogue.ts';
import { exchange, held } from './exchange.ts';
import { PartyQuest } from '../game/partyquest.ts';
import { award } from '../game/combat.ts';
import { MARKS, isPirate, markStage, nextMark, pirate, ppq, ppqItems, rescue } from '../game/pirate.ts';
import type { Player } from '../game/player.ts';

const markNames = [
  'Marks of the Rookie Pirate',
  'Marks of the Rising Pirate',
  'Marks of the Veteran Pirate',
];

/** Guon over the pirate ship: the leader starts the run. */
function recruitGuon(p: Player): Script {
  return function* () {
    const [low, high] = pirate.levels;
    const [few, many] = pirate.size;
    const pick = yield choose(
      'Please help me! My son Wu Yang has been taken by the Lord Pirate, and is held aboard that ship. Will you gather a party and save him?',
      ['Board the pirate ship', 'Tell me more', 'Never mind'],
    );
    if (pick === 2) return;
    if (pick === 1) {
      yield say(
        `Bring a party of ${few} to ${many}, every member between level ${low} and ${high}, and have your leader speak with me. ` +
          'Fight your way through the ship stage by stage: each stage has its own time limit. ' +
          "The Lord Pirate keeps chests in the ship's side rooms. Open them with a Lord Pirate's Key to Chest for more treasure, " +
          'but every chest you open makes him stronger, and his defeat worth more.',
      );
      return;
    }
    const why = PartyQuest.start(p, pirate);
    if (why) yield say(why);
  };
}

/** Guon aboard the ship: what each stage asks, and the Marks at the ship's head. */
function shipGuon(p: Player): Script {
  return function* () {
    // On the ship's way out, Guon simply takes everyone home.
    if (p.c.map === ppq.exit) {
      p.warp(ppq.recruit);
      return;
    }
    const pq = isPirate(p);
    if (!pq) {
      p.warp(ppq.recruit);
      return;
    }
    if (pq.leader !== p) {
      if (
        yield confirm(
          'I wish to speak with your party leader. Or do you want to give up and leave the ship?',
        )
      )
        pq.quit(p);
      return;
    }
    const field = p.field;
    switch (p.c.map) {
      case ppq.way:
        return void (yield say(
          'We are on our way to the pirate ship! Defeat every monster guarding the way and the portal ahead will open. Breaking the boxes may bring out more of them.',
        ));
      case ppq.head: {
        const stage = markStage(pq);
        if (stage >= 3) return void (yield say('The way into the ship is open. Go!'));
        const mark = ppqItems.marks[stage]!;
        if (held(p, mark) < MARKS)
          return void (yield say(
            `To get aboard we must prove ourselves real pirates. Bring me ${MARKS} ${markNames[stage]}.`,
          ));
        exchange(p, [[mark, MARKS]]);
        nextMark(pq);
        if (stage < 2) yield say(`Excellent! Now bring me ${MARKS} ${markNames[stage + 1]}.`);
        else {
          pq.clear(2, field);
          yield say('Excellent! The way into the ship is open. Let us go!');
        }
        return;
      }
      case ppq.decks[0]:
      case ppq.decks[1]:
        return void (yield say(
          "To take the ship we must defeat its guards first. The doors on this deck lead to the Lord Pirate's prisoners and to his devoted servants.",
        ));
      case ppq.gardens[0]:
      case ppq.gardens[1]:
        return void (yield say(
          field.mobs.size
            ? 'The bellflowers here are hiding. We must free them by defeating every one.'
            : "The Lord Pirate's chest has appeared! Drop a Lord Pirate's Key to Chest beside it to open it. That will surely anger him.",
        ));
      case ppq.servants[0]:
      case ppq.servants[1]:
        return void (yield say(
          'These Kru and Captains have devoted their lives to the Lord Pirate. Defeat them if you wish.',
        ));
      case ppq.engine:
        return void (yield say(
          'These doors power the ship. Seal all four by dropping an Old Metal Key beside each, then defeat every pirate left. The pirates carry the keys.',
        ));
      case ppq.captain:
        return void (yield say(
          pq.state.freed ? 'You did it! Speak with Wu Yang.' : 'Defeat the Lord Pirate and free my son!',
        ));
    }
  };
}

/** Wu Yang, freed: the leader ends the run, then each member takes a prize home. */
function wuYang(p: Player): Script {
  return function* () {
    const pq = isPirate(p);
    if (p.c.map === ppq.captain) {
      if (!pq) return;
      if (pq.leader !== p)
        return void (yield say(
          'Thank you for saving me! Please let your party leader speak with me first.',
        ));
      rescue(pq, award);
      yield say('Thank you for saving me! I owe you all my life. Come, talk to me and take my thanks.');
      return;
    }
    if (!pq) return void (yield say('Thank you so much for saving me.'));
    if (
      !(yield confirm(
        'Thank you for saving me! Please take this as my thanks. Shall I take you back to Herb Town?',
      ))
    )
      return;
    if (!pq.prize(p)) return void (yield say('Please make room in your inventory first.'));
    pq.quit(p, ppq.recruit);
  };
}

export const pirateNpcs: [number, (p: Player) => Script][] = [
  [2094000, recruitGuon],
  [2094002, shipGuon],
  [2094001, wuYang],
];
