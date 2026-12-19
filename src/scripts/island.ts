// Maple Island's guides: first steps for new players, two small errands
// (Sera's mirror and Maria's letter), Roger's apple lesson and Peter's send-off.
import { choose, confirm, say, type Script } from './dialogue.ts';
import { exchange, held, mark } from './exchange.ts';
import { award } from '../game/combat.ts';
import type { Player } from '../game/player.ts';

const Mirror = 4031003,
  MariaLetter = 4031000,
  LucasLetter = 4031001,
  Apple = 2010000,
  RedPotion = 2000000;

function heena(p: Player): Script {
  return function* () {
    const step = p.c.flags.mirror ?? 0;
    if (step === 0) {
      yield say(
        'Welcome to Maple Island! Walk with the arrow keys, jump with the jump key and climb ropes and ladders by pressing up.',
        true,
      );
      if (
        yield confirm(
          "Could you do me a favour? My sister Sera borrowed my #bmirror#k and never gave it back. She's hanging the laundry nearby. Will you fetch it?",
        )
      )
        mark(p, 'mirror', 1);
    } else if (step === 1 && held(p, Mirror)) {
      exchange(p, [[Mirror, 1]]);
      mark(p, 'mirror', 2);
      award(p, 20);
      yield say(
        'My mirror! Thank you. Talk to everyone you meet; most of us have a lesson or two for you.',
      );
    } else if (step === 1) yield say('Sera has my mirror. She is just over there, by the laundry.');
    else yield say('Head east to reach Mushroom Town. Peter waits at its far end to send you on.');
  };
}
function sera(p: Player): Script {
  return function* () {
    if ((p.c.flags.mirror ?? 0) === 1 && !held(p, Mirror)) {
      if (!exchange(p, [], [[Mirror, 1]])) {
        yield say('Your etc. inventory is full. Make room and I will hand you the mirror.');
        return;
      }
      yield say('Heena wants her mirror back? Oops, I forgot. Here, take it to her for me.');
    } else
      yield say(
        'Talk to someone by clicking them or pressing the talk key. Double-click items in your bag to use them.',
      );
  };
}
function roger(p: Player): Script {
  return function* () {
    const step = p.c.flags.apple ?? 0;
    if (step === 0) {
      if (!(yield confirm('Want to learn how to heal? I will show you. It might sting a little!')))
        return;
      if (!exchange(p, [], [[Apple, 3]])) {
        yield say('Make room in your use inventory first.');
        return;
      }
      p.c.hp = Math.max(1, Math.floor(p.c.maxHp / 2));
      p.stats('hp');
      mark(p, 'apple', 1);
      yield say(
        'There, I knocked off half your HP. Now eat one of the #bApples#k I gave you: double-click it in your bag, or drag it to a hotkey. Come back when your HP is full.',
      );
    } else if (step === 1 && p.c.hp < p.c.maxHp) yield say('Your HP is not full yet. Eat an Apple!');
    else if (step === 1) {
      exchange(p, [], [[RedPotion, 3]]);
      mark(p, 'apple', 2);
      award(p, 10);
      yield say('Good as new! Take these Red Potions for the road; they heal more than apples.');
    } else yield say('Keep a few potions on your hotkeys. Monsters hit harder past Maple Island.');
  };
}
function nina(): Script {
  return function* () {
    yield say('Mushroom soup again tonight... What I would give for a nice snail stew!');
  };
}
function sen(p: Player): Script {
  return function* () {
    if (
      held(p, Apple) &&
      !p.c.flags.senFed &&
      (yield confirm("I'm so hungry. Could you spare an Apple?"))
    ) {
      exchange(p, [[Apple, 1]]);
      mark(p, 'senFed', 1);
      award(p, 5);
      yield say('Thank you! Crunchy. I owe you one.');
    } else yield say('My stomach is rumbling. Mushroom Town never has enough food.');
  };
}
function peter(p: Player): Script {
  return function* () {
    if (
      yield confirm(
        "Past this point lie the Snail Hunting Grounds, and you can't come back this way. Shall I send you on?",
      )
    )
      p.warp(40000);
  };
}
function robin(): Script {
  return function* () {
    const tips = [
      'Attack with the attack key. Stand close to monsters and face them.',
      'Pick up what monsters drop with the loot key.',
      'Strong monsters are easier with friends: open the Friends window to start a party.',
      'Each level gives ability points. Spend them in the Stats window.',
    ];
    const pick: number = yield choose('Ask me anything about fighting.', [
      'How do I attack?',
      'How do I pick things up?',
      'What is a party?',
      'What do I do when I level up?',
    ]);
    yield say(tips[pick] ?? tips[0]!);
  };
}
function maria(p: Player): Script {
  return function* () {
    const step = p.c.flags.letter ?? 0;
    if (step === 0) {
      if (
        !(yield confirm(
          'Are you heading to Amherst? Would you take this letter to #bLucas#k, the chief there? It is important.',
        ))
      )
        return;
      if (!exchange(p, [], [[MariaLetter, 1]])) {
        yield say('Your etc. inventory is full.');
        return;
      }
      mark(p, 'letter', 1);
      yield say('Thank you. Lucas lives in Amherst, to the east of here.');
    } else if (step === 2 && held(p, LucasLetter)) {
      exchange(p, [[LucasLetter, 1]]);
      mark(p, 'letter', 3);
      award(p, 30);
      exchange(p, [], [[RedPotion, 5]]);
      yield say("Lucas wrote back! Thank you so much. Here's something for your trouble.");
    } else if (step < 3) yield say('Please bring my letter to Lucas in Amherst.');
    else
      yield say(
        'Safe travels. Southperry is south of Amherst, where the ship leaves for Victoria Island.',
      );
  };
}
/** Lucas answers Maria's letter; otherwise his own quests take over. */
function lucas(p: Player): Script | undefined {
  if ((p.c.flags.letter ?? 0) !== 1 || !held(p, MariaLetter)) return;
  return function* () {
    if (!exchange(p, [[MariaLetter, 1]], [[LucasLetter, 1]])) {
      yield say('Make room in your etc. inventory so I can give you my reply.');
      return;
    }
    mark(p, 'letter', 2);
    yield say('A letter from Maria? Wonderful. Please take my reply back to her at the Split Road.');
  };
}

/** Maple Island scripts by NPC, or undefined to let other scripts answer. */
export function island(p: Player, npc: number): Script | undefined {
  switch (npc) {
    case 2101:
      return heena(p);
    case 2100:
      return sera(p);
    case 2000:
      return roger(p);
    case 2102:
      return nina();
    case 2001:
      return sen(p);
    case 2002:
      return peter(p);
    case 2003:
      return robin();
    case 2103:
      return maria(p);
    case 12000:
      return lucas(p);
  }
}
