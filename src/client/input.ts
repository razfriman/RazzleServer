// Physical inputs keep their identities until release. Two keys, or a finger
// and a controller, can hold the same action without firing two repeat clocks.
import { same, type Binding, type ActKey } from './keys.ts';

interface Sink {
  move(): void;
  run(binding: Binding): void;
  cooldown(id: number, now: number): number;
  waiting(ms: number): void;
  falling(now: number): boolean;
}
interface Pending {
  binding: Binding;
  due: number;
  repeat: number;
  /** A tap in the last part of a cooldown survives key-up briefly. */
  expires: number;
}

const bufferMs = 110;
// Allow a small timing margin over the server's 360 ms swing gate.
const swingMs = 375;
const isAttack = (b: Binding) => b.t === 'act' && b.k === 'attack';

export class Input {
  private readonly sink: Sink;
  private held = new Map<string, Binding>();
  private pending = new Set<Pending>();
  private last?: { binding: Binding; due: number };

  constructor(sink: Sink) {
    this.sink = sink;
  }

  has(action: ActKey) {
    for (const b of this.held.values()) if (b.t === 'act' && b.k === action) return true;
    return false;
  }
  private active(binding: Binding) {
    for (const b of this.held.values()) if (same(binding, b)) return true;
    return false;
  }

  press(source: string, b: Binding, now: number) {
    if (this.held.has(source)) return;
    const active = this.active(b);
    this.held.set(source, b);
    if (active) return;
    if (b.t === 'act') {
      switch (b.k) {
        case 'left':
        case 'right':
        case 'down':
        case 'up':
          this.sink.move();
          if (b.k === 'up') this.sink.run({ t: 'act', k: 'portal' });
          return;
        case 'jump':
          if (this.has('down')) return this.sink.run({ t: 'act', k: 'drop' });
          break;
      }
    }
    for (const p of this.pending) if (same(p.binding, b)) this.pending.delete(p);
    // Wait for the next local landing instead of losing a jump pressed just
    // before touchdown. The server still validates the eventual jump.
    if (b.t === 'act' && b.k === 'jump' && this.sink.falling(now)) {
      this.pending.add({ binding: b, due: now + 12, repeat: 0, expires: now + bufferMs });
      return;
    }
    const repeat = b.t === 'skill' || isAttack(b) ? swingMs : b.t === 'act' && b.k === 'loot' ? 95 : 0;
    if (!repeat) return this.sink.run(b);
    const left = b.t === 'skill' ? this.sink.cooldown(b.id, now) : 0;
    const due = this.last && same(b, this.last.binding) ? this.last.due : now;
    const p = { binding: b, due: Math.max(now + left, due), repeat, expires: 0 };
    this.pending.add(p);
    if (p.due <= now) this.fire(p, now);
    else if (p.due - now <= bufferMs) p.expires = p.due + bufferMs;
    else if (left) this.sink.waiting(left);
  }

  release(source: string) {
    const b = this.held.get(source);
    if (!b) return;
    this.held.delete(source);
    if (this.active(b)) return;
    for (const p of this.pending) if (!p.expires && same(p.binding, b)) this.pending.delete(p);
    if (b.t === 'act' && ['left', 'right', 'down', 'up'].includes(b.k)) this.sink.move();
  }

  private fire(p: Pending, now: number) {
    p.expires = 0;
    p.due = now + p.repeat;
    if (!p.repeat || !this.active(p.binding)) this.pending.delete(p);
    if (isAttack(p.binding) || p.binding.t === 'skill') this.last = { binding: p.binding, due: p.due };
    this.sink.run(p.binding);
  }

  tick(now: number) {
    for (const p of this.pending) {
      if (now < p.due) continue;
      if (p.expires && now > p.expires && (!p.repeat || !this.active(p.binding))) {
        this.pending.delete(p);
        continue;
      }
      if (!p.repeat && this.sink.falling(now)) {
        p.due = now + 12;
        continue;
      }
      if (p.binding.t === 'skill') {
        const left = this.sink.cooldown(p.binding.id, now);
        if (left > 0) {
          p.due = now + left;
          continue;
        }
      }
      // Schedule relative to now. A delayed tab must never replay a burst.
      this.fire(p, now);
    }
  }
  get next() {
    let due = Infinity;
    for (const p of this.pending) due = Math.min(due, p.due);
    return due;
  }
  clear(keepMovement = false) {
    if (keepMovement) {
      for (const [source, b] of this.held)
        if (b.t !== 'act' || !['left', 'right', 'down', 'up'].includes(b.k)) this.held.delete(source);
    } else this.held.clear();
    this.pending.clear();
    this.last = undefined;
  }
}

// Combine the left stick and D-pad, with a smaller release threshold so a
// thumb hovering near the dead zone does not spam movement changes.
export function padButtons(pad: Pick<Gamepad, 'axes' | 'buttons'>, previous: number) {
  let mask = 0;
  for (let i = 0; i < 16; i++) if (pad.buttons[i]?.pressed) mask |= 1 << i;
  for (let i = 12; i < 16; i++) {
    const axis = pad.axes[i < 14 ? 1 : 0] ?? 0;
    const amount = i % 2 ? axis : -axis;
    if (amount > (previous & (1 << i) ? 0.32 : 0.5)) mask |= 1 << i;
  }
  return mask;
}
