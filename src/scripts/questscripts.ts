// The quest steps v55's client runs as scripts (Check.img's startscript and
// endscript), in our own words. What each takes and gives follows the game:
// Shanks's free crossing, Dr. Kim's and Mr. Ku's thanks, Bartos's lesson,
// Athena's arrows and Garnox's dragon evolutions. Roger's Apple is in island.ts.
import { outpost } from '../game/outpost.ts';
import { choose, confirm, say, type Script } from './dialogue.ts';
import {
  finishQuest,
  fits,
  held,
  questPet,
  questScripts,
  resetQuest,
  startQuest,
} from '../game/questbook.ts';
import { transform } from '../game/inventory.ts';
import type { QuestAct, QuestData } from '../game/questdata.ts';
import type { Player } from '../game/player.ts';
import type { Item } from '../game/character.ts';

const full = (tab: string) => say(`Please make room in your ${tab} inventory first.`);

/** Finish with a reward worked out here, or say why it cannot be done yet. */
function* handOver(p: Player, q: QuestData, act: QuestAct, tab = 'use') {
  if (!fits(p, q, undefined, act)) {
    yield full(tab);
    return false;
  }
  return finishQuest(p, q, undefined, true, act);
}

// ---- To Lith Harbor! (1028): Shanks sails the player across for free. ----
questScripts.set(
  'q1028s',
  (p, q) =>
    function* () {
      if (
        !(yield confirm(
          "So you're the one #p12000# told me about! Since he asked, this crossing to #m104000000# is on me. Mind you, once you leave you can't come back to Maple Island. Shall we set sail?",
        ))
      )
        return void (yield say('No rush. The ship will wait for you.'));
      if (!startQuest(p, q)) return void (yield full('etc'));
      yield say('Hold on tight, it can get choppy out there!');
      p.warp(104000000);
    },
);

// ---- Blocktopus is an Alien? (3452): Dr. Kim studies the keychain. ----
const Keychain = 4000099;
questScripts.set(
  'q3452e',
  (p, q) =>
    function* () {
      yield say(
        'A #t4000099#! Now I can compare #o3230302# with the aliens we know at Omega Sector. Thank you. Take these #b#t2000011##k for your trouble.',
        true,
      );
      const act: QuestAct = {
        items: [
          { id: Keychain, count: -1 },
          { id: 2000011, count: 50 },
        ],
        exp: 8000,
      };
      if (yield* handOver(p, q, act))
        yield say('If you ever find a manual on these creatures, do bring it by.');
    },
);

// ---- Gathering Up the Lacking Ingredients (3833): Mr. Ku pays by how much was brought. ----
const Herb = 4000294;
const herbRewards: { need: number; act: QuestAct; words: string }[] = [
  {
    need: 1000,
    act: {
      items: [
        { id: 2040501, count: 1 },
        { id: 2000005, count: 50 },
      ],
      exp: 54000,
    },
    words: 'a #t2040501# and 50 #t2000005#',
  },
  { need: 600, act: { items: [{ id: 2020013, count: 50 }], exp: 54000 }, words: '50 #t2020013#' },
  { need: 500, act: { exp: 54000 }, words: 'my deepest thanks' },
  { need: 100, act: { exp: 45000 }, words: 'my thanks' },
  { need: 50, act: { items: [{ id: 2020007, count: 50 }], exp: 10000 }, words: '50 #t2020007#' },
  { need: 1, act: { items: [{ id: 2000000, count: 1 }], exp: 10 }, words: 'a #t2000000#' },
];
questScripts.set(
  'q3833e',
  (p, q) =>
    function* () {
      const have = held(p.c, Herb);
      const tier = herbRewards.find((r) => have >= r.need);
      if (!tier) return void (yield say('Bring me #b#t4000294##k, as many as you can carry.'));
      const better = herbRewards.filter((r) => r.need > tier.need).at(-1);
      const offer = `You've brought ${have} #t4000294#. For ${tier.need} I can give you ${tier.words}.`;
      const hint = better ? ` Bring ${better.need} and you'd get ${better.words} instead.` : '';
      if (!(yield confirm(`${offer}${hint} Shall I take ${tier.need} now?`)))
        return void (yield say('Come back when you have more, then.'));
      const act: QuestAct = {
        ...tier.act,
        items: [{ id: Herb, count: -tier.need }, ...(tier.act.items ?? [])],
      };
      if (yield* handOver(p, q, act))
        yield say("That'll keep #p2091002# going for a while. Take care on your travels!");
    },
);

// ---- The Secret Method (4647): Bartos teaches Follow the Lead for a Pet Snack. ----
const PetSnack = 5460000;
questScripts.set(
  'q4647e',
  (p, q) =>
    function* () {
      if (!held(p.c, PetSnack))
        return void (yield say(
          "No #t5460000#, no lesson. You won't find it at a corner store: try a really big shop, the kind that sells everything.",
        ));
      const act: QuestAct = {
        items: [{ id: PetSnack, count: -1 }],
        skills: [{ id: 8, level: 1, master: 1, jobs: [] }],
      };
      if (yield* handOver(p, q, act, 'cash'))
        yield say(
          "There's my snack! Here's my secret: lead with confidence and they'll follow. You've learned #bFollow the Lead#k. Look for it in your skill window.",
        );
    },
);

