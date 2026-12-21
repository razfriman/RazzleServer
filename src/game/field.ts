import type { LiveSettings } from '../server/settings.ts';
import { tickMonster } from './events.ts';
import { EventHost } from './gmevents.ts';
import { Social } from './social.ts';
import type { Instance } from './instance.ts';
import type { Item } from './character.ts';
import { Writer, type Point } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';
import { permanent, remote, type Body } from '../protocol/character.ts';
import { point, type Data, type Spawn, type MapInfo, type MobInfo } from './data.ts';
import type { Merchant } from './merchant.ts';
import type { MiniGame } from './minigame.ts';
import type { Player } from './player.ts';
import type { World } from '../config.ts';
import type { LootTable } from './loot.ts';
import { Reactors, type ReactorKind, type ReactorSpawn } from './reactors.ts';
import type { Busy, MobShow } from './mobai.ts';

export const near = (a: Point, b: Point, radius: number) => Math.hypot(a.x - b.x, a.y - b.y) <= radius;
export interface Mob extends Body {
  oid: number;
  spawn: Spawn;
  info: MobInfo;
  hp: number;
  damage: Map<number, number>;
  frozenUntil?: number;
  /** When it was last hit and by which character, for the controller to react. */
  hitAt?: number;
  hitBy?: number;
  /** When a blow last hit hard enough to knock it back. */
  knockAt?: number;
  poisonUntil?: number;
  poisonDamage?: number;
  lastTick?: number;
  nextSkill?: number;
  guardUntil?: number;
  guard?: number;
  /** Blinded, by Panic or a Marksman's Blind: its touch often misses. */
  blindUntil?: number;
  /** How much of its touch's accuracy blindness takes, in percent. */
  blindness?: number;
  /** Slowed by Hamstring, to this percent of its speed. */
  slowUntil?: number;
  slowness?: number;
  /** Taunted: harder to hurt, but worth this percent more EXP and drops. */
  tauntUntil?: number;
  taunt?: number;
  /** A monster the party protects, such as the Moon Bunny: players cannot hurt it, nor it them. */
  friendly?: boolean;
  /** Its MP, for its attacks and skills; full when it spawns. */
  mp?: number;
  /** An attack or skill it is in the middle of: it stands still until then. */
  busy?: Busy;
  nextAttack?: number;
  /** When each of its skills may be used again. */
  skillReady?: Map<number, number>;
  /** Its own and its neighbours' power-ups, by mob skill (100 to 103): the percent, until when. */
  boosts?: Map<number, { x: number; until: number }>;
  /** The monster that summoned it. */
  summoner?: number;
}
export interface Mist {
  x: number;
  y: number;
  /** The covered box around the centre. */
  left: number;
  top: number;
  right: number;
  bottom: number;
  until: number;
  /** The caster's party, when the caster is in one. */
  party?: number;
  /** A monster's poison mist: the HP it takes each second, and its skill level. */
  poison?: number;
  level?: number;
}
export interface Drop {
  oid: number;
  owner: number;
  source: number;
  /** Where the drop rests, on the foothold below where it was released. */
  position: Point;
  /** Where it was released: the monster or player it came from. */
  origin: Point;
  item: number;
  amount: number;
  created: number;
  instance?: Item;
  /** Thrown down by a player: pets leave it unless they wear Magic Scales. */
  thrown?: boolean;
}

function mobPacket(m: Mob, control = false, fresh = false) {
  const w = new Writer(control ? Out.MobControlRequest : Out.MobEnterField);
  if (control) w.u8(1);
  return w
    .i32(m.oid)
    .i32(m.spawn.MapleId)
    .point(m.position)
    .u8(m.stance)
    .i16(m.foothold)
    .i16(m.spawn.Foothold ?? m.foothold)
    .u8(fresh ? 254 : 255)
    .zeros(17);
}
function npcPacket(oid: number, n: Spawn, control = false) {
  const w = new Writer(control ? Out.NpcControlRequest : Out.NpcEnterField);
  if (control) w.u8(1);
  return w
    .i32(oid)
    .i32(n.MapleId)
    .point(point(n.Position))
    .bool(!n.FacesLeft)
    .i16(n.Foothold ?? 0)
    .i16(n.MinimumClickX ?? 0)
    .i16(n.MaximumClickX ?? 0);
}
function dropPacket(d: Drop, existing = false) {
  const w = new Writer(Out.DropEnterField)
    .u8(existing ? 2 : 1)
    .i32(d.oid)
    .bool(!d.item)
    .i32(d.item || d.amount)
    .i32(d.owner)
    .u8(d.owner ? 0 : 2)
    .point(d.position)
    .i32(d.source);
  // The client flies a new drop in an arc from its origin to its resting place.
  if (!existing) w.point(d.origin).i16(0);
  if (d.item) w.i64(permanent);
  return w.u8(0);
}

