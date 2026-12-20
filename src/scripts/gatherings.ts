// Event hosts: the entrance brothers who take players to the game master's
// events and Coconut Season and remember where they came from, the prize giver
// and the exit guide who sends them home, and the helpers around the event
// grounds. Also the Holy Stone's test of wisdom.
import { choose, confirm, say, type Script } from './dialogue.ts';
import { exchange, held, mark } from './exchange.ts';
import type { Player } from '../game/player.ts';
import { eventKinds, eventSpecs, ScrollOfSecrets } from '../game/gmevents.ts';

const capital = (s: string) => s[0]!.toUpperCase() + s.slice(1);

export const Grounds = {
  coconut: 109080000,
  exit: 109050001,
  prizes: 109050000,
  home: 100000000,
} as const;
const MagicBox = 4031017,
  BoxKey = 4031072,
  SecretScroll = 4031048,
  DarkCrystal = 4005004,
  Necklace = 4031058;
const jewels = [4021000, 4021001, 4021002, 4021003, 4021004, 4021005, 4021006, 4021007, 4021008];

/** Paul, Jean, Martin and Tony: take players to the open event, or to Coconut Season. */
function entrance(p: Player): Script {
  return function* () {
    const host = p.channel.events;
    const open = host.phase === 'open' ? host.spec : undefined;
    const options = [
      ...(open ? [`Take me to ${open.title}!`] : []),
      'Coconut Season',
      'Tell me about the events.',
    ];
    const pick: number = yield choose(
      open
        ? `Hello! ${capital(open.title)} is about to begin on this channel. Want to join?`
        : host.phase === 'running'
          ? `${capital(host.spec!.title)} is under way. You'll have to catch the next one! Where else can I take you?`
          : 'Hello! I take adventurers to the event grounds. Where would you like to go?',
      options,
    );
    const choice = options[pick];
    if (choice === 'Tell me about the events.') {
      const which: number = yield choose('Which one?', [
        ...eventKinds.map((k) => capital(eventSpecs[k].title)),
        'Coconut Season',
      ]);
      const kind = eventKinds[which];
      yield say(
        kind
          ? eventSpecs[kind].about
          : 'Two teams race to knock down the most coconuts before time runs out. When a game master starts the round, hit the coconuts with your weapon. The winning team earns experience.',
      );
      return;
    }
    if (choice === 'Coconut Season') {
      if (!(yield confirm('Go to Coconut Season? Pietra at the exit will bring you back here.'))) return;
      mark(p, 'eventReturn', p.c.map);
      p.warp(Grounds.coconut);
      return;
    }
    const from = p.c.map;
    const why = host.join(p);
    if (why) yield say(why);
    else mark(p, 'eventReturn', from);
  };
}
/** Pietro: the winners' prize, the Scroll of Secrets. */
function pietro(p: Player): Script {
  return function* () {
    if (!p.channel.events.claim(p)) {
      yield say('Only the winners of an event earn a prize here. Pietra will see you home.');
      p.warp(Grounds.exit);
      return;
    }
    yield say(
      "Congratulations on winning! Here's your prize: the #bScroll of Secrets#k. Nobody can read it but #bGeanie#k in Ludibrium, so take it to her.",
    );
    if (!p.give(ScrollOfSecrets, 1)) {
      p.channel.events.unclaim(p);
      yield say('Make room in your etc. inventory first, then talk to me again.');
      return;
    }
    p.warp(Grounds.exit);
  };
}
/** Pietra: send players back to where they entered from. */
function exit(p: Player): Script {
  return function* () {
    const back = p.c.flags.eventReturn;
    const to = back && p.data.maps.has(back) ? back : Grounds.home;
    if (
      yield confirm(
        `Thanks for joining the event! Shall I send you back to ${p.data.names.Maps[to] ?? 'town'}?`,
      )
    ) {
      mark(p, 'eventReturn', 0);
      p.warp(to);
    }
  };
}
/** Harry: Coconut Season rules and the way out. */
function harry(p: Player): Script {
  return function* () {
    const pick: number = yield choose("I'm Harry, the referee for Coconut Season.", [
      'How do I play?',
      'I want to leave.',
    ]);
    if (pick === 0)
      yield say(
        'You join a team when the round starts. Hit the coconuts on the trees to knock them down for your team. The team with more coconuts when the clock runs out wins.',
      );
    else p.warp(Grounds.exit);
  };
}
/** The Viking brothers in Find the Jewel fields. */
function viking(p: Player): Script {
  return function* () {
    const pick: number = yield choose('Ahoy! My ancestors hid treasure all over these fields.', [
      'Any hints?',
      'I want to leave.',
    ]);
    if (pick === 0)
      yield say(
        'Search every corner. Some ledges hide doors to secret rooms, and the treasure is never in plain sight.',
      );
    else p.warp(Grounds.exit);
  };
}
/** Geenie and Mr. Pickall open Magic Boxes, with or without the key. */
function boxes(p: Player, pick: boolean): Script {
  return function* () {
    if (!held(p, MagicBox)) {
      yield say(
        pick
          ? 'Got a Magic Box with no key? I can pick any lock... for a price. Come back when you have one.'
          : 'Bring me a #bMagic Box#k and its #bKey#k, and I will open it for you.',
      );
      return;
    }
    const fee = 10000;
    if (pick ? p.c.meso < fee : !held(p, BoxKey)) {
      yield say(
        pick
          ? `Picking that lock costs ${fee.toLocaleString('en-US')} mesos.`
          : 'You need the Key of the Magic Box too.',
      );
      return;
    }
    if (
      !(yield confirm(
        pick ? `Pick the lock for ${fee.toLocaleString('en-US')} mesos?` : 'Open the Magic Box?',
      ))
    )
      return;
    const jewel = jewels[Math.floor(p.channel.random() * jewels.length)]!;
    if (
      !exchange(
        p,
        pick
          ? [[MagicBox, 1]]
          : [
              [MagicBox, 1],
              [BoxKey, 1],
            ],
        [[jewel, 1]],
      )
    ) {
      yield say('Make room in your etc. inventory first.');
      return;
    }
    if (pick) p.money(-fee);
    yield say(`Inside was a #b${p.data.names.Items[jewel]}#k!`);
  };
}
/** The Chef trades a Secret Scroll for a feast. */
function chef(p: Player): Script {
  return function* () {
    if (!held(p, SecretScroll)) {
      yield say(
        'They say a #bSecret Scroll#k holds a legendary recipe. Bring me one and I will cook you something special.',
      );
      return;
    }
    if (!(yield confirm('Is that a Secret Scroll? Trade it for a feast?'))) return;
    if (
      !exchange(
        p,
        [[SecretScroll, 1]],
        [
          [2001001, 10],
          [2001002, 10],
        ],
      )
    )
      yield say('Make room in your use inventory first.');
    else yield say('Enjoy! Ice cream pops and red bean sundaes, my best work.');
  };
}
function words(text: string): Script {
  return function* () {
    yield say(text);
  };
}

