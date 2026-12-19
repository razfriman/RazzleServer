import { confirm, choose, say, type Script } from '../scripts/dialogue.ts';
import { Writer } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';
import { Kerning } from './instance.ts';
import type { Player } from './player.ts';

const routes = new Map<number, [number, number, number]>([
  [101000300, [101000301, 200090010, 200000100]],
  [200000111, [200000112, 200090000, 101000300]],
  [200000121, [200000122, 200090100, 220000100]],
  [220000110, [220000111, 200090110, 200000100]],
]);
const interval = 600000;
export function boatStatus(p: Player) {
  if (p.field.info.HasShip)
    p.send(new Writer(Out.Boat).u8(p.channel.now() % interval < 300000 ? 2 : 6).u8(1));
}
export function tickTravel(p: Player, now: number) {
  const trip = p.inTransit;
  if (!trip) return;
  if (now >= trip.arrival) {
    p.inTransit = undefined;
    p.warp(trip.destination);
  } else if (now >= trip.departure && p.c.map !== trip.ship) {
    p.warp(trip.ship);
    p.send(new Writer(Out.Boat).i16(6));
    p.send(new Writer(Out.MapClock).u8(2).i32(Math.ceil((trip.arrival - now) / 1000)));
  }
}
export function recoverTrip(map: number) {
  for (const [station, [waiting, ship]] of routes)
    if (map === waiting || map === ship || map === ship + 1) return station;
  return map;
}
export function specialNpc(p: Player, key: string): Script | undefined {
  switch (key) {
    case 'Zakum06':
      return function* () {
        if (p.c.level < 50) {
          yield say('Reach level 50 before challenging Zakum.');
          return;
        }
        if (yield confirm('Strike the altar? Three strikes awaken Zakum.')) {
          if (!p.field.event.activate(p, 0, 0)) yield say('The altar is unavailable.');
        }
      };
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
        const i = yield choose('Where are you going?', ['Ellinia', 'Ludibrium']);
        p.warp(i ? 200000121 : 200000111);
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
        const route = routes.get(p.c.map);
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
          p.send(new Writer(Out.MapClock).u8(2).i32(Math.ceil((departure - now) / 1000)));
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
