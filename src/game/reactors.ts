// Reactors: boxes, stones and altars that change state when struck or when the
// right item is dropped on them, then drop loot, summon monsters or warp the
// player. Behaviour comes from the client's Reactor.img (see wz/reactors.ts).
import type { Point } from './data.ts';
import type { Field } from './field.ts';
import type { Player } from './player.ts';

export interface ReactorState {
  /** State a hit moves to, when hits move this state on. */
  hit?: number;
  /** Item that, dropped inside the area around the reactor, moves it to `next`. */
  item?: { id: number; count: number; lt: Point; rb: Point; next: number };
  end: boolean;
  /** Whether the client has a hit animation for this state. */
  hitFrames: boolean;
}
export type ReactorAction = { state: number } & (
  | { kind: 'warp'; map: number; /** Pick one of these at random. */ maps?: number[] }
  | { kind: 'mob'; mob: number; count: number; at?: Point }
  | { kind: 'item'; item: number; count: number; /** One time in this many. */ chance?: number }
  | { kind: 'meso'; amount: number; /** Up to this many. */ max?: number; chance?: number }
  | { kind: 'portal'; portal: string; open: boolean }
);
export interface ReactorKind {
  /** Canonical Reactor.img path, which the browser loads frames from. */
  path: string;
  states: ReactorState[];
  actions: ReactorAction[];
  /** The v55 script the client names for the reactor's outcome. */
  script?: string;
}
export interface ReactorSpawn {
  kind: ReactorKind;
  x: number;
  y: number;
  flip: boolean;
  layer: number;
  /** The map's name for this reactor, which event scripts use. */
  name?: string;
  /** How long a finished reactor waits to reset, when the map says. */
  delay?: number;
}
export interface Reactor {
  oid: number;
  spawn: ReactorSpawn;
  state: number;
  /** Counts hits, so viewers can replay the hit animation. */
  hits: number;
  /** When a finished reactor resets to its first state; 0 while active. */
  resetAt: number;
  /** When the next hit counts. */
  readyAt: number;
}

/** A hit reactor stays broken this long, divided by the world's spawn rate. */
const RESET = 60000;
/** Melee reach, and how far ranged and magic attacks reach, in front of the player. */
export const REACH = { melee: 130, ranged: 420 };

const final = (r: Reactor) => {
  const s = r.spawn.kind.states[r.state];
  return !s || s.end || (s.hit === undefined && !s.item);
};

