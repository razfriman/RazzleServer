import type { MapInfo, NpcInfo } from './data.ts';

// Quest actors present in the supplied NPC data but missing from the v55 maps.
// Each position lies on a floor near a normal arrival point. Prefer any native
// placement when loading a different archive, including one on a different map.
const sites: readonly [npc: number, map: number, x: number, y: number][] = [
  [2050020, 221030600, 565, 446], // Boswell Field VI
  [2091004, 250010503, 100, -447], // Goblin Forest 1
  [2081008, 240040611, -81, -16], // Nine Spirit's Nest
  [9250052, 103000000, 510, -54], // Seasonal news
  [9201040, 103000000, 570, 156], // Kerning City
  [1022101, 209000000, 93, 154], // Happyville
  [9201093, 600000000, 3780, 485],
  [9201091, 600000000, 4008, 501],
  [9201080, 682000100, -100, 122], // Haunted House foyer
  [9201076, 682000100, 110, 122],
  [9201078, 682000800, 0, 8], // Library
  [9201077, 682000900, -180, 1459], // Toy Workshop
];

export function restoreQuestNpcs(maps: Map<number, MapInfo>, npcs: Map<number, NpcInfo>) {
  const placed = new Set<number>();
  for (const m of maps.values()) for (const n of m.Npcs) placed.add(n.MapleId);
  for (const [id, map, x, y] of sites) {
    if (placed.has(id) || !npcs.has(id)) continue;
    const m = maps.get(map);
    const floor = m?.Footholds.find(({ Line: { Start, End } }) => {
      const a = Start.X ?? 0,
        b = End.X ?? 0;
      if (a >= b || x < a || x > b) return false;
      return Math.abs((Start.Y ?? 0) + (((End.Y ?? 0) - (Start.Y ?? 0)) * (x - a)) / (b - a) - y) < 2;
    });
    if (m && floor)
      m.Npcs.push({
        MapleId: id,
        Position: { X: x, Y: y },
        Foothold: floor.Id,
        MinimumClickX: x - 50,
        MaximumClickX: x + 50,
      });
  }
}
