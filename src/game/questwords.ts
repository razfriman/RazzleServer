// English for the lines v55's client left in Korean, in our own words. They
// go over the client's quest data as the game loads, so Quests.cache stays
// exactly what the client holds.
import type { QuestData } from './questdata.ts';

type Patch = (q: QuestData) => void;

const words = new Map<number, Patch>([
  // The cache names Delv as the starter but omits the scripted turn-in.
  // The journal directs the player through Olson to Mark in the secret room.
  [
    3230,
    (q) => {
      q.check[1] = { ...q.check[1], npc: 2040028, items: [[4031094, 1]], script: 'dollhouse' };
      q.act[1] = { ...q.act[1], items: [{ id: 4031094, count: -1 }] };
      q.say[1].stop = { item: ['Bring me the pendulum. Look for the house with a different handle.'] };
    },
  ],
  // The nest's original world interaction consumed the egg. The cached
  // quest omits that check, so require and consume it at hand-in instead.
  [
    3706,
    (q) => {
      const egg = 4001094;
      const needs = (q.check[1].items ??= []);
      if (!needs.some(([id]) => id === egg)) needs.push([egg, 1]);
      const rewards = (q.act[1].items ??= []);
      if (!rewards.some((i) => i.id === egg && i.count < 0)) rewards.push({ id: egg, count: -1 });
    },
  ],
  // Fanzy's Red Furball: a stray Korean place name in the journal.
  [2104, (q) => void (q.text[1] = q.text[1].replace('엘리니아', ' '))],
  // The Storybook on Hongbu and Nolbu: the English line, then its Korean twin.
  [
    3626,
    (q) => {
      const yes = q.say[0].yes;
      if (yes?.[0]) yes[0] = yes[0].replace(/\s*날개가[\s\S]*$/, '').replace('stlil', 'still');
    },
  ],
  // No Gong's Test.
  [
    3831,
    (q) => {
      q.say[0].pages = [
        "The road to becoming a sage is long and steep! Nothing gets you there but training on training. ...What? You're bored of hitting straw training dolls? Bored after only a few? In my day, I, #p2091000#, knocked down five hundred sixty-nine thousand eight hundred... well, a great many of them!",
        "Ahem. You don't look convinced. So you're that sure of yourself? Then let's test what your training has taught you, against something far tougher than a straw doll. Well? Are you up to it?",
      ];
      q.say[0].yes = [
        "Brimming with confidence, I see. Good. Then go to the wild bears' lands and face #r#o5120500##k and #r#o6130203##k. They're no simple beasts: they train to become sages themselves, so they may teach you a thing or two. Defeat just #r100 of each#k.",
      ];
      q.say[0].no = ['Straw dolls suit you best after all, eh? Off you go and train on them some more.'];
      q.say[1].pages = [
        "Hm... so you've beaten #o5120500# and #o6130203#. Better than I expected! You're even starting to look a little like a sage...",
      ];
      q.say[1].yes = [
        "Finished training, you say? Nonsense. You're a long way from being a sage. I, #p2091000#, beat nine million eight hundred seventeen thousand two... well, a great many of those bears! You'll need to do as much before you're one.",
      ];
      q.say[1].stop = {
        mob: [
          "Hm... you haven't beaten all the #r#o5120500##k and #r#o6130203##k yet. Well, #r100 of each#k is no easy task. That's what makes it training.",
        ],
      };
    },
  ],
  // Do Gong's Test.
  [
    3832,
    (q) => {
      q.say[0].pages = [
        'How goes your training? You still seem to have far to go... Then again, becoming a sage is no easy thing. May I offer some advice? I would like to test your training against stronger foes...',
      ];
      q.say[0].yes = [
        "Good: you don't shy away from hard training. You will know already that strange creatures gather past the peach orchards near #m250000000#. I asked you to face #o6130209# once before...",
        'In the forest past the peach orchards live many creatures that learned spells and grew stronger than any human. Why not train against them? Face #r100 each#k of #r#o5120506##k and #r#o6130209##k, and your training will grow deeper and broader.',
      ];
      q.say[0].no = ['Hm... if you need no teaching, that is fine too.'];
      q.say[1].pages = [
        "So you have faced #o5120506# and #o6130209#... How did it feel? Creatures that are not human, yet learned spells. They were stronger than you thought, weren't they?",
      ];
      q.say[1].yes = [
        'Neither #o5120506# nor #o6130209# is a sage. They turned to evil through spells learned the wrong way. A true sage is stronger still. If you would be one, keep training.',
      ];
      q.say[1].stop = {
        mob: [
          'You have not yet defeated #r100 each#k of #r#o5120506##k and #r#o6130209##k. That shows your training is not yet ripe. Keep at it.',
        ],
      };
    },
  ],
  // Gathering Up the Lacking Ingredients: Mr. Ku is out of ginseng.
  [
    3833,
    (q) => {
      q.say[0].pages = [
        "Oh dear, oh dear... raided again? I've no herbs left in store, so what am I to do? I'm short of ginseng now, and #p2091002# just asked me for some, too. Hm. You there! Why are you staring? Would you help me out?",
      ];
      q.say[0].yes = [
        "Oho... a kind-hearted adventurer, how rare. Then find me some #b#t4000294##k. It isn't as good as ginseng, but it does much the same, so I'll need more of it. Bring me #bas many #t4000294# as you can#k: the more you bring, the better I'll reward you.",
      ];
      q.say[0].no = ["If you won't help, stop staring and go away! What are you looking at?"];
    },
  ],
  // No Gong's Student: one Korean word in the story.
  [
    3836,
    (q) => {
      const pages = q.say[0].pages;
      if (pages[1]) pages[1] = pages[1].replace('요괴s', 'goblins');
    },
  ],
  // Do Gong's Spell: the spell's name.
  [
    3837,
    (q) => {
      const stop = q.say[1].stop?.item;
      if (stop?.[0]) stop[0] = stop[0].replace('파마의 술', 'The warding spell');
    },
  ],
]);

/** Put the English lines over the client's quest data. */
export function translateQuests(quests: Map<number, QuestData>) {
  for (const [id, patch] of words) {
    const q = quests.get(id);
    if (q) patch(q);
  }
  return quests;
}
