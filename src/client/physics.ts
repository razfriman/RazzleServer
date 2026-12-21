// How a character moves. The server runs this to decide where everyone is, and
// the browser runs the very same code to move its own player at once, without
// waiting for the server's word (see predict.ts).
import type { Ladder, Line, Point } from '../browser/messages.ts';

/** A vertical foothold, which acts as a wall. */
export interface Wall {
  x: number;
  y1: number;
  y2: number;
}
const column = 64;
const indexes = new WeakMap<Line[], Map<number, Line[]>>();
const none: Line[] = [];
/**
 * The lines over one x, found by 64-unit column. The index is built once for
 * each list of lines, so everyone on a map shares it.
 */
export function linesAt(lines: Line[], x: number) {
  let index = indexes.get(lines);
  if (!index) {
    indexes.set(lines, (index = new Map()));
    for (const l of lines)
      for (let c = Math.floor(l.x / column); c <= Math.floor(l.x2 / column); c++) {
        const list = index.get(c);
        if (list) list.push(l);
        else index.set(c, [l]);
      }
  }
  return index.get(Math.floor(x / column)) ?? none;
}
export function surface(l: Line, x: number) {
  return l.y + ((l.y2 - l.y) * (x - l.x)) / (l.x2 - l.x);
}
// A falling character touches the highest surface crossed during this step.
export function landing(lines: Line[], x: number, from: number, to: number) {
  let best: { y: number; id: number } | undefined;
  for (const line of linesAt(lines, x)) {
    if (x < line.x || x > line.x2) continue;
    const y = surface(line, x);
    if (y >= from && y <= to && (!best || best.y > y)) best = { y, id: line.id };
  }
  return best;
}
// Movement constants of the original client in pixels and seconds, for a
// 100% speed and jump stat. v40 compiles them in; later clients publish the same
// values in Map/Physics.img (walkForce 140000, walkSpeed 125, walkDrag 80000,
// gravityAcc 2000, fallSpeed 670, jumpSpeed 555, floatDrag2 10000, mass 100).
export const physics = {
  walkSpeed: 125,
  walkAccel: 1400,
  walkDrag: 800,
  airAccel: 100,
  gravity: 2000,
  fallSpeed: 670,
  jumpSpeed: 555,
  climbSpeed: 100,
  /** A blow throws the player up and back at these speeds. */
  knockSpeed: 140,
  knockHop: 330,
} as const;
const substep = 1 / 120;
/** How many times a second the world moves. */
export const TICKS = 30;
/** Everything that decides where a character goes next. */
export interface MotionState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  floor: number;
  /** The ladder or rope held, by its place in the map's list from 1; 0 for none. */
  climb: number;
  dir: number;
  vdir: number;
  left: boolean;
  speed: number;
  jumpPower: number;
}
export class Motion {
  x: number;
  y: number;
  vx = 0;
  vy = 0;
  floor = 0;
  dir = 0;
  /** Vertical input: -1 up, 1 down. */
  vdir = 0;
  left = false;
  climb?: Ladder;
  /** Speed and jump stats in percent, as equipment and buffs set them. */
  speed = 100;
  jumpPower = 100;
  private readonly start: Point;
  private readonly lines: Line[];
  private readonly ladders: Ladder[];
  private readonly walls: Wall[];
  private readonly min: number;
  private readonly max: number;
  private readonly bottom: number;
  constructor(lines: Line[], spawn: Point, ladders: Ladder[] = [], walls: Wall[] = []) {
    this.lines = lines;
    this.ladders = ladders;
    this.walls = walls;
    let min = spawn.x,
      max = spawn.x,
      bottom = spawn.y;
    for (const l of lines) {
      min = Math.min(min, l.x);
      max = Math.max(max, l.x2);
      bottom = Math.max(bottom, l.y, l.y2);
    }
    this.min = min;
    this.max = max;
    this.bottom = bottom + 200;
    const floor = landing(lines, spawn.x, spawn.y - 12, spawn.y + 300);
    this.start = { x: spawn.x, y: floor?.y ?? spawn.y };
    this.x = this.start.x;
    this.y = this.start.y;
    this.floor = floor?.id ?? 0;
  }
  save(): MotionState {
    const { x, y, vx, vy, floor, dir, vdir, left, speed, jumpPower } = this;
    return {
      x,
      y,
      vx,
      vy,
      floor,
      climb: this.climb ? this.ladders.indexOf(this.climb) + 1 : 0,
      dir,
      vdir,
      left,
      speed,
      jumpPower,
    };
  }
  restore({ climb, ...rest }: MotionState) {
    Object.assign(this, rest);
    this.climb = this.ladders[climb - 1];
  }
  // Hold up below or on a ladder, or down while standing on its top, to climb.
  grab() {
    if (this.climb || !this.vdir) return false;
    const l = this.ladders.find(
      (l) =>
        Math.abs(l.x - this.x) <= 14 &&
        (this.vdir < 0
          ? this.y >= l.y1 + 4 && this.y <= l.y2 + 24
          : this.floor !== 0 && this.y >= l.y1 - 12 && this.y <= l.y1 + 12),
    );
    if (!l) return false;
    this.climb = l;
    this.x = l.x;
    this.y = Math.min(l.y2, Math.max(this.y, l.y1 + 2));
    this.floor = 0;
    this.vx = 0;
    this.vy = 0;
    return true;
  }
  jump(down: boolean) {
    const power = (physics.jumpSpeed * this.jumpPower) / 100;
    if (this.climb) {
      // Leave a ladder only by jumping to one side.
      if (!this.dir) return;
      this.climb = undefined;
      this.vx = (this.dir * physics.walkSpeed * this.speed) / 100;
      this.vy = -power * 0.5;
      return;
    }
    if (!this.floor) return;
    if (down) {
      if (!landing(this.lines, this.x, this.y + 10, this.bottom)) return;
      // Drop through the platform without leaving the ground first.
      this.y += 10;
      this.vy = 0;
    } else this.vy = -power;
    this.floor = 0;
  }
  /** A blow knocks the player up and away from where it came from, off any ladder or rope. */
  knock(fromX: number) {
    const away = fromX > this.x ? -1 : fromX < this.x ? 1 : this.left ? 1 : -1;
    this.climb = undefined;
    this.vx = away * physics.knockSpeed;
    this.vy = -physics.knockHop;
    this.floor = 0;
  }
  // A wall stops horizontal movement unless the feet are at or above its top.
  private blocked(from: number, to: number) {
    for (const w of this.walls) {
      const crossing = from < to ? from < w.x && to >= w.x : from > w.x && to <= w.x;
      if (crossing && this.y > w.y1 + 1 && this.y - 60 < w.y2) return w.x + (from < to ? -1 : 1);
    }
  }
  step(dt: number) {
    for (let t = dt; t > 1e-9; t -= substep) this.tick(Math.min(substep, t));
  }
  private tick(dt: number) {
    if (this.dir) this.left = this.dir < 0;
    this.grab();
    const l = this.climb;
    if (l) {
      this.y += (this.vdir * physics.climbSpeed * this.speed * dt) / 100;
      if (this.y < l.y1) {
        // Step off the top onto the platform the ladder leads to.
        const top = landing(this.lines, this.x, l.y1 - 40, l.y1 + 12);
        this.climb = undefined;
        this.y = top?.y ?? l.y1;
        this.floor = top?.id ?? 0;
      } else if (this.y > l.y2) this.climb = undefined;
      return;
    }
    const top = (physics.walkSpeed * this.speed) / 100;
    const target = this.dir * top;
    if (this.floor) {
      // Accelerate toward walking speed; slide to a stop on release.
      const rate =
        this.dir && Math.sign(this.vx) !== -this.dir
          ? physics.walkAccel
          : physics.walkDrag + (this.dir ? physics.walkAccel : 0);
      if (this.vx < target) this.vx = Math.min(target, this.vx + rate * dt);
      else if (this.vx > target) this.vx = Math.max(target, this.vx - rate * dt);
    } else if (this.dir && Math.abs(this.vx) < top + 1) {
      // Little control in the air: momentum carries the jump.
      this.vx = Math.max(-top, Math.min(top, this.vx + this.dir * physics.airAccel * dt));
    }
    let x = Math.max(this.min, Math.min(this.max, this.x + this.vx * dt));
    const wall = this.blocked(this.x, x);
    if (wall !== undefined) {
      x = wall;
      this.vx = 0;
    }
    this.x = x;
    if (this.floor) {
      // Follow the foothold chain, including slopes. Walking off its end falls.
      const ground = landing(this.lines, this.x, this.y - 6, this.y + 6);
      if (ground) {
        this.y = ground.y;
        this.floor = ground.id;
        return;
      }
      this.floor = 0;
      this.vy = 0;
    }
    this.vy = Math.min(physics.fallSpeed, this.vy + physics.gravity * dt);
    const next = this.y + this.vy * dt;
    const floor = this.vy >= 0 ? landing(this.lines, this.x, this.y, next) : undefined;
    if (floor) {
      this.y = floor.y;
      this.floor = floor.id;
      this.vy = 0;
    } else this.y = next;
    if (this.y > this.bottom) {
      this.x = this.start.x;
      this.y = this.start.y;
      this.vx = this.vy = 0;
    }
  }
}
