// Monster movement for fields a browser player controls, after the original
// client's controller logic. Each monster stands or walks in a random direction
// for a second or two at its own speed, turns at the ends of its platform and
// at walls, hops if it can, flinches when hit and then follows its attacker.
import type { Mob } from '../game/field.ts';
import type { Line, Point } from './messages.ts';
import { surface, type Wall } from './physics.ts';
import { point } from '../game/data.ts';

/** How a monster template moves, from its Mob.img info and animations. */
export interface Gait {
  /** Ground speed in pixels a second. */
  speed: number;
  /** Air speed for flying monsters, in pixels a second. */
  flySpeed: number;
  move: boolean;
  fly: boolean;
  jump: boolean;
}
/**
 * The client turns a monster's speed stat into a walking force of
 * (100 + speed) / 1000 against the same ground friction as players, whose
 * force is 0.16 at 100% speed. At the player's 125 pixels a second that gives
 * (100 + speed) * 125 / 160: about 27 for a snail at -65 and 78 at 0.
 * Flyers use half the force against a tenth of the drag.
 */
export function gait(speed = 0, flySpeed = 0, actions: string[] = ['stand', 'move']): Gait {
  return {
    speed: Math.max(0, ((100 + speed) * 125) / 160),
    flySpeed: Math.max(0, ((100 + flySpeed) * 125) / 120),
    move: actions.includes('move'),
    fly: actions.includes('fly'),
    jump: actions.includes('jump'),
  };
}

// The client's mob stances: action * 2, plus 1 when facing left. Attacks and
// skills follow the client's four basic actions.
export const actions = {
  move: 1,
  stand: 2,
  jump: 3,
  hit: 4,
  attack1: 5,
  attack2: 6,
  attack3: 7,
  attack4: 8,
  skill1: 9,
  skill2: 10,
  skill3: 11,
  skill4: 12,
} as const;
export type MobAct = keyof typeof actions;
const named = Object.fromEntries(Object.entries(actions).map(([k, v]) => [v, k])) as Record<
  number,
  MobAct
>;
export function act(stance: number): MobAct {
  return named[stance >> 1] ?? 'stand';
}

/** Per-monster controller state, kept by whoever controls the field. */
interface Brain {
  x: number;
  y: number;
  vx: number;
  vy: number;
  act: MobAct;
  left: boolean;
  until: number;
  foothold: number;
  hitAt: number;
  /** Turns in a row without moving: a monster boxed in stands still. */
  bumps: number;
}

const gravity = 2000,
  hopSpeed = 300,
  knockSpeed = 90,
  hitTime = 600,
  chaseTime = 12000;
const column = 64;
const random = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

export class Herd {
  private brains = new Map<number, Brain>();
  private readonly lines: Line[];
  private readonly walls: Wall[];
  /** Lines by 64-unit column of x, so a lookup checks only the lines there. */
  private readonly columns = new Map<number, Line[]>();
  private readonly gaitOf: (template: number) => Gait;
  private readonly target: (id: number) => Point | undefined;
  constructor(
    lines: Line[],
    walls: Wall[],
    gaitOf: (template: number) => Gait,
    target: (id: number) => Point | undefined,
  ) {
    this.lines = lines;
    this.walls = walls;
    for (const l of lines)
      for (let c = Math.floor(l.x / column); c <= Math.floor(l.x2 / column); c++) {
        const list = this.columns.get(c);
        if (list) list.push(l);
        else this.columns.set(c, [l]);
      }
    this.gaitOf = gaitOf;
    this.target = target;
  }

