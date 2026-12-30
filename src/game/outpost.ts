// A small original route for clients that ship the courier quests and
// desert creatures without a destination. Never shadow an installed map.
import type { MapInfo, MobInfo, NpcInfo, Portal } from './data.ts';

export const outpost = 260000000;
const perion = 102000000;
const fields = [
  { title: 'Sunwell Caravan', mobs: [] },
  { title: 'Rabbit Run', mobs: [2100100, 2100101] },
  { title: 'Saltwind Terrace', mobs: [2110300, 2110301] },
  { title: 'The Copper Steps', mobs: [3100101, 3110301] },
  { title: 'The Sleeping Colossus', mobs: [4230600] },
];
function gate(
  Id: number,
  Label: string,
  X: number,
  DestinationMapId: number,
  DestinationLabel: string,
  Y = 100,
): Portal {
  return { Id, Label, Type: Id ? 2 : 0, Position: { X, Y }, DestinationMapId, DestinationLabel };
}
export function addOutpost(
  maps: Map<number, MapInfo>,
  npcs: Map<number, NpcInfo>,
  mobs: Map<number, MobInfo>,
  names: Record<number, string>,
) {
  const town = maps.get(perion);
  if (
    !town ||
    !npcs.has(2101002) ||
    !town.Npcs.some((n) => n.MapleId === 1022002) ||
    fields.some((s, i) => maps.has(outpost + i) || s.mobs.some((n) => !mobs.has(n)))
  )
    return;
  town.Portals.push(
    gate(Math.max(0, ...town.Portals.map((p) => p.Id ?? 0)) + 1, 'caravan', 685, outpost, 'west', 249),
  );
  for (const [i, f] of fields.entries()) {
    const id = outpost + i;
    const portals = [
      gate(0, 'sp', -550, 999999999, ''),
      gate(1, 'west', -580, i ? id - 1 : perion, i ? 'east' : 'caravan'),
    ];
    if (i + 1 < fields.length) portals.push(gate(2, 'east', 580, id + 1, 'west'));
    else portals.push(gate(2, 'home', 580, outpost, 'sp'));
    const lines = [
      [-710, 100, 710],
      [-475, 0, -160],
      [160, 0, 475],
      [-190, -95, 190],
    ];
    const map: MapInfo = {
      IsTown: i === 0,
      ReturnMapId: outpost,
      Portals: portals,
      Seats: [],
      Footholds: lines.map(([X, Y, right], j) => ({
        Id: j + 1,
        Line: { Start: { X, Y }, End: { X: right, Y } },
      })),
      Npcs: i
        ? []
        : [
            {
              MapleId: 2101002,
              Position: { X: 0, Y: 100 },
              Foothold: 1,
              MinimumClickX: -50,
              MaximumClickX: 50,
            },
          ],
      SpawnPoints: [],
    };
    if (i)
      for (const [n, l] of lines.entries()) {
        const [a, y, b] = n ? (l as [number, number, number]) : ([-290, 100, 290] as const);
        const count = i === 4 ? 1 : n ? 2 : 5;
        for (let j = 1; j <= count; j++)
          map.SpawnPoints.push({
            MapleId: f.mobs[(n + j) % f.mobs.length]!,
            Position: { X: Math.round(a + ((b - a) * j) / (count + 1)), Y: y },
            MinimumClickX: a,
            MaximumClickX: b,
            Foothold: n + 1,
          });
      }
    maps.set(id, map);
    names[id] = 'Saltwind Pass · ' + f.title;
  }
}