export class Channel {
  /** Settings administrators can change while the server runs, when a runtime provides them. */
  settings?: LiveSettings;
  /** Told of anything that goes wrong in one map, player or event, which is then skipped. */
  failed: (where: string, error: unknown) => void = (where, error) => console.error(where, error);
  /** Run one part of the world, so its failure never stops the others. */
  guard(where: string, work: () => void) {
    try {
      work();
      return true;
    } catch (e) {
      this.failed(where, e);
      return false;
    }
  }
  /** The reactors a map places, from the client archive when one is installed. */
  reactors?: (map: number) => ReactorSpawn[];
  /** One reactor's kind by id, for reactors a quest places itself. */
  reactorKind?: (id: number) => ReactorKind | undefined;
  readonly fields = new Map<number, Field>();
  readonly online = new Map<string, Player>();
  readonly world: World;
  readonly index: number;
  readonly data: Data;
  readonly loot: LootTable;
  readonly instances = new Set<Instance>();
  /** The game master event open on this channel, if any. */
  readonly events: EventHost = new EventHost(this);
  readonly social: Social;
  readonly now: () => number;
  readonly random: () => number;
  constructor(
    world: World,
    index: number,
    data: Data,
    loot: LootTable,
    social = new Social(),
    now = Date.now,
    random = Math.random,
  ) {
    this.social = social;
    this.now = now;
    this.random = random;
    this.world = world;
    this.index = index;
    this.data = data;
    this.loot = loot;
  }
  field(id: number) {
    let f = this.fields.get(id);
    if (!f) {
      const info = this.data.maps.get(id);
      if (!info) return;
      f = new Field(this, info, id);
      this.fields.set(id, f);
    }
    return f;
  }
  tick(now: number) {
    for (const instance of this.instances)
      if (!this.guard('Party quest or event run failed; ending it', () => instance.tick(now)))
        this.guard('Ending a failed run', () => instance.cancel());
    this.guard('Game master event failed', () => this.events.tick(now));
    for (const [id, f] of this.fields) {
      if (!f.players.size && now - f.emptySince > 120000 && !f.waiting.size && !f.doors.size)
        this.fields.delete(id);
      else this.guard(`Map ${id} failed`, () => f.tick(now));
    }
  }
}

