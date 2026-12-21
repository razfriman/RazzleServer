// Frames for browser players. Each field builds its players, monsters and
// drops once a tick, with every row and every piece of static information
// already encoded. A viewer then picks what is in view and joins the strings,
// and gets names, looks and templates only for what is new to it.
import type { Field } from '../game/field.ts';
import type { Data } from '../game/data.ts';
import { tab, type Character, type Item } from '../game/character.ts';
import { mobActs } from '../client/wire.ts';
import { act as mobAct } from './mobs.ts';
import { Effect } from '../game/buffs.ts';
import { riding } from '../game/mounts.ts';

export function appearance(c: Character) {
  return [30020, 31040].includes(c.hair) ? 1 : [30000, 31050].includes(c.hair) ? 2 : 0;
}
/**
 * Identify the worn look for client art. Cash items cover the matching slot.
 * A mount and saddle show only while ridden, last.
 */
export function lookKey(
  c: Pick<Character, 'skin' | 'face' | 'hair'> & { items: Pick<Item, 'id' | 'slot'>[] },
  ride?: { mount: number; saddle: number },
) {
  const worn = new Map<number, number>();
  for (const i of c.items) if (i.slot < 0 && i.slot > -100) worn.set(i.slot, i.id);
  for (const i of c.items) if (i.slot <= -100) worn.set(i.slot + 100, i.id);
  const mounted = (id: number) => Math.floor(id / 10000) === 190 || Math.floor(id / 10000) === 191;
  const ids = [...worn.values()].filter((id) => tab(id) === 1 && !mounted(id)).sort((a, b) => a - b);
  return [
    c.skin,
    c.face,
    c.hair,
    ...ids.slice(0, ride ? 14 : 16),
    ...(ride ? [ride.mount, ride.saddle] : []),
  ].join('.');
}

interface Entry {
  id: number;
  x: number;
  y: number;
  /** The row as JSON. */
  row: string;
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
export const stances = { ladder: 14, rope: 16, prone: 10, jump: 6 } as const;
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
          : 0;
}
const mobCode = (stance: number) => mobActs.indexOf(mobAct(stance));

const cache = new WeakMap<Field, FieldFrame>();
/** The field's entries for this tick, built on first use. A stamp below 0 always rebuilds. */
export function fieldFrame(field: Field, data: Data, stamp: number): FieldFrame {
  const hit = cache.get(field);
  if (hit && stamp >= 0 && hit.stamp === stamp) return hit;
  const now = field.channel.now();
  const players: Entry[] = [];
  for (const q of field.players.values()) {
    const { body: b, c } = q;
    const { x, y } = b.position;
    // A guild member wears the guild's name, and its emblem when it has one.
    const g = q.social.guilds.byCharacter(c.id);
    const e = g?.emblem;
    const guild = g && (e ? [g.name, e.shape, e.back, e.mark, e.color] : [g.name]);
    const orbs = q.buffs.value(Effect.combo) - 1;
    const look = lookKey(c, riding(q));
    // A monster's hold on the player shows over them while it lasts.
    const ailing: [number, number][] = [];
    for (const [id, a] of q.ailments) if (a.until > now) ailing.push([id, a.level]);
    players.push({
      id: c.id,
      x,
      y,
      row: `[${c.id},${x},${y},${playerAct(b.stance, c.hp > 0)},${b.stance & 1}${orbs > 0 ? ',' + orbs : ''}]`,
      info: JSON.stringify(
        ailing.length
          ? [c.name, appearance(c), look, guild ?? 0, ailing]
          : guild
            ? [c.name, appearance(c), look, guild]
            : [c.name, appearance(c), look],
      ),
    });
  }
  const mobs: Entry[] = [];
  for (const m of field.mobs.values()) {
    const { x, y } = m.position;
    const template = m.spawn.MapleId;
    mobs.push({
      id: m.oid,
      x,
      y,
      row: `[${m.oid},${x},${y},${m.hp},${mobCode(m.stance)},${m.stance & 1}]`,
      info: JSON.stringify([
        template,
        data.names.Mobs[template] ?? 'Monster',
        m.info.MaxHealth,
        m.info.HpBarForeColor ? 2 : m.info.IsBoss ? 1 : 0,
        ...(m.info.Pushed && m.info.Pushed > 1 ? [m.info.Pushed] : []),
      ]),
    });
  }
  const drops: Entry[] = [];
  for (const d of field.drops.values()) {
    const { x, y } = d.position;
    const head = [x, y, d.item, d.item ? 0 : d.amount];
    drops.push({
      id: d.oid,
      x,
      y,
      row: String(d.oid),
      info: JSON.stringify(now - d.created < 1500 ? [...head, d.origin.x, d.origin.y] : head),
    });
  }
  // A player has at most one pet, one summon and one door, so the owner's id
  // and the kind make each one's id.
  const companions: Entry[] = [];
  for (const q of field.players.values())
    for (const v of q.companions.views())
      companions.push({
        id: q.c.id * 4 + v.kind,
        x: v.x,
        y: v.y,
        row: `[${q.c.id * 4 + v.kind},${v.x},${v.y},${v.act},${v.left ? 1 : 0}]`,
        info: JSON.stringify(v.hat ? [v.kind, v.template, v.name, v.hat] : [v.kind, v.template, v.name]),
      });
  for (const [owner, at] of field.doorSpots)
    companions.push({
      id: owner * 4 + 2,
      x: at.x,
      y: at.y,
      row: `[${owner * 4 + 2},${at.x},${at.y},${at.town ? 1 : 0},0]`,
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
      row: `[${id},${mist.x},${mist.y},0,0]`,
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
      row: `[${owner * 4 + 3},${x},${y},${stall.visitors},0]`,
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
      row: `[${-(owner + 1)},${x},${y},${act},0]`,
      info: JSON.stringify([4, game.set, game.title]),
    });
  }
  const built = { stamp, players, mobs, drops, companions };
  cache.set(field, built);
  return built;
}

