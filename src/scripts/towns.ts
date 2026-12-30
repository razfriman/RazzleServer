// Town NPCs whose client data names no script of their own: taxis, cranes,
// subway gates, the Eos Tower rocks, salons and the guild office. Routes and
// fares follow the game of the v55 client's day; the wording is our own.
import { choose, confirm, say, type Script } from './dialogue.ts';
import type { Player } from '../game/player.ts';
import { remove } from '../game/inventory.ts';
import { guildRules } from '../game/guilds.ts';

const eosScroll = 4001020;
const tour = 'worldTourFrom';

function mapName(p: Player, map: number) {
  return p.data.names.Maps[map]?.split(' - ').pop() ?? String(map);
}

/** Ride to one map, paying a fare first when there is one. */
function* ride(p: Player, map: number, fare = 0, text?: string): ReturnType<Script> {
  const where = mapName(p, map);
  const fee = fare ? ` for ${fare.toLocaleString('en-US')} mesos` : '';
  if (!(yield confirm(text ?? `Shall I take you to ${where}${fee}?`))) return;
  if (fare && !p.money(-fare)) {
    yield say(`The fare is ${fare.toLocaleString('en-US')} mesos.`);
    return;
  }
  if (!p.warp(map)) yield say('That route is closed today.');
}

/** Choose one of several rides. */
function* routes(p: Player, text: string, list: [map: number, fare: number][]): ReturnType<Script> {
  const open = list.filter(([map]) => p.data.maps.has(map));
  if (!open.length) {
    yield say('No route runs from here today.');
    return;
  }
  const pick =
    open.length === 1
      ? 0
      : yield choose(
          text,
          open.map(
            ([map, fare]) => mapName(p, map) + (fare ? ` (${fare.toLocaleString('en-US')} mesos)` : ''),
          ),
        );
  const [map, fare] = open[pick]!;
  yield* ride(p, map, fare);
}

/** Use one Eos Rock Scroll to move between the tower's rocks. */
function eosRock(p: Player, floors: number[]): Script {
  return function* () {
    const pick =
      floors.length === 1
        ? 0
        : yield choose(
            'The rock hums. Which rock will you travel to?',
            floors.map((m) => mapName(p, m)),
          );
    const map = floors[pick]!;
    if (!(yield confirm(`Use an Eos Rock Scroll to travel to ${mapName(p, map)}?`))) return;
    const copy = structuredClone(p.c);
    const scroll = copy.items.find((i) => i.id === eosScroll && i.slot > 0);
    if (!scroll) {
      yield say('You need an Eos Rock Scroll. They are sold on the tower floors.');
      return;
    }
    remove(copy, scroll, 1);
    p.store.save(copy);
    Object.assign(p.c, copy);
    p.stats();
    p.warp(map);
  };
}

// ---- Salons and lenses ----
const male = (id: number, kind: 'face' | 'hair') =>
  (kind === 'face' ? [20, 23, 25] : [30, 33, 35]).includes(Math.floor(id / 1000));
const female = (id: number, kind: 'face' | 'hair') =>
  (kind === 'face' ? [21, 24, 26] : [31, 34, 36]).includes(Math.floor(id / 1000));
const faceColor = (id: number) => Math.floor(id / 100) % 10;
const faceBase = (id: number) => id - faceColor(id) * 100;
const hairColor = (id: number) => id % 10;
const hairBase = (id: number) => id - hairColor(id);
const colours = ['Black', 'Red', 'Orange', 'Blonde', 'Green', 'Blue', 'Purple', 'Brown'];
const lenses = ['Black', 'Blue', 'Red', 'Green', 'Hazel', 'Sapphire', 'Violet', 'Amethyst', 'Gray'];

type Makeover = 'hair' | 'dye' | 'face' | 'lens' | 'skin';
/** Everything the client can draw for this character: new style, same colour. */
export function makeoverOptions(p: Player, kind: Makeover): number[] {
  const { Faces, Hairs } = p.data.looks;
  const mine = (id: number, k: 'face' | 'hair') => (p.c.gender ? female(id, k) : male(id, k));
  if (kind === 'skin') return p.data.styles.Skins.filter((s) => s !== p.c.skin);
  if (kind === 'face' || kind === 'lens') {
    const faces = new Set(Faces);
    if (kind === 'lens')
      return lenses
        .map((_, c) => faceBase(p.c.face) + c * 100)
        .filter((id) => faces.has(id) && id !== p.c.face);
    const colour = faceColor(p.c.face);
    return Faces.filter((id) => faceColor(id) === 0 && mine(id, 'face'))
      .map((id) => (faces.has(id + colour * 100) ? id + colour * 100 : id))
      .filter((id) => faceBase(id) !== faceBase(p.c.face));
  }
  const hairs = new Set(Hairs);
  if (kind === 'dye')
    return colours
      .map((_, c) => hairBase(p.c.hair) + c)
      .filter((id) => hairs.has(id) && id !== p.c.hair);
  const colour = hairColor(p.c.hair);
  return Hairs.filter((id) => hairColor(id) === 0 && mine(id, 'hair'))
    .map((id) => (hairs.has(id + colour) ? id + colour : id))
    .filter((id) => hairBase(id) !== hairBase(p.c.hair));
}

