// Public scripted travel. Instance and event gates stay with their own hosts.
// Keep the whitelist used by the admin atlas and by movement in one place.
import type { Player } from './player.ts';
import { enterShrine } from './skilltrials.ts';
import { held } from './questbook.ts';
import { remove } from './inventory.ts';

export const market = 910000000;
const markets = [
  100000100, 220000000, 211000100, 102000000, 230000000, 221000000, 200000000, 801000300, 240000000,
  250000000, 251000000, 600000000,
];
const magicSeed = 4031346;
type Cross = (p: Player, destination: number) => boolean;
interface Route {
  targets: readonly number[];
  cross: Cross;
}
const routes = new Map<string, Map<number, Route>>();
function gate(
  from: number,
  script: string,
  to: number | readonly number[],
  cross: Cross = (p, destination) => p.warp(destination, 'sp'),
) {
  let origins = routes.get(script);
  if (!origins) routes.set(script, (origins = new Map()));
  origins.set(from, { targets: typeof to === 'number' ? [to] : to, cross });
}
function refused(p: Player, text: string) {
  p.notice(text);
  return false;
}
const active = (p: Player, id: number) => p.c.quests[id] !== undefined;
function trial(id: number, after?: (p: Player) => void): Cross {
  return (p, to) => {
    if (!active(p, id))
      return refused(p, 'Start the quest ' + (p.data.quests.get(id)?.name ?? id) + ' first.');
    if (!p.warp(to, 'sp')) return false;
    after?.(p);
    return true;
  };
}
/** Pay only if the destination actually opened. Never consume a similar item by name. */
export function passage(p: Player, id: number, destination: number, arrival = 'sp') {
  const item = p.c.items.find((i) => i.slot > 0 && i.id === id);
  if (!item) return refused(p, 'Bring a ' + (p.data.names.Items[id] ?? id) + ' for the journey.');
  if (!p.warp(destination, arrival)) return false;
  remove(p.c, item, 1);
  p.stats();
  return true;
}

// Every stall room opens back onto the same lobby. Keep the origin on the character
// so it survives a change of room, channel or session. Never warp to an arbitrary flag.
for (const [i, id] of markets.entries())
  gate(id, 'market' + String(i + 1).padStart(2, '0'), market, (p) => {
    if (!p.warp(market, 'st00')) return false;
    p.c.flags.marketOrigin = id;
    return true;
  });
gate(market, 'market00', markets, (p) => {
  const origin = p.c.flags.marketOrigin;
  const id = origin && markets.includes(origin) && p.data.maps.has(origin) ? origin : markets[0]!;
  const arrival = p.data.maps.get(id)?.Portals.find((t) => t.Script?.startsWith('market'));
  if (!p.warp(id, arrival?.Label)) return false;
  delete p.c.flags.marketOrigin;
  return true;
});

gate(222020100, 'elevator', 222020200, (p, to) => p.warp(to, 'in00'));
gate(222020200, 'elevator', 222020100, (p, to) => p.warp(to, 'in00'));
gate(101010000, 'minar_elli', 240010100, (p, to) => passage(p, magicSeed, to, 'elli00'));
gate(240010100, 'minar_elli', 101010000, (p, to) => passage(p, magicSeed, to, 'minar00'));
gate(240010500, 'minar_job4', 240010501);
gate(230040410, 'Pianus', 230040420);
// Share the second forest among candidates earning their advancement trophies.
const forest: Cross = (p, to) =>
  p.warp(to + Number([6904, 6914, 6924, 6934].some((q) => active(p, q))), 'sp');
gate(240020100, 'gryphius', [240020101, 240020102], forest);
gate(240020400, 'mayong', [240020401, 240020402], forest);
gate(240040610, 'dragonNest', 240040611, (p, to) => {
  if (!active(p, 3706) || !held(p.c, 4001094))
    return refused(p, "Bring Nine Spirit's Egg for the Dragon Squad's Mission.");
  return p.warp(to, 'sp');
});
gate(100030000, 'q2073', 900000000, trial(2073));

