// Frames for browser players. Each field builds its players, monsters and
// drops once a tick, with every row and every piece of static information
// already encoded. A viewer then picks what is in view, and gets what changed
// since its last frame, with names, looks and templates only for what is new
// to it.
import type { Drop, Field, Mob } from '../game/field.ts';
import type { Data } from '../game/data.ts';
import { tab, type Character, type Item } from '../game/character.ts';
import { ByteWriter } from '../client/bytes.ts';
import { mobActs } from '../client/wire.ts';
import { act as mobAct } from '../game/herd.ts';
import { Effect } from '../game/buffs.ts';
import { riding } from '../game/mounts.ts';

export function appearance(c: Character) {
  return [30020, 31040].includes(c.hair) ? 1 : [30000, 31050].includes(c.hair) ? 2 : 0;
}
// The same look is read every tick. Compare the actual slots and item IDs
// because gameplay can equip, unequip or replace items in place.
interface LookCache {
  skin: number;
  face: number;
  hair: number;
  mount?: number;
  saddle?: number;
  worn: number[];
  key: string;
}
const looks = new WeakMap<object, LookCache>();
function unchanged(items: Pick<Item, 'slot' | 'id'>[], worn: number[]) {
  let at = 0;
  for (const item of items) {
    if (item.slot >= 0) continue;
    if (item.slot !== worn[at++] || item.id !== worn[at++]) return false;
  }
  return at === worn.length;
}
/**
 * Identify the worn look for client art. Cash items cover the matching slot.
 * A mount and saddle show only while ridden, last.
 */
export function lookKey(
  c: Pick<Character, 'skin' | 'face' | 'hair'> & { items: Pick<Item, 'id' | 'slot'>[] },
  ride?: { mount: number; saddle: number },
) {
  const old = looks.get(c);
  if (
    old &&
    old.skin === c.skin &&
    old.face === c.face &&
    old.hair === c.hair &&
    old.mount === ride?.mount &&
    old.saddle === ride?.saddle &&
    unchanged(c.items, old.worn)
  )
    return old.key;
  const slots: number[] = [];
  for (const item of c.items) if (item.slot < 0) slots.push(item.slot, item.id);
  const worn = new Map<number, number>();
  for (const i of c.items) if (i.slot < 0 && i.slot > -100) worn.set(i.slot, i.id);
  for (const i of c.items) if (i.slot <= -100) worn.set(i.slot + 100, i.id);
  const mounted = (id: number) => Math.floor(id / 10000) === 190 || Math.floor(id / 10000) === 191;
  const ids = [...worn.values()].filter((id) => tab(id) === 1 && !mounted(id)).sort((a, b) => a - b);
  const key = [
    c.skin,
    c.face,
    c.hair,
    ...ids.slice(0, ride ? 14 : 16),
    ...(ride ? [ride.mount, ride.saddle] : []),
  ].join('.');
  looks.set(c, {
    skin: c.skin,
    face: c.face,
    hair: c.hair,
    mount: ride?.mount,
    saddle: ride?.saddle,
    worn: slots,
    key,
  });
  return key;
}

interface Entry {
  id: number;
  x: number;
  y: number;
  /** Everything about it that changes as it moves, as numbers; a drop has none. */
  row?: number[];
  /** The static information as JSON; a change resends it. */
  info: string;
}
export interface FieldFrame {
  stamp: number;
  players: Entry[];
  mobs: Entry[];
  drops: Entry[];
  /** Pets, summons and Mystic Doors. */
  companions: Entry[];
}
// Climbing and prone stances follow the later client numbering.
export const stances = { ladder: 14, rope: 16, prone: 10, jump: 6, sit: 20 } as const;
function playerAct(stance: number, alive: boolean) {
  if (!alive) return 5;
  const s = stance & ~1;
  return s === stances.jump
    ? 1
    : s === stances.ladder
      ? 2
      : s === stances.rope
        ? 3
        : s === stances.prone
          ? 4
          : s === stances.sit
            ? 6
            : 0;
}
const mobCode = (stance: number) => mobActs.indexOf(mobAct(stance));

/** A monster's static information, encoded once for its life. */
const mobInfos = new WeakMap<Mob, string>();
function mobInfo(m: Mob, data: Data) {
  let info = mobInfos.get(m);
  if (!info) {
    const template = m.spawn.MapleId;
    info = JSON.stringify([
      template,
      data.names.Mobs[template] ?? 'Monster',
      m.info.MaxHealth,
      m.info.HpBarForeColor ? 2 : m.info.IsBoss ? 1 : 0,
      ...(m.info.Pushed && m.info.Pushed > 1 ? [m.info.Pushed] : []),
    ]);
    mobInfos.set(m, info);
  }
  return info;
}
/** Leave off the zeros at the end. */
function trim(list: unknown[]) {
  while (list.at(-1) === 0) list.pop();
  return list;
}
// Viewers compare by identity before inspecting the row. Never mutate an
// entry after publication: a viewer may still need it as its delta baseline.
const lastMob = new WeakMap<Mob, Entry>();
const lastDrop = new WeakMap<Drop, { fresh: boolean; entry: Entry }>();
const lastPlayer = new WeakMap<Character, Entry>();