function label(kind: Makeover, id: number, n: number) {
  if (kind === 'dye') return colours[hairColor(id)] ?? 'Colour ' + n;
  if (kind === 'lens') return lenses[faceColor(id)] ?? 'Colour ' + n;
  if (kind === 'skin')
    return (
      ['Light', 'Tanned', 'Dark', 'Pale', 'Blue', 'Green', '', '', '', 'Ashen', 'Pink', 'Brown'][id] ||
      'Tone ' + id
    );
  return `Style ${n + 1}`;
}

/** A salon: VIP lets you choose; regular picks one at random. */
export function salon(p: Player, kind: Makeover, vip: boolean): Script {
  const fee = vip ? 10000 : 3000;
  const noun = { hair: 'haircut', dye: 'hair dye', face: 'face', lens: 'lens', skin: 'skin care' }[kind];
  return function* () {
    const options = makeoverOptions(p, kind);
    if (!options.length) {
      yield say('I have nothing new to offer you today.');
      return;
    }
    let id: number;
    if (vip) {
      id =
        options[
          yield choose(
            `Choose your new ${noun} for ${fee.toLocaleString('en-US')} mesos.`,
            options.map((o, i) => label(kind, o, i)),
          )
        ]!;
      if (!(yield confirm(`Is this the one? It costs ${fee.toLocaleString('en-US')} mesos.`))) return;
    } else {
      if (
        !(yield confirm(
          `A ${noun} for ${fee.toLocaleString('en-US')} mesos? I'll choose a look for you.`,
        ))
      )
        return;
      id = options[Math.floor(p.channel.random() * options.length)]!;
    }
    if (!p.money(-fee)) {
      yield say(`You need ${fee.toLocaleString('en-US')} mesos.`);
      return;
    }
    if (kind === 'skin') p.c.skin = id;
    else if (kind === 'face' || kind === 'lens') p.c.face = id;
    else p.c.hair = id;
    p.store.save(p.c);
    yield say('All done. What do you think?');
  };
}

/**
 * A salon named by its client script, such as hair_henesys1: the first of a
 * town's stylists lets you choose, the others pick for you.
 */
export function salonFor(p: Player, key: string): Script {
  const [, kind, n] = /^(skin|face|hair|lens)_[a-z]+(\d)$/.exec(key)!;
  const vip = n === '1' || kind === 'skin';
  if (kind !== 'hair' || !vip) return salon(p, kind as Makeover, vip);
  return function* (ctx) {
    const pick = yield choose('Welcome to the salon! What would you like?', [
      'A new haircut',
      'A new hair colour',
    ]);
    yield* salon(p, pick ? 'dye' : 'hair', true)(ctx);
  };
}

