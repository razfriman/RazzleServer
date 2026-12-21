// The terrain of a map, read from the game data once and shared by everyone on it.
import type { Line } from './messages.ts';
import type { Wall } from '../client/physics.ts';
import { point, type MapInfo } from '../game/data.ts';
export { landing, linesAt, Motion, physics, surface, TICKS, type Wall } from '../client/physics.ts';

const terrains = new WeakMap<MapInfo, Line[]>();
/** The walkable lines of a map. */
export function terrain(info: MapInfo) {
  let lines = terrains.get(info);
  if (lines) return lines;
  terrains.set(info, (lines = []));
  for (const { Id, Line } of info.Footholds) {
    const a = point(Line.Start),
      b = point(Line.End);
    if (a.x < b.x) lines.push({ ...a, x2: b.x, y2: b.y, id: Id });
  }
  return lines;
}
const sides = new WeakMap<MapInfo, Wall[]>();
/** Vertical footholds act as walls. */
export function walls(info: MapInfo) {
  let out = sides.get(info);
  if (out) return out;
  sides.set(info, (out = []));
  for (const { Line } of info.Footholds) {
    const a = point(Line.Start),
      b = point(Line.End);
    if (a.x === b.x && a.y !== b.y) out.push({ x: a.x, y1: Math.min(a.y, b.y), y2: Math.max(a.y, b.y) });
  }
  return out;
}
