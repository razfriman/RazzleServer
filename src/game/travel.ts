import { confirm, choose, say, type Script } from '../scripts/dialogue.ts';
import { challengeHome, skillChallenge } from './skilltrials.ts';
import { passage } from './routes.ts';
import { Kerning } from './instance.ts';
import type { Player } from './player.ts';

export const stationStops = [
  ['Ellinia', 200000111],
  ['Ludibrium', 200000121],
  ['Leafre', 200000131],
  ['Mu Lung · crane', 200000141],
  ['Happyville · winter shuttle', 209000000],
] as const;

export const shipRoutes = new Map<number, [number, number, number]>([
  [101000300, [101000301, 200090010, 200000100]],
  [200000111, [200000112, 200090000, 101000300]],
  [200000121, [200000122, 200090100, 220000100]],
  [220000110, [220000111, 200090110, 200000100]],
  [200000131, [200000132, 200090200, 240000100]],
  [240000110, [240000111, 200090210, 200000100]],
]);
const interval = 600000;
/** Ships stand at the dock for the first half of every interval, while passengers board. */
export const docked = (now: number) => now % interval < 300000;
export function tickTravel(p: Player, now: number) {
  const trip = p.inTransit;
  if (!trip) return;
  if (now >= trip.arrival) {
    p.inTransit = undefined;
    p.warp(trip.destination);
  } else if (now >= trip.departure && p.c.map !== trip.ship) {
    p.warp(trip.ship);
    p.send({ type: 'clock', seconds: Math.ceil((trip.arrival - now) / 1000) });
  }
}
export function recoverTrip(map: number) {
  for (const [station, [waiting, ship]] of shipRoutes)
    if (map === waiting || map === ship || map === ship + 1) return station;
  return challengeHome(map) ?? map;
}
function unlockedThanatos(p: Player) {
  return (
    (p.c.quests[6225] !== undefined && p.c.completed[6226] !== undefined) ||
    (p.c.quests[6315] !== undefined && p.c.completed[6316] !== undefined)
  );
}

export function specialNpc(p: Player, key: string): Script | undefined {
  const challenge = skillChallenge(p, key);
  if (challenge) return challenge;
  switch (key) {
    case 'go_xmas06':
      return function* () {
        if (yield confirm('Take the winter shuttle to Happyville?')) p.warp(209000000);
      };
    case 'wxmasA':
    case 'wxmasB':
      return function* () {
        const to =
          key === 'wxmasA'
            ? p.c.map === 209000000
              ? 209080000
              : 209000000
            : p.c.map === 209080000
              ? 209080100
              : 209080000;
        if (yield confirm('Ride to ' + (p.data.names.Maps[to] ?? 'the snow field') + '?')) p.warp(to);
      };
    case 'go_tree1':
    case 'go_tree2':
    case 'go_tree3':
      return function* () {
        const first = 209000001 + 5 * (Number(key.at(-1)) - 1);
        const maps = Array.from({ length: 5 }, (_, i) => first + i).filter((id) => p.data.maps.has(id));
        if (!maps.length) return;
        const i = yield choose(
          'Which Christmas tree would you like to visit?',
          maps.map((id) => 'Tree ' + (id - 209000000)),
        );
        p.warp(maps[i]!);
      };
    case 'job4_item':
      return function* () {
        if (
          !(yield confirm(
            'Buy a Magic Seed for 30,000 mesos? The shortcut between Leafre and Ellinia uses one per crossing.',
          ))
        )
          return;
        if (p.c.meso < 30000) return void (yield say('Bring 30,000 mesos.'));
        if (!p.give(4031346, 1)) return void (yield say('Make room in the Etc. tab.'));
        p.money(-30000);
        yield say(
          'Use it at the portal in Minar Forest’s West Border or the Field Up North of Ellinia.',
        );
      };
    case 's4snipe':
      if (p.c.quests[6108] !== undefined)
        return function* () {
          if (
            (yield confirm('Enter the other world to train against Junior Balrogs?')) &&
            p.c.quests[6108] !== undefined
          )
            p.warp(910500000);
        };
      return;
    case 'rogue':
      if (p.c.quests[6141] !== undefined)
        return function* () {
          if (
            (yield confirm('Enter the practice field to face the disciples?')) &&
            p.c.quests[6141] !== undefined
          )
            p.warp(910300000);
        };
      return;
    case 's4common2':
      if (p.c.quests[6301] !== undefined)
        return function* () {
          if (
            (yield confirm('Open the Warped Dimension with one Miniature Pianus?')) &&
            p.c.quests[6301] !== undefined
          )
            passage(p, 4000175, 923000000);
        };
      return;
    case 's4efreet':
      if (unlockedThanatos(p))
        return function* () {
          if (
            (yield confirm('Use the recovered key to enter the Room of Thanatos?')) &&
            unlockedThanatos(p)
          )
            p.warp(922020100);
        };
      return;
    case 'party1_enter':
      return function* () {
        if (
          yield confirm(
            'Enter the Kerning party quest? Bring four players from level 21 through 30. The leader must start.',
          )
        ) {
          if (!Kerning.start(p)) yield say('All four living party members must be here and ready.');
        }
      };
    case 'party1_play':
      return function* () {
        if (p.instance instanceof Kerning) {
          const text = p.instance.check(p);
          if (text) yield say(text);
        }
      };
    case 'party1_out':
      return function* () {
        if (p.instance) {
          if (yield confirm('End this run for the whole party?')) p.instance?.cancel();
        } else p.warp(103000000);
      };
    case 'getAboard':
      return function* () {
        const open = stationStops.filter(([, id]) => p.data.maps.has(id));
        if (!open.length) return;
        const i = yield choose(
          'Where are you going?',
          open.map(([name]) => name),
        );
        p.warp(open[i]![1]);
      };
    case 'sell_ticket':
      return function* () {
        if (p.c.flags.ticket) yield say('Present your ticket at the platform.');
        else if (yield confirm('A single passage costs 1000 mesos. Buy a ticket?')) {
          if (p.money(-1000)) {
            p.c.flags.ticket = 1;
            yield say('Your ticket is ready. Speak to the boarding agent.');
          } else yield say('You need 1000 mesos.');
        }
      };
    case 'get_ticket':
      return function* () {
        const route = shipRoutes.get(p.c.map);
        if (!route || !p.c.flags.ticket) {
          yield say('Bring a ticket from the station counter.');
          return;
        }
        const [waiting, ship, destination] = route;
        const now = p.channel.now(),
          departure = now - (now % interval) + 300000;
        if (now >= departure) {
          yield say('Boarding opens at the next ten-minute mark.');
          return;
        }
        if (p.warp(waiting)) {
          p.c.flags.ticket = 0;
          p.inTransit = { departure, arrival: departure + 300000, ship, destination };
          p.send({ type: 'clock', seconds: Math.ceil((departure - now) / 1000) });
        }
      };
    case 'goOutWaitingRoom':
      return function* () {
        if (
          p.inTransit &&
          p.channel.now() < p.inTransit.departure &&
          (yield confirm('Leave the waiting room and refund your ticket?'))
        ) {
          if (p.inTransit && p.channel.now() < p.inTransit.departure) {
            p.inTransit = undefined;
            p.c.flags.ticket = 1;
            p.warp(recoverTrip(p.c.map));
          }
        }
      };
  }
}
