// Moves the player's own character the moment a key is pressed. The browser
// runs the server's movement code on the same terrain and numbers its inputs.
// The server stays in charge: it reports where it put the character, which
// input it had reached and how many ticks ago. That names one moment in this
// page's own past, so the two can be compared there; if they differ, the page
// takes the server's word and replays what it has pressed since.
import type { Ladder, Line, OwnWire } from '../browser/messages.ts';
import { Motion, TICKS, type MotionState, type Wall } from './physics.ts';

export type MoveKind = 'walk' | 'climb' | 'jump' | 'drop';
interface Input {
  n: number;
  tick: number;
  kind: MoveKind;
  dir: number;
}
/** Why the server may be ignoring the player's keys, as bits in its reports. */
export const hold = {
  /** Stunned, seduced or sitting in a stall or game room: no walking, climbing or jumping. */
  rooted: 1,
  /** Dead: nothing moves. */
  still: 2,
  /** Weakened: no jumping. */
  grounded: 4,
} as const;

const step = 1000 / TICKS;
/** How many ticks back the page remembers itself: about four seconds. */
const memory = 128;
/** A correction beyond this many units is a teleport, shown at once. */
const jumpCut = 160;
/** How fast a smaller correction is worked off, as an exponential's time in ms. */
const settle = 90;