export class Reactors {
  readonly list = new Map<number, Reactor>();
  /** Bumped whenever any reactor changes, so viewers know to refresh. */
  stamp = 0;
  private field: Field;
  constructor(field: Field, spawns: ReactorSpawn[], oid: () => number) {
    this.field = field;
    for (const spawn of spawns) {
      const r = { oid: oid(), spawn, state: 0, hits: 0, resetAt: 0, readyAt: 0 };
      this.list.set(r.oid, r);
    }
  }
  /** Place a reactor the map doesn't have, as a Carnival guardian. */
  add(spawn: ReactorSpawn, oid: number) {
    const r = { oid, spawn, state: 0, hits: 0, resetAt: 0, readyAt: 0 };
    this.list.set(oid, r);
    this.stamp++;
    return r;
  }
  remove(oid: number) {
    if (this.list.delete(oid)) this.stamp++;
  }
  /** Strike the nearest hittable reactor in front of the player; true when one was struck. */
  strike(p: Player, left: boolean, reach: number) {
    const at = p.body.position;
    const now = this.field.channel.now();
    let best: Reactor | undefined;
    let bestDistance = Infinity;
    const quest = this.field.quest;
    for (const r of this.list.values()) {
      const s = r.spawn.kind.states[r.state];
      if (r.resetAt || now < r.readyAt) continue;
      if (s?.hit === undefined && !quest?.hittable?.(this.field, r)) continue;
      if (quest?.shielded?.(p, this.field, r)) continue;
      const dx = r.spawn.x - at.x;
      // Up to 120 above or below: Horntail's crystal hangs 111 over the cave floor.
      if ((left ? -dx : dx) < -30 || Math.abs(dx) > reach || Math.abs(r.spawn.y - at.y) > 120) continue;
      if (Math.abs(dx) < bestDistance) ((best = r), (bestDistance = Math.abs(dx)));
    }
    if (!best) return false;
    const next = best.spawn.kind.states[best.state]?.hit;
    if (next !== undefined) this.move(best, next, p);
    else {
      // A puzzle piece with no hit of its own: it lights up but stays as it is.
      this.flash(best);
      best.readyAt = now + 450;
    }
    // A quest may count strikes, as the statues of a pattern puzzle.
    quest?.hit?.(p, this.field, best);
    return true;
  }
  /** A player dropped an item. Returns true when a reactor took it. */
  dropped(p: Player, item: number, amount: number, at: Point) {
    for (const r of this.list.values()) {
      const want = r.spawn.kind.states[r.state]?.item;
      if (!want || r.resetAt || want.id !== item || amount < want.count) continue;
      const { x, y } = r.spawn;
      if (at.x < x + want.lt.x - 40 || at.x > x + want.rb.x + 40 || Math.abs(at.y - y) > 120) continue;
      this.move(r, want.next, p);
      return true;
    }
    return false;
  }
  private move(r: Reactor, next: number, p: Player) {
    const field = this.field;
    r.state = next;
    r.hits++;
    r.readyAt = field.channel.now() + 450;
    this.stamp++;
    if (!final(r)) return;
    const rate = field.channel.world.SpawnRate;
    // In a party quest, a reactor the map never resets stays done for the run.
    r.resetAt =
      rate > 0 && !(field.quest && r.spawn.delay === undefined)
        ? field.channel.now() + (r.spawn.delay ?? RESET) / rate
        : Infinity;
    field.quest?.reactor?.(p, field, r);
    field.channel.events.reactor(field, r);
    const { x, y } = r.spawn;
    const at = { x, y };
    let spread = 0;
    const place = () => ({ x: x + (spread++ % 2 ? 1 : -1) * Math.ceil(spread / 2) * 25, y });
    const world = field.channel.world;
    const lucky = (chance?: number) => !chance || field.channel.random() * chance < world.DropRate;
    for (const a of r.spawn.kind.actions) {
      if (a.state !== r.state) continue;
      if ((a.kind === 'item' || a.kind === 'meso') && !lucky(a.chance)) continue;
      if (a.kind === 'item')
        for (let i = 0; i < a.count; i++) field.drop(p.c.id, 0, place(), a.item, 1, undefined, at);
      else if (a.kind === 'meso')
        field.drop(
          p.c.id,
          0,
          place(),
          0,
          Math.ceil(
            (a.amount + Math.floor(field.channel.random() * ((a.max ?? a.amount) - a.amount + 1))) *
              world.MesoRate,
          ),
          undefined,
          at,
        );
      else if (a.kind === 'mob')
        for (let i = 0; i < a.count; i++) field.summon(a.mob, a.at ?? { x, y: y - 10 }, 0);
      else if (a.kind === 'warp') {
        const choices = (a.maps ?? [a.map]).filter((m) => field.channel.data.maps.has(m));
        const to = choices[Math.floor(field.channel.random() * choices.length)];
        if (to !== undefined) p.warp(to);
      }
    }
  }
  /** The first reactor the map names this. */
  named(name: string) {
    for (const r of this.list.values()) if (r.spawn.name === name) return r;
    return undefined;
  }
  /** Play a reactor's hit animation without changing its state, as a statue lighting up. */
  flash(r: Reactor) {
    r.hits++;
    this.stamp++;
  }
  /** Set a reactor's state directly, as a party quest does to show progress. */
  force(r: Reactor, state: number) {
    if (r.state === state) return;
    r.state = state;
    r.hits++;
    this.stamp++;
  }
  /** Reset finished reactors whose time has come. Altars wait until their monsters are gone. */
  tick(now: number) {
    for (const r of this.list.values()) {
      if (!r.resetAt || now < r.resetAt) continue;
      if (r.spawn.kind.states[0]?.item && this.field.mobs.size) continue;
      r.state = 0;
      r.resetAt = 0;
      this.stamp++;
    }
  }
  /** What viewers need to draw each reactor. */
  view() {
    return [...this.list.values()]
      .filter((r) => !(r.spawn.kind.path === 'Reactor/0.img' && r.resetAt))
      .map((r) => ({
        id: r.oid,
        path: r.spawn.kind.path,
        state: r.state,
        hits: r.hits,
        x: r.spawn.x,
        y: r.spawn.y,
        flip: r.spawn.flip || undefined,
      }));
  }
}
