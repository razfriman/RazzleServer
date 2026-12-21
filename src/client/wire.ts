// Turns the compact frames the server sends back into full frames. Only what
// changed arrives, and names, looks, monster templates and drop contents only
// once, when something first comes into view. Everything else is remembered
// for as long as it stays there.
import type { Companion, Frame, FrameWire } from '../browser/messages.ts';

/** Action codes in a wire frame: the index into these lists. The server encodes with them too. */
export const playerActs = ['stand', 'jump', 'ladder', 'rope', 'prone', 'dead'] as const;
export const mobActs = [
  'stand',
  'move',
  'jump',
  'hit',
  'attack1',
  'attack2',
  'attack3',
  'attack4',
  'skill1',
  'skill2',
  'skill3',
  'skill4',
] as const;
export const petActs = ['stand0', 'move', 'jump', 'hang', 'rest0'] as const;
export const summonActs = ['stand', 'fly', 'attack1', 'summoned'] as const;
const companionKinds = ['pet', 'summon', 'door', 'stall', 'game', 'mist'] as const;

type PlayerInfo = NonNullable<FrameWire['pi']>[number];
type MobInfo = NonNullable<FrameWire['mi']>[number];
type DropInfo = NonNullable<FrameWire['di']>[number];
type CompanionInfo = NonNullable<FrameWire['ci']>[number];
type PlayerRow = NonNullable<FrameWire['p']>[number];
type MobRow = NonNullable<FrameWire['m']>[number];
type CompanionRow = NonNullable<FrameWire['c']>[number];

function player([id, x, y, act, left, orbs]: PlayerRow, info: PlayerInfo): Frame['players'][number] {
  return {
    id,
    x,
    y,
    name: info[0],
    style: info[1],
    look: info[2],
    ...(info[3] && { guild: info[3] }),
    act: playerActs[act] ?? 'stand',
    left: left === 1,
    ...(orbs && { orbs }),
    ...(info[4] && { ailments: info[4] }),
  };
}
function mob([id, x, y, hp, act, left]: MobRow, info: MobInfo): Frame['mobs'][number] {
  return {
    id,
    x,
    y,
    hp,
    template: info[0],
    name: info[1],
    max: info[2],
    act: mobActs[act] ?? 'stand',
    left: left === 1,
    ...(info[3] >= 1 && { boss: true as const }),
    ...(info[3] === 2 && { tagged: true as const }),
    ...(info[4] && { pushed: info[4] }),
  };
}
function drop(id: number, [x, y, item, meso, fx, fy]: DropInfo): Frame['drops'][number] {
  return {
    id,
    x,
    y,
    item,
    ...(!item && { meso }),
    // Only a drop that just appeared flies in from where it was released.
    ...(fx !== undefined && fy !== undefined && { from: { x: fx, y: fy } }),
  };
}
function companion([id, x, y, act, left]: CompanionRow, info: CompanionInfo): Companion {
  const [kind, template, name, hat, level] = info;
  return {
    id,
    x,
    y,
    kind: companionKinds[kind],
    template,
    name,
    ...(hat && { hat }),
    ...(level && { level }),
    act:
      kind === 0
        ? (petActs[act] ?? 'stand0')
        : kind === 1
          ? (summonActs[act] ?? 'stand')
          : kind === 3 || kind === 4
            ? String(act)
            : act
              ? 'town'
              : 'field',
    left: left === 1,
  };
}
/** One kind of thing in view: the last row and information for each, and both together as drawn. */
class Known<Row extends [number, ...unknown[]], Info, Shown> {
  private readonly rows = new Map<number, Row>();
  private readonly infos = new Map<number, Info>();
  private readonly shown = new Map<number, Shown>();
  private readonly make: (row: Row, info: Info) => Shown;
  constructor(make: (row: Row, info: Info) => Shown) {
    this.make = make;
  }
  clear() {
    this.rows.clear();
    this.infos.clear();
    this.shown.clear();
  }
  apply(rows: Row[] = [], infos: Record<number, Info> = {}, gone: number[] = []) {
    for (const id of gone) {
      this.rows.delete(id);
      this.infos.delete(id);
      this.shown.delete(id);
    }
    const changed = new Set<number>();
    for (const key in infos) {
      this.infos.set(Number(key), infos[key]!);
      changed.add(Number(key));
    }
    for (const row of rows) {
      this.rows.set(row[0], row);
      changed.add(row[0]);
    }
    for (const id of changed) {
      const row = this.rows.get(id),
        info = this.infos.get(id);
      if (row && info) this.shown.set(id, this.make(row, info));
    }
    return [...this.shown.values()];
  }
}
export class Expander {
  private readonly players = new Known(player);
  private readonly mobs = new Known(mob);
  private readonly drops = new Map<number, Frame['drops'][number]>();
  private readonly companions = new Known(companion);
  /** Forget everything, as on entering a new field. */
  reset() {
    this.players.clear();
    this.mobs.clear();
    this.drops.clear();
    this.companions.clear();
  }
  expand(w: FrameWire): Frame {
    for (const id of w.dx ?? []) this.drops.delete(id);
    for (const key in w.di) this.drops.set(Number(key), drop(Number(key), w.di[Number(key)]!));
    return {
      type: 'frame',
      t: w.t,
      players: this.players.apply(w.p, w.pi, w.px),
      mobs: this.mobs.apply(w.m, w.mi, w.mx),
      drops: [...this.drops.values()],
      companions: this.companions.apply(w.c, w.ci, w.cx),
    };
  }
}
