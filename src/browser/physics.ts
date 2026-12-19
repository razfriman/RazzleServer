import type { Line, Point } from './messages.ts';
import { point, type MapInfo } from '../game/data.ts';

export function terrain(info: MapInfo) {
  const lines: Line[] = [];
  for (const { Id, Line } of info.Footholds) {
    const a = point(Line.Start),
      b = point(Line.End);
    if (a.x < b.x) lines.push({ ...a, x2: b.x, y2: b.y, id: Id });
  }
  return lines;
}
export function surface(l: Line, x: number) {
  return l.y + ((l.y2 - l.y) * (x - l.x)) / (l.x2 - l.x);
}
// A falling character touches the highest surface crossed during this step.
export function landing(lines: Line[], x: number, from: number, to: number) {
  let best: { y: number; id: number } | undefined;
  for (const line of lines) {
    if (x < line.x || x > line.x2) continue;
    const y = surface(line, x);
    if (y >= from && y <= to && (!best || best.y > y)) best = { y, id: line.id };
  }
  return best;
}
export class Motion {
  x: number;
  y: number;
  vy = 0;
  floor = 0;
  dir = 0;
  left = false;
  private readonly start: Point;
  private readonly lines: Line[];
  private readonly min: number;
  private readonly max: number;
  private readonly bottom: number;
  constructor(lines: Line[], spawn: Point) {
    this.lines = lines;
    this.min = Math.min(spawn.x, ...lines.map((l) => l.x));
    this.max = Math.max(spawn.x, ...lines.map((l) => l.x2));
    this.bottom = Math.max(spawn.y, ...lines.map((l) => Math.max(l.y, l.y2))) + 200;
    const floor = landing(lines, spawn.x, spawn.y - 12, spawn.y + 300);
    this.start = { x: spawn.x, y: floor?.y ?? spawn.y };
    this.x = this.start.x;
    this.y = this.start.y;
    this.floor = floor?.id ?? 0;
  }
  jump(down: boolean) {
    if (!this.floor) return;
    if (down) {
      if (!landing(this.lines, this.x, this.y + 10, this.bottom)) return;
      this.y += 10;
    }
    this.floor = 0;
    this.vy = down ? 80 : -750;
  }
  step(dt: number) {
    if (this.dir) this.left = this.dir < 0;
    this.x = Math.max(this.min, Math.min(this.max, this.x + this.dir * 235 * dt));
    // Stair edges in the v40 fields consist of adjacent flat spans separated
    // by a 60-unit riser. Step up there only, never snap to an overhead ledge.
    if (this.floor && this.dir && !landing(this.lines, this.x, this.y - 10, this.y + 10)) {
      const base = this.lines.find((l) => l.id === this.floor);
      const up = landing(this.lines, this.x, this.y - 62, this.y - 10);
      if (base && up) {
        const step = this.lines.find((l) => l.id === up.id);
        if (step && (this.dir > 0 ? step.x === base.x2 : step.x2 === base.x)) this.y = up.y;
      }
    }
    this.vy += 1390 * dt;
    const next = this.y + this.vy * dt;
    const snap = this.floor ? 10 : 0;
    const floor = this.vy >= 0 ? landing(this.lines, this.x, this.y - snap, next + snap) : undefined;
    this.floor = floor?.id ?? 0;
    this.y = floor?.y ?? next;
    if (floor) this.vy = 0;
    if (this.y > this.bottom) {
      this.x = this.start.x;
      this.y = this.start.y;
      this.vy = 0;
    }
  }
}
