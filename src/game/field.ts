import type { LiveSettings } from '../server/settings.ts';
import { tickMonster } from './events.ts';
import { EventHost } from './gmevents.ts';
import { Social } from './social.ts';
import type { Instance } from './instance.ts';
import type { Item } from './character.ts';
import { point, type Data, type Spawn, type MapInfo, type MobInfo, type Point } from './data.ts';
import type { Signal } from './signals.ts';
import type { Merchant } from './merchant.ts';
import type { MiniGame } from './minigame.ts';
import type { Player } from './player.ts';
import type { World } from '../config.ts';
import type { LootTable } from './loot.ts';
import { TICKS } from '../client/physics.ts';
import { dice, type Dice } from './dice.ts';
import { gait, Herd } from './herd.ts';
import { terrain, walls } from './terrain.ts';
import { Reactors, type ReactorKind, type ReactorSpawn } from './reactors.ts';
import { mobMind, type Busy, type MobLook, type MobShow } from './mobai.ts';

export const near = (a: Point, b: Point, radius: number) => Math.hypot(a.x - b.x, a.y - b.y) <= radius;
/** Where something stands and how it is posed. */
export interface Body {
  position: Point;
  stance: number;
  foothold: number;
}
export interface Mob extends Body {
  oid: number;
  spawn: Spawn;
  info: MobInfo;
  hp: number;
  damage: Map<number, number>;
  frozenUntil?: number;
  /** When it was last hit and by which character, for it to react. */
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
  /** How a monster moves and how long its actions last, from the client archive when one is installed. */
  look: MobLook = () => undefined;
  readonly fields = new Map<number, Field>();
  /** Every map with someone on it, private copies included: only these have monsters to move. */
  readonly awake = new Set<Field>();
  readonly online = new Map<string, Player>();
  readonly world: World;
  readonly index: number;
  readonly data: Data;
  readonly loot: LootTable;
  expBonus = 1;
  dropBonus = 1;
  readonly conversations = new Map<number, import('../scripts/dialogue.ts').Script>();
  readonly instances = new Set<Instance>();
  /** The game master event open on this channel, if any. */
  readonly events: EventHost = new EventHost(this);
  readonly social: Social;
  readonly now: () => number;
  /** Every roll made on this channel. */
  readonly random: Dice;
  constructor(
    world: World,
    index: number,
    data: Data,
    loot: LootTable,
    social = new Social(),
    now = Date.now,
    random = dice(),
  ) {
    this.social = social;
    this.now = now;
    this.random = random;
    this.world = world;
    this.index = index;
    this.data = data;
    this.loot = loot;
  }
  /** Only public fields receive edits. Instances continue to use the shipped definitions. */
  readonly overrides = new Map<number, MapInfo>();
  field(id: number) {
    let f = this.fields.get(id);
    if (!f) {
      const info = this.overrides.get(id) ?? this.data.maps.get(id);
      if (!info) return;
      f = new Field(this, info, id);
      this.fields.set(id, f);
    }
    return f;
  }
  /** Move the monsters by one step of the clock, TICKS times a second. */
  step(now: number) {
    for (const f of [...this.awake]) this.guard(`Monsters on map ${f.id} failed`, () => f.step(now));
  }
  /** Once a second: events, respawns, ships and private copies of maps. */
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
  /** Where each open Mystic Door stands, by its caster, and whether this is the town end. */
  readonly doors = new Map<number, { x: number; y: number; town: boolean }>();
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
  due(s: Spawn, died: number) {
    const rate = this.channel.world.SpawnRate;
    return rate > 0 ? died + ((s.RespawnTime || 7) * 1000) / rate : Infinity;
  }
  info: MapInfo;
  readonly channel: Channel;
  musicUntil = 0;
  weatherUntil = 0;
  emptySince: number;
  private herd: Herd;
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
    this.herd = this.makeHerd();
    this.reactors = new Reactors(this, id >= 0 ? (channel.reactors?.(id) ?? []) : [], () => this.next++);
    for (const spawn of info.additions ?? []) this.reactors.add(spawn, this.oid());
  }
  private makeHerd() {
    const { info, channel } = this;
    return new Herd(
      terrain(info),
      walls(info),
      (mob) => {
        const seen = channel.look(mob);
        return seen ? gait(seen.speed, seen.flySpeed, seen.actions) : gait();
      },
      (player) => {
        const p = this.players.get(player);
        return p && p.c.hp > 0 ? p.body.position : undefined;
      },
      channel.random,
    );
  }
  /** Replace only the edited templates. Keep live HP, drops, quests and respawn clocks. */
  revise(info: MapInfo) {
    const old = this.info;
    this.info = info;
    for (const [id, n] of this.npcs)
      if (old.Npcs.includes(n) && !info.Npcs.includes(n)) this.npcs.delete(id);
    for (const n of info.Npcs) if (!old.Npcs.includes(n)) this.npcs.set(this.oid(), n);
    for (const s of old.SpawnPoints)
      if (!info.SpawnPoints.includes(s)) {
        this.remove((m) => m.spawn === s);
        this.waiting.delete(s);
      }
    for (const s of info.SpawnPoints) if (!old.SpawnPoints.includes(s)) this.spawn(s);
    for (const [id, r] of this.reactors.list)
      if (old.additions?.includes(r.spawn) && !info.additions?.includes(r.spawn))
        this.reactors.remove(id);
    for (const r of info.additions ?? [])
      if (!old.additions?.includes(r)) this.reactors.add(r, this.oid());
    if (info.Footholds !== old.Footholds) this.herd = this.makeHerd();
    if (
      info.Footholds !== old.Footholds ||
      info.climbs !== old.climbs ||
      info.Portals !== old.Portals ||
      info.music !== old.music
    )
      this.broadcast({ type: 'terrain' });
    else if (info.Npcs !== old.Npcs) this.broadcast({ type: 'npcs' });
  }
  zone(at: Point, kind: 'safe' | 'restricted') {
    return this.info.zones?.some(
      (z) => z.kind === kind && z.x <= at.x && at.x <= z.x2 && z.y <= at.y && at.y <= z.y2,
    );
  }
  broadcast(signal: Signal, except?: Player) {
    for (const player of this.players.values()) if (player !== except) player.send(signal);
  }
  join(p: Player) {
    this.players.set(p.c.id, p);
    p.companions.arrive();
    this.channel.awake.add(this);
  }
  leave(p: Player) {
    if (!this.players.delete(p.c.id)) return;
    for (const mob of this.mobs.values()) mob.damage.delete(p.c.id);
    if (this.players.size) return;
    this.channel.awake.delete(this);
    this.emptySince = this.channel.now();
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
    return mob;
  }
  kill(m: Mob) {
    this.mobs.delete(m.oid);
    for (const id of m.info.DeathSummons ?? []) this.summon(id, m.position, m.foothold);
    if (this.respawn && this.info.SpawnPoints.includes(m.spawn))
      this.waiting.set(m.spawn, this.channel.now());
  }
  /** Take monsters away without a kill: no EXP, loot or respawn. All of them when no test is given. */
  remove(test: (m: Mob) => boolean = () => true) {
    for (const m of [...this.mobs.values()]) {
      if (!test(m)) continue;
      this.mobs.delete(m.oid);
      this.waiting.delete(m.spawn);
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
    this.broadcast({ type: 'npcs' });
    return oid;
  }
  removeDrop(oid: number, picker = 0) {
    this.drops.delete(oid);
    if (picker) this.broadcast({ type: 'pickup', id: oid, by: picker });
  }
  /** Move the monsters, and let them attack. */
  step(now: number) {
    this.herd.step(this.mobs.values(), now, 1 / TICKS);
    mobMind(this, now, this.channel.look);
  }
  tick(now: number) {
    this.reactors.tick(now);
    if (this.players.size)
      for (const m of this.mobs.values()) if (m.poisonUntil || m.info.ManaRecovery) tickMonster(m, now);
    if (this.musicUntil && this.musicUntil <= now) {
      this.musicUntil = 0;
      this.broadcast({ type: 'jukebox', item: 0, name: '' });
    }
    if (this.weatherUntil && this.weatherUntil <= now) {
      this.weatherUntil = 0;
      this.broadcast({ type: 'weather', item: 0, text: '' });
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
