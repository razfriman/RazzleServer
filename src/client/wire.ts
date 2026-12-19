// Turns the compact frames the server sends back into full frames. Names,
// looks, monster templates and drop contents arrive once, when something
// first comes into view, and are remembered for as long as it stays there.
import type { Frame, FrameWire } from '../browser/messages.ts';

/** Action codes in a wire frame: the index into these lists. The server encodes with them too. */
export const playerActs = ['stand', 'jump', 'ladder', 'rope', 'prone', 'dead'] as const;
export const mobActs = ['stand', 'move', 'jump', 'hit'] as const;

type PlayerInfo = NonNullable<FrameWire['pi']>[number];
type MobInfo = NonNullable<FrameWire['mi']>[number];
type DropInfo = NonNullable<FrameWire['di']>[number];
export class Expander {
  private players = new Map<number, PlayerInfo>();
  private mobs = new Map<number, MobInfo>();
  private drops = new Map<number, DropInfo>();
  /** Forget everything, as on entering a new field. */
  reset() {
    this.players.clear();
    this.mobs.clear();
    this.drops.clear();
  }
  expand(w: FrameWire): Frame {
    const players = new Map<number, PlayerInfo>();
    const mobs = new Map<number, MobInfo>();
    const drops = new Map<number, DropInfo>();
    const frame: Frame = { type: 'frame', t: w.t, players: [], mobs: [], drops: [] };
    for (const [id, x, y, act, left] of w.p) {
      const info = w.pi?.[id] ?? this.players.get(id);
      if (!info) continue;
      players.set(id, info);
      frame.players.push({
        id,
        x,
        y,
        name: info[0],
        style: info[1],
        look: info[2],
        ...(info[3] && { guild: info[3] }),
        act: playerActs[act] ?? 'stand',
        left: left === 1,
      });
    }
    for (const [id, x, y, hp, act, left] of w.m) {
      const info = w.mi?.[id] ?? this.mobs.get(id);
      if (!info) continue;
      mobs.set(id, info);
      frame.mobs.push({
        id,
        x,
        y,
        hp,
        template: info[0],
        name: info[1],
        max: info[2],
        act: mobActs[act] ?? 'stand',
        left: left === 1,
        ...(info[3] === 1 && { boss: true as const }),
      });
    }
    for (const id of w.d) {
      const fresh = w.di?.[id];
      const info = fresh ?? this.drops.get(id);
      if (!info) continue;
      drops.set(id, info);
      const [x, y, item, meso, fx, fy] = info;
      frame.drops.push({
        id,
        x,
        y,
        item,
        ...(!item && { meso }),
        // Only a drop that just appeared flies in from where it was released.
        ...(fresh && fx !== undefined && fy !== undefined && { from: { x: fx, y: fy } }),
      });
    }
    this.players = players;
    this.mobs = mobs;
    this.drops = drops;
    return frame;
  }
}
