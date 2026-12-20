// Maple Island's guides. Their errands (Sera's mirror, Sen's lunch, Maria's
// letter, Roger's apple) are v55's own quests; these scripts add the small talk
// beside them, Roger's scripted lesson, Robin's tips and Peter's send-off.
import { choose, confirm, say, type Script } from './dialogue.ts';
import { award } from '../game/combat.ts';
import { questScripts, startQuest, finishQuest, held } from '../game/questbook.ts';
import type { Player } from '../game/player.ts';

const RogersApple = 2010007;

const line = (text: string): Script =>
  function* () {
    yield say(text);
  };

// Roger's Apple: he knocks the player's HP down and hands over apples to eat.
questScripts.set(
  'q1021s',
  (p, q) =>
    function* () {
      if (!(yield confirm('Want to learn how to heal? I will show you. It might sting a little!')))
        return;
      if (!startQuest(p, q)) return void (yield say('Make room in your use inventory first.'));
      if (!p.give(RogersApple, 7)) return void (yield say('Make room in your use inventory first.'));
      p.c.hp = Math.max(1, Math.floor(p.c.maxHp / 2));
      p.stats('hp');
      yield say(
        'There, I knocked off half your HP. Now eat all #b7 #t2010007##k I gave you: open your bag with #bI#k and double-click them, or drag one to a hotkey. Come back when they are gone.',
      );
    },
);
questScripts.set(
  'q1021e',
  (p, q) =>
    function* () {
      if (held(p.c, RogersApple)) return void (yield say('Eat all of the #t2010007# I gave you first!'));
      if (!finishQuest(p, q)) return;
      award(p, 10);
      yield say(
        'Good as new! Keep a few potions on your hotkeys. Monsters hit harder past Maple Island.',
      );
    },
);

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

/** Maple Island scripts by NPC, or undefined to let other scripts answer. */
export function island(p: Player, npc: number): Script | undefined {
  switch (npc) {
    case 2101:
      return line(
        'Welcome to Maple Island! Walk with the arrow keys, jump with the jump key and climb ropes and ladders by pressing up.',
      );
    case 2100:
      return line(
        'Talk to someone by clicking them or pressing the talk key. Double-click items in your bag to use them.',
      );
    case 2000:
      return line('Keep a few potions on your hotkeys. Monsters hit harder past Maple Island.');
    case 2102:
      return line('Mushroom soup again tonight... What I would give for a nice snail stew!');
    case 2001:
      return line('My stomach is rumbling. Mushroom Town never has enough food.');
    case 2002:
      return peter(p);
    case 2003:
      return robin();
    case 2103:
      return line('Southperry is south of Amherst, where the ship leaves for Victoria Island.');
  }
}