// All mutations of a live field run synchronously on its owning channel.
export class Field {
  readonly players = new Map<number, Player>();
  readonly doors = new Map<number, Writer>();
  /** Where each open Mystic Door stands, by its caster, and whether this is the town end. */
  readonly doorSpots = new Map<number, { x: number; y: number; town: boolean }>();
  /** Shadowers' smokescreens, by caster: inside one, the caster's party takes no damage. */
  readonly mists = new Map<number, Mist>();
  readonly stalls = new Map<number, Merchant>();
  /** Omok and Match Cards rooms, by their owner. */
  readonly games = new Map<number, MiniGame>();
  readonly mobs = new Map<number, Mob>();
  readonly npcs = new Map<number, Spawn>();
  readonly drops = new Map<number, Drop>();
  readonly reactors: Reactors;
  /** Spawn points whose monster was killed, with the time it died. */
  readonly waiting = new Map<Spawn, number>();
  /** Whether the map's monsters come back; a party quest stage cleared by killing them all turns this off. */
  respawn = true;
  /** Whether the map's monsters drop anything; a party quest stage may hold their loot back. */
  loot = true;
  /** Which of the map's spawn points may bring their monster back; all of them when unset. */
  allow?: (s: Spawn) => boolean;
  /** When a spawn point's monster comes back, at the world's spawn rate. */
  private due(s: Spawn, died: number) {
    const rate = this.channel.world.SpawnRate;
    return rate > 0 ? died + ((s.RespawnTime || 7) * 1000) / rate : Infinity;
  }
  readonly info: MapInfo;
  readonly channel: Channel;
  musicUntil = 0;
  weatherUntil = 0;
  emptySince: number;
  controller?: Player;
  private next = 100000;
  /** A fresh object id, for something placed in the field. */
  oid() {
    return this.next++;
  }
  readonly id: number;
  /** The party quest this private copy of a map belongs to. */
  quest?: Instance;
  constructor(channel: Channel, info: MapInfo, id = -1) {
    this.channel = channel;
    this.emptySince = channel.now();
    this.info = info;
    this.id = id;
    for (const n of info.Npcs) this.npcs.set(this.next++, n);
    for (const s of info.SpawnPoints) this.spawn(s);
    this.reactors = new Reactors(this, id >= 0 ? (channel.reactors?.(id) ?? []) : [], () => this.next++);
  }
  broadcast(w: Writer, except?: Player) {
    // Packets are read, never changed, so every player can share one.
    for (const player of this.players.values()) if (player !== except) player.send(w);
  }
  join(p: Player) {
    for (const other of this.players.values()) {
      p.send(remote(other.c, other.body));
      other.companions.show(p);
    }
    this.broadcast(remote(p.c, p.body));
    this.players.set(p.c.id, p);
    p.companions.show();
    for (const door of this.doors.values()) p.send(door);
    for (const shop of this.stalls.values()) p.send(shop.announce());
    for (const m of this.mobs.values()) p.send(mobPacket(m));
    for (const [oid, n] of this.npcs) p.send(npcPacket(oid, n));
    for (const d of this.drops.values()) p.send(dropPacket(d, true));
    if (!this.controller) this.assign(p);
  }
  private assign(p?: Player) {
    this.controller = p;
    if (!p) return;
    for (const m of this.mobs.values()) p.send(mobPacket(m, true));
    for (const [oid, n] of this.npcs) p.send(npcPacket(oid, n, true));
  }
  leave(p: Player) {
    if (!this.players.delete(p.c.id)) return;
    for (const mob of this.mobs.values()) mob.damage.delete(p.c.id);
    this.broadcast(new Writer(Out.RemotePlayerLeaveField).i32(p.c.id));
    if (this.controller === p) this.assign(this.players.values().next().value);
    if (!this.players.size) this.emptySince = this.channel.now();
  }
  /** Bring a monster here, unless the field is full; the monster, if it came. */
  summon(id: number, position: Point, foothold: number) {
    if (this.mobs.size >= this.info.SpawnPoints.length + 60 || !this.channel.data.mobs.has(id)) return;
    return this.spawn({ MapleId: id, Position: { X: position.x, Y: position.y }, Foothold: foothold });
  }
  /** Show every player here a monster's attack or skill. */
  show(event: MobShow) {
    for (const q of this.players.values()) q.show?.(event);
  }
  spawn(spawn: Spawn) {
    const info = this.channel.data.mobs.get(spawn.MapleId);
    if (!info?.MaxHealth) return;
    // A summoning (summon type 12 in v55's data, as Horntail and his two heads
    // use) hatches at once into the monsters it brings on death.
    if (info.SummonType === 12 && info.DeathSummons?.length) {
      for (const id of info.DeathSummons) this.summon(id, point(spawn.Position), spawn.Foothold ?? 0);
      return;
    }
    const mob: Mob = {
      damage: new Map(),
      oid: this.next++,
      spawn,
      info,
      hp: info.MaxHealth,
      position: point(spawn.Position),
      stance: spawn.FacesLeft ? 3 : 2,
      foothold: spawn.Foothold ?? 0,
    };
    this.mobs.set(mob.oid, mob);
    if (this.players.size) this.broadcast(mobPacket(mob, false, true));
    this.controller?.send(mobPacket(mob, true));
    return mob;
  }
  kill(m: Mob) {
    this.mobs.delete(m.oid);
    for (const id of m.info.DeathSummons ?? []) this.summon(id, m.position, m.foothold);
    this.broadcast(new Writer(Out.MobLeaveField).i32(m.oid).u8(1).zeros(16));
    if (this.respawn && this.info.SpawnPoints.includes(m.spawn))
      this.waiting.set(m.spawn, this.channel.now());
  }
  /** Take monsters away without a kill: no EXP, loot or respawn. All of them when no test is given. */
  remove(test: (m: Mob) => boolean = () => true) {
    for (const m of [...this.mobs.values()]) {
      if (!test(m)) continue;
      this.mobs.delete(m.oid);
      this.waiting.delete(m.spawn);
      this.broadcast(new Writer(Out.MobLeaveField).i32(m.oid).u8(0).zeros(16));
    }
  }
  /** Bring back every allowed spawn point's monster that is not on the map now. */
  refill() {
    const alive = new Set([...this.mobs.values()].map((m) => m.spawn));
    for (const s of this.info.SpawnPoints)
      if (!alive.has(s) && (this.allow?.(s) ?? true)) {
        this.waiting.delete(s);
        this.spawn(s);
      }
  }
  // Like the client, rest a drop on the first foothold at or below 50 units
  // above the release point, keeping the point when none lies beneath it.
  ground(at: Point): Point {
    let best: number | undefined;
    for (const { Line } of this.info.Footholds) {
      const a = point(Line.Start),
        b = point(Line.End);
      if (a.x === b.x || at.x < Math.min(a.x, b.x) || at.x > Math.max(a.x, b.x)) continue;
      const y = Math.round(a.y + ((b.y - a.y) * (at.x - a.x)) / (b.x - a.x));
      if (y >= at.y - 50 && (best === undefined || y < best)) best = y;
    }
    return { x: at.x, y: best ?? at.y };
  }
  drop(
    owner: number,
    source: number,
    position: Point,
    item: number,
    amount: number,
    instance?: Item,
    origin: Point = position,
    thrown?: boolean,
  ) {
    if (this.drops.size >= 200 || amount <= 0) return false;
    const d: Drop = {
      oid: this.next++,
      owner,
      source,
      position: this.ground(position),
      origin,
      item,
      amount,
      instance,
      created: this.channel.now(),
      ...(thrown && { thrown }),
    };
    this.drops.set(d.oid, d);
    this.broadcast(dropPacket(d));
    // An item a player drops onto an altar is taken by it.
    const dropper = this.players.get(source);
    if (
      dropper &&
      item &&
      (this.quest?.dropped?.(dropper, this, item, d.position) ||
        this.reactors.dropped(dropper, item, amount, d.position))
    )
      this.removeDrop(d.oid);
    return true;
  }
  /** Bring an NPC into the map, as when a quest calls one up. */
  addNpc(id: number, x: number, y: number, facesLeft = false) {
    for (const [oid, n] of this.npcs) if (n.MapleId === id) return oid;
    const n = {
      MapleId: id,
      Position: { X: x, Y: y },
      FacesLeft: facesLeft,
      MinimumClickX: x - 50,
      MaximumClickX: x + 50,
    };
    const oid = this.next++;
    this.npcs.set(oid, n);
    this.broadcast(npcPacket(oid, n));
    return oid;
  }
  removeDrop(oid: number, picker = 0) {
    this.drops.delete(oid);
    this.broadcast(
      new Writer(Out.DropLeaveField)
        .u8(picker ? 2 : 0)
        .i32(oid)
        .i32(picker),
    );
  }
  tick(now: number) {
    this.reactors.tick(now);
    if (this.players.size)
      for (const m of this.mobs.values())
        if (m.poisonUntil || m.info.ManaRecovery) tickMonster(this, m, now);
    if (this.musicUntil && this.musicUntil <= now) {
      this.musicUntil = 0;
      this.broadcast(new Writer(Out.JukeboxEffect).i32(0));
    }
    if (this.weatherUntil && this.weatherUntil <= now) {
      this.weatherUntil = 0;
      this.broadcast(new Writer(Out.WeatherEffect).bool(false).i32(0));
    }
    // A copy: a player warped during their tick may come straight back to this map.
    for (const p of [...this.players.values()]) {
      this.channel.guard(`Player ${p.c.id} failed on map ${this.id}`, () => {
        p.tick(now);
        if (p.trade && p.trade.expires <= now) p.trade.close();
      });
    }
    for (const [s, died] of this.waiting)
      if (now >= this.due(s, died)) {
        this.waiting.delete(s);
        if (this.allow?.(s) ?? true) this.spawn(s);
      }
    for (const d of this.drops.values()) if (now - d.created >= 90000) this.removeDrop(d.oid);
  }
}