  /** Advance every monster by dt seconds. */
  step(mobs: Iterable<Mob>, now: number, dt: number) {
    const live = new Set<number>();
    for (const m of mobs) {
      live.add(m.oid);
      const known = this.brains.has(m.oid);
      const b = this.brain(m, now);
      // Something else moved the monster, as Monster Magnet does: carry on from there.
      if (
        known &&
        (Math.abs(m.position.x - Math.round(b.x)) > 1 || Math.abs(m.position.y - Math.round(b.y)) > 1)
      ) {
        b.x = m.position.x;
        b.y = m.position.y;
        b.foothold = m.foothold;
        b.vx = b.vy = 0;
        b.act = 'stand';
        b.until = now + 600;
      }
      let g = this.gaitOf(m.spawn.MapleId);
      // Hamstring slows it to a share of its speed.
      if ((m.slowUntil ?? 0) > now) {
        const share = (m.slowness ?? 100) / 100;
        g = { ...g, speed: g.speed * share, flySpeed: g.flySpeed * share };
      }
      const frozen = (m.frozenUntil ?? 0) > now;
      // While it attacks or casts, it stands and faces its target, whatever hits it.
      const busy = m.busy && now < m.busy.still ? m.busy : undefined;
      if (busy) {
        b.act = busy.act as MobAct;
        b.left = busy.left;
        b.vx = 0;
        b.until = busy.still;
        b.hitAt = Math.max(b.hitAt, m.knockAt ?? 0);
        // Only a blow as hard as the monster's knockback threshold makes it flinch.
      } else if ((m.knockAt ?? 0) > b.hitAt) this.flinch(m, b, g, now);
      if (busy) {
        // It stands where it is.
      } else if (frozen) {
        b.vx = 0;
        b.until = Math.max(b.until, now);
      } else if (b.act === 'hit') {
        if (now >= b.until) this.decide(m, b, g, now);
      } else if (now >= b.until || this.chasing(m, now)) this.decide(m, b, g, now);
      if (!frozen) this.move(m, b, g, dt);
      m.position = { x: Math.round(b.x), y: Math.round(b.y) };
      m.foothold = b.foothold;
      m.stance = actions[b.act] * 2 + (b.left ? 1 : 0);
    }
    for (const id of this.brains.keys()) if (!live.has(id)) this.brains.delete(id);
  }

  private brain(m: Mob, now: number) {
    let b = this.brains.get(m.oid);
    if (!b) {
      const floor = this.settle(m);
      b = {
        x: m.position.x,
        y: floor?.y ?? m.position.y,
        vx: 0,
        vy: 0,
        act: 'stand',
        left: !!(m.stance & 1),
        until: now + random(300, 1600),
        foothold: floor?.id ?? m.foothold,
        hitAt: m.knockAt ?? 0,
        bumps: 0,
      };
      this.brains.set(m.oid, b);
    }
    return b;
  }

  private chasing(m: Mob, now: number) {
    return m.hitBy !== undefined && now - (m.hitAt ?? 0) < chaseTime && !!this.target(m.hitBy);
  }

  // A hit monster flinches away from its attacker, then turns to follow it.
  private flinch(m: Mob, b: Brain, g: Gait, now: number) {
    b.hitAt = m.knockAt ?? now;
    const from = m.hitBy !== undefined ? this.target(m.hitBy) : undefined;
    const away = from ? (from.x < b.x ? 1 : -1) : b.left ? 1 : -1;
    b.act = 'hit';
    if (!m.info.IsNoFlip) b.left = away > 0;
    // A monster that can't walk or fly, like Zakum, stays where it stands.
    b.vx = g.move || g.fly ? away * knockSpeed : 0;
    b.until = now + hitTime;
  }

  // The client's next_move: from standing, walk a random way; from walking,
  // hop a quarter of the time if able, else stand or walk either way.
  private decide(m: Mob, b: Brain, g: Gait, now: number) {
    b.vx = 0;
    if (!g.move && !g.fly) {
      b.act = 'stand';
      b.until = now + random(1600, 2400);
      return;
    }
    const prey = this.chasing(m, now) ? this.target(m.hitBy!) : undefined;
    if (prey) {
      const gap = prey.x - b.x;
      if (b.act === 'jump') return;
      b.act = Math.abs(gap) < 12 ? 'stand' : 'move';
      if (Math.abs(gap) >= 4) b.left = gap < 0;
      b.until = now + 250;
      return;
    }
    if (b.act === 'stand' || b.act === 'hit') {
      b.act = 'move';
      b.left = Math.random() < 0.5;
    } else if (g.jump && !g.fly && Math.random() < 0.25) {
      b.act = 'jump';
      b.vy = -hopSpeed;
    } else {
      const pick = Math.floor(Math.random() * 3);
      b.act = pick === 0 ? 'stand' : 'move';
      if (pick) b.left = pick === 2;
    }
    b.until = now + random(1600, 2600);
  }