// The Holy Stone tests those on the path to their third job: a Dark Crystal
// and five questions about Maple World earn the Necklace of Wisdom.
const questions: [string, string[], number][] = [
  ['Which town is home to the thieves?', ['Henesys', 'Kerning City', 'Perion', 'Ellinia'], 1],
  ['Where do bowmen take their first job?', ['Henesys', 'Ellinia', 'Lith Harbor', 'Sleepywood'], 0],
  ['What level must you reach for your first job as a magician?', ['8', '10', '15', '30'], 0],
  ['Which town floats among the clouds?', ['Ludibrium', 'El Nath', 'Orbis', 'Amherst'], 2],
  [
    'What does a Return Scroll do?',
    ['Heals HP', 'Returns you to town', 'Raises attack', 'Revives a pet'],
    1,
  ],
  ['Which monster guards the Dead Mine altar?', ['Balrog', 'Zakum', 'Mano', 'Stumpy'], 1],
  ['Where does the ship from Ellinia sail?', ['Orbis', 'Ludibrium', 'Lith Harbor', 'Florina Beach'], 0],
  ['What is the name of the town of toys?', ['Ludibrium', 'Happyville', 'Omega Sector', 'Amoria'], 0],
  ['Which stat do warriors raise most?', ['LUK', 'INT', 'STR', 'DEX'], 2],
  ['Who sells hair styles in Henesys?', ['Natalie', 'Shane', 'Chief Stan', 'Pia'], 0],
];
function holyStone(p: Player): Script {
  return function* () {
    const ready = p.c.flags.thirdTrial && p.c.job % 100 !== 0 && p.c.job % 10 === 0;
    if (!ready) {
      yield say('The stone is cold and silent.');
      return;
    }
    if (held(p, Necklace)) {
      yield say('The stone glows softly. Take the Necklace of Wisdom to your instructor.');
      return;
    }
    if (!held(p, DarkCrystal)) {
      yield say(
        'A voice echoes from the stone: "Offer a #bDark Crystal#k, and prove your wisdom." Refiners in El Nath and Ludibrium make Dark Crystals from ore.',
      );
      return;
    }
    if (
      !(yield confirm(
        'Offer a Dark Crystal and answer five questions? A wrong answer costs you the crystal.',
      ))
    )
      return;
    if (!exchange(p, [[DarkCrystal, 1]])) return;
    const pool = [...questions];
    for (let i = 0; i < 5; i++) {
      const [q, options, answer] = pool.splice(Math.floor(p.channel.random() * pool.length), 1)[0]!;
      if ((yield choose(q, options)) !== answer) {
        yield say('Wrong. The crystal crumbles to dust. Bring another and try again.');
        return;
      }
    }
    if (!exchange(p, [], [[Necklace, 1]])) {
      yield say('Make room in your etc. inventory, then try again.');
      exchange(p, [], [[DarkCrystal, 1]]);
      return;
    }
    yield say('Wisdom shines in you. Take the #bNecklace of Wisdom#k to your instructor in El Nath.');
  };
}

/** Event and Holy Stone scripts by script key. */
export function gatherings(p: Player, key: string): Script | undefined {
  switch (key) {
    case 'Event00':
      return entrance(p);
    case 'Event06':
      return exit(p);
    case 'Event02':
      return pietro(p);
    case 'Event09':
      return harry(p);
    case 'Event03':
      return viking(p);
    case 'Event03_1':
      return words(
        'My brothers keep watch over the Find the Jewel fields. Game masters open them for treasure hunts.',
      );
    case 'Event01':
      return boxes(p, false);
    case 'Event05':
      return boxes(p, true);
    case 'Event04':
      return words("Manji thinks he's the best swordsman in Kerning City? Hmph. One day I'll show him.");
    case 'Event07':
      return words(
        'Welcome! Game masters run events like Coconut Season. When one opens, Paul, Jean, Martin or Tony will take you there.',
      );
    case 'cakePrize':
      return words(
        'Play fair! Hacking ruins the game for everyone. Watch the notices for upcoming events.',
      );
    case 'bookPrize':
      return chef(p);
    case 'holyStone':
      return holyStone(p);
  }
}