// ---- The town NPCs ----
type Maker = (p: Player) => Script;
const towns = new Map<number, Maker>([
  // Duey opens the same inbox as the Adventure menu.
  [
    9010009,
    (p) =>
      function* () {
        p.send({ type: 'mailbox' });
      },
  ],
  // Spinel's World Tour runs from Victoria and Ossyria to Zipangu and back.
  [
    9000020,
    (p) =>
      function* () {
        if (Math.floor(p.c.map / 1e6) === 800 || Math.floor(p.c.map / 1e6) === 801) {
          const back = p.c.flags[tour] || 100000000;
          const pick = yield choose('Ready to head home from your tour?', [
            `Back to ${mapName(p, back)}`,
            `On to ${mapName(p, 801000000)}`,
          ]);
          if (pick === 1) yield* ride(p, 801000000);
          else if (yield confirm(`Return to ${mapName(p, back)}?`)) {
            delete p.c.flags[tour];
            p.warp(back);
          }
          return;
        }
        if (!(yield confirm('Take the World Tour to Zipangu for 1,500 mesos? Mind the monsters there.')))
          return;
        if (!p.money(-1500)) {
          yield say('The tour costs 1,500 mesos.');
          return;
        }
        p.c.flags[tour] = p.c.map;
        p.warp(800000000);
      },
  ],
  // The Kerning City and New Leaf City subway.
  [
    9201057,
    (p) =>
      function* () {
        if (p.c.map === 103000100)
          yield* ride(p, 600010001, 5000, 'Ride the subway to New Leaf City for 5,000 mesos?');
        else yield* ride(p, 103000100, 5000, 'Ride the subway back to Kerning City for 5,000 mesos?');
      },
  ],
  [
    9201068,
    (p) => () => ride(p, 103000100, 5000, 'Ride the subway back to Kerning City for 5,000 mesos?'),
  ],
  [
    9201056,
    (p) => () =>
      p.c.map === 600000000
        ? ride(p, 682000000, 0, 'Shall I drive you to the Haunted House in the Phantom Forest?')
        : ride(p, 600000000, 0, 'Back to New Leaf City?'),
  ],
  // Hak the crane flies between Orbis, Mu Lung and Herb Town.
  [
    2090005,
    (p) => () => {
      const region = Math.floor(p.c.map / 1e6);
      if (region === 200) return routes(p, 'Where shall I fly?', [[250000100, 1500]]);
      if (region === 251) return routes(p, 'Where shall I fly?', [[250000100, 500]]);
      return routes(p, 'Where shall I fly?', [
        [200000100, 1500],
        [251000000, 500],
      ]);
    },
  ],
  // The dolphins of Aqua Road.
  [2060009, (p) => () => ride(p, 251000100, 0, 'Hop on! Shall I swim you to Herb Town?')],
  [2093004, (p) => () => ride(p, 230000000, 0, 'Hop on! Shall I swim you to the Aquarium?')],
  // Showa Town.
  [
    9120003,
    (p) => () =>
      ride(
        p,
        p.c.gender ? 801000200 : 801000100,
        0,
        'You look tired. Would you like a soak in the bath house?',
      ),
  ],
  [
    9120015,
    (p) => () =>
      routes(p, 'Where are you headed?', [
        [800000000, 0],
        [801040000, 0],
      ]),
  ],
  [9120200, (p) => () => ride(p, 801000000, 0, 'Back to Showa Town?')],
  [9120201, (p) => () => ride(p, 801040100, 0, 'The boss waits ahead. Are you ready?')],
  [9120202, (p) => () => ride(p, 801040004, 0, 'Leave for the Armory?')],
  [9120203, (p) => () => ride(p, 801000000, 0, 'Back to Showa Town?')],
  // The Eos Tower rocks, top to bottom.
  [2040024, (p) => eosRock(p, [221022900])],
  [2040025, (p) => eosRock(p, [221024400, 221021700])],
  [2040026, (p) => eosRock(p, [221022900, 221020000])],
  [2040027, (p) => eosRock(p, [221021700])],
  // The guild office in Orbis.
  [
    2010007,
    () =>
      function* () {
        yield say(
          `I register guilds. Found one from the Guild window (G) for ${guildRules.createCost.toLocaleString('en-US')} mesos at level ${guildRules.minLevel} or higher; a guild master can raise its capacity there too.`,
        );
      },
  ],
  [
    2010008,
    () =>
      function* () {
        yield say('A guild master can design the guild emblem from the Guild window (G).');
      },
  ],
  // New Leaf City's salon.
  [9201063, (p) => salon(p, 'hair', false)],
  [9201064, (p) => salon(p, 'hair', true)],
  [9201065, (p) => salon(p, 'skin', true)],
  [9201069, (p) => salon(p, 'face', true)],
  [9201070, (p) => salon(p, 'face', false)],
  [9201061, (p) => salon(p, 'lens', false)],
  [9201062, (p) => salon(p, 'lens', true)],
  // Eye doctors in Henesys, Orbis, Ludibrium and Amoria.
  [9200100, (p) => salon(p, 'lens', true)],
  [9200101, (p) => salon(p, 'lens', true)],
  [9200102, (p) => salon(p, 'lens', true)],
  [9201017, (p) => salon(p, 'lens', true)],
]);

// Wanted posters in the dungeon name their monster.
for (const id of [1063003, 1063004, 1063005, 1063007, 1063008, 1063009])
  towns.set(
    id,
    (p) =>
      function* () {
        const name = p.data.names.Npcs[id]?.replace(/^Wanted\s*:\s*/, '') ?? 'a monster';
        yield say(`WANTED: ${name}. It has been seen nearby. Hunters, beware.`);
      },
  );

/** The Maple TV screens around town. */
const mapleTv = (p: Player, id: number) => /Maple TV$/.test(p.data.names.Npcs[id] ?? '');

export function townNpc(p: Player, id: number): Script | undefined {
  if (id === 2010008 && p.c.map === 200000301 && p.c.quests[6230] !== undefined && !p.c.flags.marble)
    return function* () {
      if (
        !(yield confirm('Collect the Maple Marble from the guild office?')) ||
        p.c.flags.marble ||
        p.c.quests[6230] === undefined
      )
        return;
      if (!p.give(4031456, 1)) return void (yield say('Make room in the Etc. tab.'));
      p.c.flags.marble = 1;
      yield say('Bring the marble to the thief on the hidden balcony.');
    };
  const make = towns.get(id);
  if (make) return make(p);
  if (mapleTv(p, id))
    return function* () {
      yield say('Maple TV is showing the news from around Maple World.');
    };
  return undefined;
}