// The chimney's doors and arrival labels pair with the matching doors back out.
gate(682000000, 'halloween_enter', 682000100, (p, to) => p.warp(to, 'st00'));
gate(682000100, 'halloween_Omni1', 682000200, (p, to) => p.warp(to, 'rmF00'));
gate(682000600, 'halloween_Omni6', 682000700);
gate(682000900, 'halloween_Omni9', 682000200, (p, to) => p.warp(to, 'rmW00'));
for (let i = 0; i < 3; i++)
  gate(682000800, 'halloween_Omni8' + (i + 1), 682000200, (p, to) => p.warp(to, 'rmL0' + i));

// Some clients have no Reactor archive. In that case an active quest may collect
// the egg or note on arrival. Do not hand out a second reward over a live reactor.
function findAtSite(item: number) {
  return (p: Player) => {
    if (
      held(p.c, item) ||
      [...p.field.reactors.list.values()].some((r) =>
        r.spawn.kind.actions.some((a) => a.kind === 'item' && a.item === item),
      )
    )
      return;
    const flag = 'collected' + item;
    if (p.c.flags[flag]) return;
    if (!p.give(item, 1)) return p.notice('Make room in your bag and re-enter this area.');
    p.c.flags[flag] = 1;
    p.notice('Found ' + p.data.names.Items[item] + '.');
  };
}
gate(105090700, 's4rush', 910500100, trial(6110));
gate(105090800, 's4berserk', 910500200, enterShrine);
gate(101030104, 's4hitman', 910200000, trial(6201));
gate(211040700, 's4iceeagle', 921100210, trial(6242, findAtSite(4001114)));
gate(211042300, 'Zakum05', 211042400);
gate(211042200, 's4firehawk', 921100200, trial(6240, findAtSite(4001113)));
gate(240010700, 's4nest', 924000100, (p, to) => {
  const bird = active(p, 6241) ? 9300089 : active(p, 6243) ? 9300090 : undefined;
  const egg = bird === 9300089 ? 4001113 : 4001114;
  if (!bird || !held(p.c, egg)) return refused(p, 'Bring your egg on the Phoenix or Frostprey quest.');
  if (!p.warp(to, 'sp')) return false;
  if (
    [...p.field.reactors.list.values()].some((r) =>
      r.spawn.kind.actions.some((a) => a.kind === 'mob' && a.mob === bird),
    )
  )
    p.notice('Drop your egg at the nest.');
  else if (
    ![...p.field.mobs.values()].some((m) => m.spawn.MapleId === bird) &&
    p.ready('hatch' + bird, 30000)
  )
    p.field.summon(bird, { x: 80, y: 100 }, 0);
  return true;
});
gate(220010001, 's4tornado_enter', 922020200, (p, to) => {
  // The starting NPC is inside this room.
  if (
    p.c.job !== 412 ||
    !(held(p.c, 4001110) || active(p, 6230) || active(p, 6231) || p.c.completed[6230] !== undefined)
  )
    return refused(p, 'A Night Lord must bring ' + p.data.names.Items[4001110] + '.');
  return p.warp(to, 'sp');
});
gate(230040300, 's4resurrection', 923000100, trial(6132, findAtSite(4161017)));
gate(220070400, 's4resur_enter', 922020000, trial(6134));
gate(922020000, 's4resur_out', 220070400, (p, to) => {
  if (active(p, 6134)) findAtSite(4031448)(p);
  return p.warp(to, 'pt00');
});

export function scriptedDestinations(mapId: number, script: string): readonly number[] {
  return routes.get(script)?.get(mapId)?.targets ?? [];
}

export const publicRoutes: Record<string, (p: Player) => boolean> = Object.fromEntries(
  [...routes].map(([script, origins]) => [
    script,
    (p: Player) => {
      const route = origins.get(p.c.map);
      if (!route || p.instance || p.inTransit || !p.c.hp) return false;
      return route.cross(p, route.targets[0]!);
    },
  ]),
);