function moving(
  old: Entry | undefined,
  id: number,
  x: number,
  y: number,
  a: number,
  b: number,
  c: number,
  info: string,
): Entry {
  const row = old?.row;
  if (
    old &&
    row &&
    old.id === id &&
    old.x === x &&
    old.y === y &&
    row[2] === a &&
    row[3] === b &&
    row[4] === c &&
    old.info === info
  )
    return old;
  return { id, x, y, row: [x, y, a, b, c], info };
}

const cache = new WeakMap<Field, FieldFrame>();
/** The field's entries for this tick, built on first use. A stamp below 0 always rebuilds. */
export function fieldFrame(field: Field, data: Data, stamp: number): FieldFrame {
  const hit = cache.get(field);
  if (hit && stamp >= 0 && hit.stamp === stamp) return hit;
  const now = field.channel.now();
  const players: Entry[] = [];
  for (const q of field.players.values()) {
    const { body: b, c } = q;
    const { x } = b.position,
      y = q.seat?.y ?? b.position.y;
    // A guild member wears the guild's name, and its emblem when it has one.
    const g = q.social.guilds.byCharacter(c.id);
    const e = g?.emblem;
    const guild = g && (e ? [g.name, e.shape, e.back, e.mark, e.color] : [g.name]);
    const orbs = q.buffs.value(Effect.combo) - 1;
    const look = lookKey(c, riding(q));
    // A monster's hold on the player shows over them while it lasts.
    const ailing: [number, number][] = [];
    for (const [id, a] of q.ailments) if (a.until > now) ailing.push([id, a.level]);
    const info = JSON.stringify(
      trim([c.name, appearance(c), look, guild ?? 0, ailing.length ? ailing : 0, q.seat?.chair ?? 0]),
    );
    const old = lastPlayer.get(c);
    const entry = moving(
      old,
      c.id,
      x,
      y,
      playerAct(b.stance, c.hp > 0),
      b.stance & 1,
      Math.max(0, orbs),
      info,
    );
    if (entry !== old) lastPlayer.set(c, entry);
    players.push(entry);
  }
  const mobs: Entry[] = [];
  for (const m of field.mobs.values()) {
    const { x, y } = m.position;
    const old = lastMob.get(m);
    const entry = moving(old, m.oid, x, y, m.hp, mobCode(m.stance), m.stance & 1, mobInfo(m, data));
    if (entry !== old) lastMob.set(m, entry);
    mobs.push(entry);
  }
  const drops: Entry[] = [];
  for (const d of field.drops.values()) {
    // Drops stay put. Only newcomers in the first 1.5 s see the toss.
    const fresh = now - d.created < 1500;
    let saved = lastDrop.get(d);
    if (!saved || saved.fresh !== fresh) {
      const { x, y } = d.position;
      const head = [x, y, d.item, d.item ? 0 : d.amount];
      if (fresh) head.push(d.origin.x, d.origin.y);
      saved = { fresh, entry: { id: d.oid, x, y, info: JSON.stringify(head) } };
      lastDrop.set(d, saved);
    }
    drops.push(saved.entry);
  }
  // Pets keep a stable key when their leader changes. Each player also
  // has at most one summon, one stall and one door.
  const companions: Entry[] = [];
  for (const q of field.players.values())
    for (const v of q.companions.views())
      companions.push({
        id: v.key ?? q.c.id * 4 + v.kind,
        x: v.x,
        y: v.y,
        row: [v.x, v.y, v.act, v.left ? 1 : 0],
        info: JSON.stringify(v.hat ? [v.kind, v.template, v.name, v.hat] : [v.kind, v.template, v.name]),
      });
  for (const [owner, at] of field.doors)
    companions.push({
      id: owner * 4 + 2,
      x: at.x,
      y: at.y,
      row: [at.x, at.y, at.town ? 1 : 0, 0],
      info: JSON.stringify([2, 2311002, '']),
    });
  // Smokescreens take ids below every game room's.
  for (const [owner, mist] of field.mists) {
    if (mist.until <= now) continue;
    const id = -(2 ** 30) - owner;
    companions.push({
      id,
      x: mist.x,
      y: mist.y,
      row: [mist.x, mist.y, 0, 0],
      // A monster's poison mist has its skill (131) and level; a Shadower's smokescreen, its own skill.
      info: JSON.stringify(
        mist.poison
          ? [5, 131, '', Math.round((mist.right - mist.left) / 2), mist.level ?? 1]
          : [5, 4221006, '', Math.round((mist.right - mist.left) / 2)],
      ),
    });
  }
  for (const [owner, stall] of field.stalls) {
    const { x, y } = stall.owner.body.position;
    companions.push({
      id: owner * 4 + 3,
      x,
      y,
      row: [x, y, stall.visitors, 0],
      info: JSON.stringify([3, stall.permit, stall.description]),
    });
  }
  for (const [owner, game] of field.games) {
    const { x, y } = game.owner.body.position;
    // Rooms take negative ids, so a stall closed and a room opened by the same owner never share one.
    const act = game.playing ? 3 : game.visitor ? 2 : 1;
    companions.push({
      id: -(owner + 1),
      x,
      y,
      row: [x, y, act, 0],
      info: JSON.stringify([4, game.set, game.title]),
    });
  }
  const built = { stamp, players, mobs, drops, companions };
  cache.set(field, built);
  return built;
}

