// Turns the messages the server sends back into whole ones. Of a frame, only
// what changed arrives, and names, looks, monster templates and drop contents only
// once, when something first comes into view. Everything else is remembered
// for as long as it stays there.
import type {
  Changes,
  Companion,
  Event,
  Frame,
  FrameWire,
  Report,
  ReportType,
} from '../browser/messages.ts';
import { ByteReader } from './bytes.ts';

/** Action codes in a wire frame: the index into these lists. The server encodes with them too. */
export const playerActs = ['stand', 'jump', 'ladder', 'rope', 'prone', 'dead', 'sit'] as const;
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
    ...(info[5] && { chair: info[5] }),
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
  private visible?: Shown[];
  private readonly make: (row: Row, info: Info) => Shown;
  constructor(make: (row: Row, info: Info) => Shown) {
    this.make = make;
  }
  clear() {
    this.visible = undefined;
    this.rows.clear();
    this.infos.clear();
    this.shown.clear();
  }
  /** Rows as sent: how far each number moved since the row this browser has. */
  read(from: ByteReader, width: number): Row[] {
    const out: Row[] = [];
    let id = 0;
    for (let changed = from.count(); changed; changed = from.count()) {
      id += from.number();
      const row = [id],
        old = this.rows.get(id) as number[] | undefined;
      for (let i = 0; i < width; i++)
        row.push(((old?.[i + 1] as number) ?? 0) + ((changed - 1) & (1 << i) ? from.number() : 0));
      out.push(row as unknown as Row);
    }
    return out;
  }
  apply(rows?: Row[], infos?: Record<number, Info>, gone?: number[]) {
    if (!rows?.length && !infos && !gone?.length && this.visible) return this.visible;
    if (gone)
      for (const id of gone) {
        this.rows.delete(id);
        this.infos.delete(id);
        this.shown.delete(id);
      }
    // A new entity usually brings both halves. Store the rows first and
    // compose each changed entity once, preserving the original wire order.
    if (rows) for (const row of rows) this.rows.set(row[0], row);
    for (const key in infos) {
      const id = Number(key);
      const info = infos[id]!;
      this.infos.set(id, info);
      const row = this.rows.get(id);
      if (row) this.shown.set(id, this.make(row, info));
    }
    if (rows)
      for (const row of rows) {
        const id = row[0];
        if (infos?.[id]) continue;
        const info = this.infos.get(id);
        if (info) this.shown.set(id, this.make(row, info));
      }
    return (this.visible = [...this.shown.values()]);
  }
}
const text = new TextDecoder();
export class Expander {
  private readonly players = new Known(player);
  private readonly mobs = new Known(mob);
  private readonly drops = new Map<number, Frame['drops'][number]>();
  private visibleDrops: Frame['drops'] = [];
  private readonly companions = new Known(companion);
  /** Forget everything, as on entering a new field. */
  reset() {
    this.players.clear();
    this.mobs.clear();
    this.drops.clear();
    this.visibleDrops = [];
    this.companions.clear();
  }
  /** A frame as sent, in numbers. Read each once, in order: the next builds on it. */
  read(bytes: Uint8Array): FrameWire {
    const from = new ByteReader(bytes);
    const t = from.count();
    const p = this.players.read(from, 5),
      m = this.mobs.read(from, 5),
      c = this.companions.read(from, 4);
    const rest = from.rest();
    const more = rest.length ? (JSON.parse(text.decode(rest)) as Partial<FrameWire>) : {};
    return { ...more, type: 'frame', t, p, m, c };
  }
  expand(w: FrameWire): Frame {
    if (w.dx || w.di) {
      if (w.dx) for (const id of w.dx) this.drops.delete(id);
      for (const key in w.di) this.drops.set(Number(key), drop(Number(key), w.di[Number(key)]!));
      this.visibleDrops = [...this.drops.values()];
    }
    return {
      type: 'frame',
      t: w.t,
      players: this.players.apply(w.p, w.pi, w.px),
      mobs: this.mobs.apply(w.m, w.mi, w.mx),
      drops: this.visibleDrops,
      companions: this.companions.apply(w.c, w.ci, w.cx),
    };
  }
}

const idOf = (thing: { uid?: number; id?: number }) => thing.uid ?? thing.id;
/** Keeps the big reports, and turns the changes that follow into whole ones again. */
export class Ledger {
  private readonly last = new Map<ReportType, Report>();
  /** An event as the page wants it: reports whole, everything else as it came. */
  read(msg: Event): Exclude<Event, Changes> {
    if (msg.type === 'stats' || msg.type === 'quests' || msg.type === 'community')
      this.last.set(msg.type, msg);
    if (msg.type !== 'changes') return msg;
    // A new object each time: the page compares a report with the one before.
    const now = { ...this.last.get(msg.of), ...msg.set } as Record<string, unknown>;
    for (const key of msg.gone ?? []) delete now[key];
    for (const [key, { set, gone }] of Object.entries(msg.lists ?? {})) {
      const things = new Map((now[key] as typeof set).map((t) => [idOf(t), t]));
      for (const id of gone) things.delete(id);
      for (const t of set) things.set(idOf(t), t);
      now[key] = [...things.values()];
    }
    const report = now as unknown as Report;
    this.last.set(msg.of, report);
    return report;
  }
}