export class Predictor {
  private readonly lines: Line[];
  private readonly ladders: Ladder[];
  private readonly walls: Wall[];
  private motion?: Motion;
  private hold = 0;
  private n = 0;
  private tick = 0;
  /** The input the server last reached, and the page's tick when it was made. */
  private base = { n: 0, tick: 0 };
  /** Inputs the server has not reported reaching. */
  private inputs: Input[] = [];
  private past: (MotionState & { tick: number })[] = [];
  private before = { x: 0, y: 0 };
  private clock = 0;
  private spare = 0;
  /** What is left to show of the last correction. */
  private slip = { x: 0, y: 0 };
  /** Corrections made, for tests and the probe. */
  corrections = 0;
  /** Numbering carries on from one field to the next, as the connection does. */
  constructor(lines: Line[], ladders: Ladder[], walls: Wall[], n = 0) {
    this.lines = lines;
    this.ladders = ladders;
    this.walls = walls;
    this.n = n;
  }
  get last() {
    return this.n;
  }
  /** Advance without sending an input while a jump waits for landing. */
  falling(now: number) {
    this.advance(now);
    const m = this.motion;
    return !!m && !this.hold && !m.floor && !m.climb && m.vy > 0;
  }
  /** Take an input: its number to send, and whether it made the character leave the ground. */
  input(kind: MoveKind, dir: number, now: number) {
    this.advance(now);
    const input: Input = { n: ++this.n, tick: this.tick, kind, dir };
    this.inputs.push(input);
    const { motion: m } = this;
    const rise = m?.vy ?? 0;
    this.apply(input);
    return { n: input.n, jumped: !!m && m.vy < rise };
  }
  private apply({ kind, dir }: Input) {
    const { motion: m } = this;
    if (!m || this.hold & (hold.rooted | hold.still)) return;
    if (kind === 'walk') m.dir = dir;
    else if (kind === 'climb') {
      m.vdir = dir;
      m.grab();
    } else if (!(this.hold & hold.grounded)) m.jump(kind === 'drop');
  }
  private remember() {
    this.past[this.tick % memory] = { ...this.motion!.save(), tick: this.tick };
  }
  private once() {
    const m = this.motion!;
    this.before = { x: m.x, y: m.y };
    if (!(this.hold & hold.still)) m.step(1 / TICKS);
    this.tick++;
    this.remember();
  }
  /** Run the ticks due by now. A page that was asleep skips them: the server says where it is. */
  private advance(now: number) {
    const passed = now - this.clock;
    this.clock = Math.max(this.clock, now);
    if (!this.motion || passed <= 0) return;
    if (passed > 500) {
      this.spare = 0;
      return;
    }
    const fade = Math.exp(-passed / settle);
    this.slip.x *= fade;
    this.slip.y *= fade;
    for (this.spare += passed; this.spare >= step; this.spare -= step) this.once();
  }
  private between() {
    const m = this.motion!,
      k = this.spare / step;
    return {
      x: this.before.x + (m.x - this.before.x) * k,
      y: this.before.y + (m.y - this.before.y) * k,
    };
  }
  /** Compare the server's report with the moment it describes. */
  correct(own: OwnWire, now: number) {
    const [n, since, x, y, vx, vy, floor, climb, dir, vdir, left, speed, jumpPower, held] = own;
    const state = { x, y, vx, vy, floor, climb, dir, vdir, left: !!left, speed, jumpPower };
    if (!this.motion) {
      this.motion = new Motion(this.lines, state, this.ladders, this.walls);
      this.motion.restore(state);
      this.hold = held;
      this.clock = now;
      this.before = { x, y };
      this.base = { n, tick: this.tick - since };
      // Keys pressed while the map loaded have still to be reached.
      this.inputs = this.inputs.filter((i) => i.n > n);
      for (const i of this.inputs) this.apply(i);
      this.remember();
      return;
    }
    this.advance(now);
    if (n !== this.base.n) {
      const reached = this.inputs.find((i) => i.n === n);
      this.base = { n, tick: reached?.tick ?? this.tick - since };
      this.inputs = this.inputs.filter((i) => i.n > n);
    }
    // The server cannot be ahead of the page: if it seems so, the page ran slow.
    if (this.base.tick + since > this.tick) this.base.tick = this.tick - since;
    // Nor has it reached the next input, so what it describes comes before that,
    // however long the input is taking to get there.
    const at = Math.min(this.base.tick + since, this.inputs[0]?.tick ?? Infinity);
    const then = this.past[at % memory];
    if (held === this.hold && then?.tick === at && same(then, state)) return;
    this.corrections++;
    const shown = this.shown();
    this.hold = held;
    this.motion.restore(state);
    // Too long ago to replay: start from here.
    const end = this.tick;
    this.tick = end - at < memory ? at : end;
    this.before = { x, y };
    this.remember();
    const waiting = [...this.inputs];
    for (;;) {
      while (waiting[0] && waiting[0].tick <= this.tick) this.apply(waiting.shift()!);
      if (this.tick >= end) break;
      this.once();
    }
    const to = this.between();
    const slip = { x: shown.x - to.x, y: shown.y - to.y };
    this.slip = Math.hypot(slip.x, slip.y) > jumpCut ? { x: 0, y: 0 } : slip;
  }
  private shown() {
    const p = this.between();
    return { x: p.x + this.slip.x, y: p.y + this.slip.y };
  }
  /** Where to draw the character now, once the server has said where it starts. */
  at(now: number) {
    this.advance(now);
    const m = this.motion;
    if (!m) return;
    const act = m.climb
      ? m.climb.rope
        ? ('rope' as const)
        : ('ladder' as const)
      : !m.floor
        ? ('jump' as const)
        : !m.dir && m.vdir > 0
          ? ('prone' as const)
          : ('stand' as const);
    return {
      ...this.shown(),
      left: m.left,
      act,
      moving: Math.abs(m.x - this.before.x) > 0.5,
      climbing: Math.abs(m.y - this.before.y) > 0.5,
    };
  }
}
function same(a: MotionState, b: MotionState) {
  const close = (p: number, q: number) => Math.abs(p - q) < 0.01;
  return (
    close(a.x, b.x) &&
    close(a.y, b.y) &&
    close(a.vx, b.vx) &&
    close(a.vy, b.vy) &&
    a.floor === b.floor &&
    a.climb === b.climb &&
    a.dir === b.dir &&
    a.vdir === b.vdir &&
    a.left === b.left &&
    a.speed === b.speed &&
    a.jumpPower === b.jumpPower
  );
}