/** How far around a player things are sent: about a screen each way. */
const viewX = 1100,
  viewY = 800;
type Kind = 'players' | 'mobs' | 'drops' | 'companions';
const kinds: [Kind, string][] = [
  ['players', 'p'],
  ['mobs', 'm'],
  ['drops', 'd'],
  ['companions', 'c'],
];
const writer = new ByteWriter();
/** What one player's browser knows: each thing in its last frame as it was sent. */
export class Viewer {
  private readonly known: Record<Kind, Map<number, Entry>> = {
    players: new Map(),
    mobs: new Map(),
    drops: new Map(),
    companions: new Map(),
  };
  /** Whether nothing has changed since the last frame sent. */
  private still = false;
  reset() {
    for (const [kind] of kinds) this.known[kind].clear();
    this.still = false;
  }
  /**
   * The encoded frame for a viewer at this point, or nothing when nothing
   * changed again: one empty frame goes out so motion settles. Own is the
   * viewer's own movement as JSON, when it has to be sent.
   *
   * It holds the time; for players, monsters and companions in turn, a row for
   * each that changed and a 0; then the rest as JSON, when there is any. A row
   * has a byte that says which numbers changed, plus 1, how far its id is from
   * the row's before, and how far each of those numbers moved.
   */
  frame(f: FieldFrame, at: { x: number; y: number }, t: number, own?: string): Uint8Array | undefined {
    let rest = own ? `,"y":${own}` : '',
      moved = false;
    writer.start();
    writer.count(t);
    for (const [kind, key] of kinds) {
      const known = this.known[kind];
      let infos = '',
        seen = 0,
        last = 0;
      for (const e of f[kind]) {
        if (Math.abs(at.x - e.x) >= viewX || Math.abs(at.y - e.y) >= viewY) continue;
        seen++;
        const old = known.get(e.id);
        if (old === e) continue;
        const { row } = e;
        if (row) {
          let changed = 0;
          for (let i = 0; i < row.length; i++) if (row[i] !== (old?.row?.[i] ?? 0)) changed |= 1 << i;
          if (changed || !old) {
            moved = true;
            writer.count(changed + 1);
            writer.number(e.id - last);
            last = e.id;
            for (let i = 0; i < row.length; i++)
              if (changed & (1 << i)) writer.number(row[i]! - (old?.row?.[i] ?? 0));
          }
        }
        // A drop never changes; its release point only stops being sent to newcomers.
        if (row ? old?.info !== e.info : !old) infos += (infos && ',') + `"${e.id}":${e.info}`;
        known.set(e.id, e);
      }
      if (kind !== 'drops') writer.count(0);
      if (infos) rest += `,"${key}i":{${infos}}`;
      // Everything seen now is known, so any more known than seen has gone.
      if (known.size === seen) continue;
      const here = new Set<number>();
      for (const e of f[kind])
        if (Math.abs(at.x - e.x) < viewX && Math.abs(at.y - e.y) < viewY) here.add(e.id);
      const gone: number[] = [];
      for (const id of known.keys()) if (!here.has(id)) gone.push(id);
      for (const id of gone) known.delete(id);
      if (gone.length) rest += `,"${key}x":[${gone.join(',')}]`;
    }
    if (!moved && !rest) {
      if (this.still) return;
      this.still = true;
    } else this.still = false;
    if (rest) writer.raw(Buffer.from(`{${rest.slice(1)}}`));
    return writer.finish();
  }
}