  private move(m: Mob, b: Brain, g: Gait, dt: number) {
    const home = point(m.spawn.Position);
    const walking = b.act === 'move' || b.act === 'jump';
    const speed = g.fly ? g.flySpeed : g.speed;
    let vx = walking ? (b.left ? -speed : speed) : 0;
    if (b.act === 'hit') {
      vx = b.vx;
      b.vx *= Math.pow(0.02, dt);
    }
    if (!vx && b.act !== 'jump') return;
    const nx = b.x + vx * dt;
    if (this.blocked(b.x, nx, b.y)) return this.turn(b);
    if (g.fly) {
      // Flyers keep their height and roam a stretch around their spawn.
      if (Math.abs(nx - home.x) > 220) return this.turn(b);
      b.x = nx;
      return;
    }
    if (b.act === 'jump') {
      // Hops carry on forward but never past the end of the platform.
      if (this.ground(nx, b.y, 60)) b.x = nx;
      b.vy = Math.min(670, b.vy + gravity * dt);
      const ny = b.y + b.vy * dt;
      const floor = b.vy > 0 ? this.ground(b.x, ny, 12, b.y - 2) : undefined;
      if (floor) {
        b.y = floor.y;
        b.foothold = floor.id;
        b.vy = 0;
        b.act = 'move';
      } else b.y = ny;
      return;
    }
    // Walk along the platform, following slopes; turn where it ends.
    const floor = this.ground(nx, b.y, 14);
    if (!floor) {
      if (b.act === 'hit') b.vx = 0;
      else this.turn(b);
      return;
    }
    b.x = nx;
    b.y = floor.y;
    b.foothold = floor.id;
    b.bumps = 0;
  }

  // Spawn points often sit above their platform: use the spawn's foothold,
  // else the first surface below.
  private settle(m: Mob) {
    const { x, y } = m.position;
    const own = this.lines.find((l) => l.id === m.foothold && x >= l.x && x <= l.x2);
    if (own) return { y: surface(own, x), id: own.id };
    let best: { y: number; id: number } | undefined;
    for (const l of this.lines) {
      if (x < l.x || x > l.x2) continue;
      const sy = surface(l, x);
      if (sy >= y - 20 && (!best || sy < best.y)) best = { y: sy, id: l.id };
    }
    return best ?? this.ground(x, y, 200);
  }

  private turn(b: Brain) {
    if (b.act !== 'move') return;
    if (++b.bumps > 2) b.act = 'stand';
    else b.left = !b.left;
  }

  private blocked(x: number, nx: number, y: number) {
    const lo = Math.min(x, nx),
      hi = Math.max(x, nx);
    return this.walls.some((w) => w.x > lo && w.x < hi && w.y2 > y - 30 && w.y1 < y);
  }

  /** The walkable surface at x closest to y, within reach (and below a ceiling). */
  private ground(x: number, y: number, reach: number, above = -Infinity) {
    let best: { y: number; id: number } | undefined;
    for (const l of this.columns.get(Math.floor(x / column)) ?? []) {
      if (x < l.x || x > l.x2) continue;
      const sy = surface(l, x);
      if (sy < above || Math.abs(sy - y) > reach) continue;
      if (!best || Math.abs(sy - y) < Math.abs(best.y - y)) best = { y: sy, id: l.id };
    }
    return best;
  }
}