// ---- The Bowman's Road (6700): Athena gives a new bowman a choice of arrows. ----
const arrows = [2060000, 2061000];
questScripts.set(
  'q6700e',
  (p, q) =>
    function* () {
      const pick = yield choose(
        "You've chosen the bowman's road. Here is a gift to start you on your way: which arrows would you like?",
        arrows.map((id) => `${p.data.names.Items[id] ?? 'Arrows'} ×6000`),
      );
      const id = arrows[pick] ?? arrows[0]!;
      if (yield* handOver(p, q, { items: [{ id, count: 6000 }] }))
        yield say('Please be an excellent bowman. Take care.');
    },
);

// ---- Pet's Evolution2 (8185) and Pet's Re-Evolution (8189): Garnox evolves dragons. ----
const Rock = 5380000;
const BabyDragon = 5000029;
/** Adult dragons: green, red and blue three times in ten each, black once. */
const adults: [number, number][] = [
  [5000030, 3],
  [5000031, 3],
  [5000032, 3],
  [5000033, 1],
];
function adult(p: Player, not?: number) {
  const pool = adults.filter(([id]) => id !== not);
  let roll = p.channel.random() * pool.reduce((n, [, w]) => n + w, 0);
  return (pool.find(([, w]) => (roll -= w) < 0) ?? pool[pool.length - 1]!)[0];
}
function evolve(p: Player, pet: Item, into: number) {
  const before = pet.id;
  // A pet still called by its kind's name takes its new kind's name.
  if (pet.pet && pet.pet.name === (p.data.names.Items[before] ?? '').slice(0, 13))
    pet.pet.name = (p.data.names.Items[into] ?? pet.pet.name).slice(0, 13);
  transform(pet, into);
  p.dirty = true;
  p.stats();
}
function dragons(again: boolean): (p: Player, q: QuestData) => Script {
  return (p, q) =>
    function* () {
      const kinds = again ? adults.map(([id]) => id) : [BabyDragon];
      const pet = questPet(p, kinds, q.check[1].tameness);
      if (!pet) return void (yield say('Bring your dragon along, and keep it close to you.'));
      if (!held(p.c, Rock))
        return void (yield say(
          "I can't do it without #b#t5380000##k. They sell it at the Cash Shop. Hurry up and find one!",
        ));
      if (p.c.meso < 10000) return void (yield say('The evolution costs #b10,000 mesos#k as well.'));
      if (
        !(yield confirm(
          again
            ? "Bored of its color? I'll evolve it again for another #t5380000# and 10,000 mesos. It'll be a different color, picked at random. Ready?"
            : "Your dragon will grow up into a green, red or blue dragon, or, very rarely, a black one. Nobody can say which! It keeps its name, level and closeness. I'll need one #t5380000# and 10,000 mesos. Ready?",
        ))
      )
        return void (yield say("Your heart's not ready yet? Come back when it is."));
      const into = adult(p, again ? pet.id : undefined);
      const { uid } = pet;
      const act: QuestAct = { items: [{ id: Rock, count: -1 }], meso: -10000 };
      if (!(yield* handOver(p, q, act, 'cash'))) return;
      // Finishing puts fresh copies of the bag's items in place: find the pet again.
      const now = p.c.items.find((i) => i.uid === uid);
      if (now) evolve(p, now, into);
      // Re-evolving can be done again whenever the player likes.
      if (again) resetQuest(p, q.id);
      yield say(`#rHYAHH!#k ...It worked! Your dragon is now a #b#t${into}##k.`);
    };
}
questScripts.set('q8185e', dragons(false));
questScripts.set('q8189e', dragons(true));

// The supplied courier boxes have no scripted reward data. Consume one
// at hand-in, and never grant a duplicate on a repeated answer.
questScripts.set(
  'q2127e',
  (p) =>
    function* () {
      const q = p.data.quests.get(2127)!;
      if (
        !p.data.maps.has(outpost) ||
        !(yield confirm('Travel to the desert caravan? You can return to Perion through its west gate.'))
      )
        return;
      if (finishQuest(p, q)) p.warp(outpost);
    },
);
for (const [quest, box, exp] of [
  [2124, 4031619, 1500],
  [2126, 4031624, 3000],
] as const) {
  questScripts.set(
    'q' + quest + 'e',
    (p, q) =>
      function* () {
        if (!(yield confirm('Deliver the sealed parcel for ' + exp + ' base EXP?'))) return;
        if (finishQuest(p, q, undefined, true, { items: [{ id: box, count: -1 }], exp }))
          yield say('The caravan is ready. Thank you for bringing our supplies.');
      },
  );
}