/** What one player has seen: the ids in its last frame with their static information. */
export class Viewer {
  private players = new Map<number, string>();
  private mobs = new Set<number>();
  private drops = new Set<number>();
  private companions = new Map<number, string>();
  private last = '';
  private repeats = 0;
  reset() {
    this.players.clear();
    this.mobs.clear();
    this.drops.clear();
    this.companions.clear();
    this.last = '';
    this.repeats = 0;
  }
  /**
   * The encoded frame for a viewer at this point, or nothing when it would
   * repeat the previous one again: one copy goes out so motion settles.
   */
  frame(f: FieldFrame, at: { x: number; y: number }, t: number): string | undefined {
    const visible = (e: Entry) => Math.abs(at.x - e.x) < 1100 && Math.abs(at.y - e.y) < 800;
    const p: string[] = [],
      pi: string[] = [],
      m: string[] = [],
      mi: string[] = [],
      d: string[] = [],
      di: string[] = [],
      c: string[] = [],
      ci: string[] = [];
    const players = new Map<number, string>();
    for (const e of f.players)
      if (visible(e)) {
        p.push(e.row);
        players.set(e.id, e.info);
        if (this.players.get(e.id) !== e.info) pi.push(`"${e.id}":${e.info}`);
      }
    const mobs = new Set<number>();
    for (const e of f.mobs)
      if (visible(e)) {
        m.push(e.row);
        mobs.add(e.id);
        if (!this.mobs.has(e.id)) mi.push(`"${e.id}":${e.info}`);
      }
    const drops = new Set<number>();
    for (const e of f.drops)
      if (visible(e)) {
        d.push(e.row);
        drops.add(e.id);
        if (!this.drops.has(e.id)) di.push(`"${e.id}":${e.info}`);
      }
    const companions = new Map<number, string>();
    for (const e of f.companions)
      if (visible(e)) {
        c.push(e.row);
        companions.set(e.id, e.info);
        if (this.companions.get(e.id) !== e.info) ci.push(`"${e.id}":${e.info}`);
      }
    this.players = players;
    this.mobs = mobs;
    this.drops = drops;
    this.companions = companions;
    let body = `"p":[${p.join(',')}],"m":[${m.join(',')}],"d":[${d.join(',')}]`;
    if (pi.length) body += `,"pi":{${pi.join(',')}}`;
    if (mi.length) body += `,"mi":{${mi.join(',')}}`;
    if (di.length) body += `,"di":{${di.join(',')}}`;
    if (c.length) body += `,"c":[${c.join(',')}]`;
    if (ci.length) body += `,"ci":{${ci.join(',')}}`;
    if (body === this.last) {
      if (++this.repeats > 1) return;
    } else {
      this.last = body;
      this.repeats = 0;
    }
    return `{"type":"frame","t":${t},${body}}`;
  }
}
