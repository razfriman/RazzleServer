// Original side trips for towns lacking a local activity. Only the next
// stop can advance the route. A full bag leaves the last stamp unclaimed.
import type { Player } from '../game/player.ts';
import { confirm, say, type Script } from './dialogue.ts';
import { exchange } from './exchange.ts';

interface Walk {
  title: string;
  reward: number;
  count: number;
  stops: [number, string, string][];
}
const walks: Walk[] = [
  {
    title: 'Island postmarks',
    reward: 2030000,
    count: 3,
    stops: [
      [
        1002003,
        'Lith Harbor',
        'I found a postcard with a torn corner. Someone drew a cave on the back.',
      ],
      [1040001, 'Perion Dungeon Entrance', 'See the little palm tree? This was posted from a beach.'],
      [1081101, 'Florina Beach', 'The postmark belongs to my twin. Look along the shore.'],
      [1081102, 'Florina Beach', 'This was our first postcard home. Let me give you a way home too.'],
    ],
  },
  {
    title: 'The missing minute',
    reward: 2020012,
    count: 5,
    stops: [
      [
        2040046,
        'Ludibrium',
        'The clock skipped a minute again. There is a maintenance log in a house nearby.',
      ],
      [
        2040031,
        'Chloe’s House',
        'The minute hand is caught on a thread of light. Find the light at the tower entrance.',
      ],
      [2040030, 'Eos Tower Entrance', 'I saw that thread unwind all the way down the tower.'],
      [
        9201082,
        'Omega Sector',
        'That missing minute was wound around my spindle. The clock should run on time now.',
      ],
    ],
  },
  {
    title: 'The two shadows',
    reward: 2000005,
    count: 5,
    stops: [
      [
        9201094,
        'New Leaf City',
        'Find three inscriptions below the city. Start where a shadow is shortest.',
      ],
      [9201071, 'Fire Chamber', 'The sun casts one shadow. Look for the other in the ice.'],
      [9201072, 'Ice Chamber', 'Two shadows meet where there is no light.'],
      [9201073, 'Enigma Chamber', 'The stones turn together. A small brass lock clicks open.'],
    ],
  },
  {
    title: 'A lantern for the lost',
    reward: 2020014,
    count: 3,
    stops: [
      [
        9201028,
        'Kerning City',
        'Will you take this lantern to the quiet ground beside the haunted house?',
      ],
      [
        9201084,
        'Hollowed Ground',
        'The lantern burns blue. A second flame flickers to life beside it, then both go out.',
      ],
    ],
  },
  {
    title: 'The lucky coin',
    reward: 2000004,
    count: 10,
    stops: [
      [
        1052012,
        'Kerning City',
        'A coin from across the sea arrived in the wrong pocket. Can you find its owner?',
      ],
      [9120010, 'Showa Street Market', 'I recognize that little notch. Ask the other merchants.'],
      [9120023, 'Showa Street Market', 'My lucky coin! I was afraid I would never see it again.'],
    ],
  },
];
const stops = new Map<number, { walk: Walk; index: number }>();
for (const walk of walks) walk.stops.forEach(([id], index) => stops.set(id, { walk, index }));
export function excursion(p: Player, id: number): Script | undefined {
  const stop = stops.get(id);
  if (stop)
    return function* (ctx) {
      const { walk: w, index: i } = stop;
      const key = 'walk_' + w.stops[0]![0];
      const at = ctx.flag(key);
      const hint = (n: number) => {
        const [who, location] = w.stops[n]!;
        return 'Next stop — ' + p.data.names.Npcs[who] + ' in ' + location + '.';
      };
      const heading = w.title + ' · ';
      if (at >= w.stops.length)
        return void (yield say(heading + 'You already collected the reward. Thank you!'));
      if (at !== i) return void (yield say(heading + hint(at)));
      const line = w.stops[i]![2];
      const last = i + 1 === w.stops.length;
      if (
        !(yield confirm(
          heading +
            line +
            ' ' +
            (last
              ? 'Collect ' + w.count + ' ' + p.data.names.Items[w.reward] + '?'
              : 'Record this stop?'),
        ))
      )
        return;
      if (ctx.flag(key) !== i) return;
      if (last && !p.give(w.reward, w.count))
        return void (yield say('Make room in your Use bag and try again.'));
      ctx.setFlag(key, i + 1);
      yield say(last ? 'Your reward is in your bag.' : hint(i + 1));
    };
  if (id === 9300010)
    return function* (ctx) {
      const day = Math.floor(p.channel.now() / 86400000) + 1;
      if (ctx.flag('shellDay') >= day)
        return void (yield say('I have enough shells for today. Try again tomorrow.'));
      if (
        !(yield confirm(
          'Bring 15 Blue Snail Shells for 10 White Potions. One delivery per day. Trade now?',
        ))
      )
        return;
      if (!exchange(p, [[4000000, 15]], [[2000002, 10]]))
        return void (yield say('Check your shells and your Use bag.'));
      ctx.setFlag('shellDay', day);
      yield say('Ten potions for the road. Come back after midnight UTC!');
    };
  if (id === 9000017)
    return function* () {
      const ev = p.channel.events;
      if (!ev.spec || ev.phase !== 'open')
        return void (yield say(
          ev.spec ? ev.spec.title + ' is in progress.' : 'No event is taking entries on this channel.',
        ));
      const serial = ev.serial;
      if (
        (yield confirm('Join ' + ev.spec.title + ' on this channel?')) &&
        serial === ev.serial &&
        !p.instance &&
        !p.inTransit
      ) {
        const error = ev.join(p);
        if (error) yield say(error);
      }
    };
  if (id === 9000015)
    return function* () {
      yield say(
        'Strike the treasure boxes and pick up a Treasure Scroll. Hold on to it until the hunt ends to qualify for a prize.',
      );
    };
  if (id === 9201042)
    return function* (ctx) {
      const pair = p.store.couple(p.c.id);
      if (!pair?.married)
        return void (yield say(
          'Visit the wedding desk to plan a ceremony. Come back after both of you have said your vows.',
        ));
      if (ctx.flag('weddingGift'))
        return void (yield say(
          'Visit Amos with your spouse to reach the couples’ vault after the Amorian Challenge.',
        ));
      if (!(yield confirm('Would you like a box of five Amorian Rice Cookies to celebrate?'))) return;
      if (p.store.couple(p.c.id)?.id !== pair.id) return;
      if (!ctx.give(2022180, 5)) return void (yield say('Please clear a slot in your Use bag.'));
      ctx.setFlag('weddingGift', 1);
      yield say('Congratulations! Visit Amos together to earn a trip to the couples’ vault.');
    };
}
