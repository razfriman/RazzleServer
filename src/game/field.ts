import { Writer, type Point } from '../protocol/packet.ts';
import { Broadcast } from '../protocol/transport.ts';
import { Out } from '../protocol/opcodes.ts';
import { permanent, remote, type Body } from '../protocol/character.ts';
import { point, type Data, type Spawn, type MapInfo, type MobInfo } from './data.ts';
import type { Merchant } from './merchant.ts';
import type { Player } from './player.ts';
import type { World } from '../config.ts';
import type { LootTable } from './loot.ts';

export const near = (a: Point, b: Point, radius: number) => Math.hypot(a.x - b.x, a.y - b.y) <= radius;
export interface Mob extends Body {
  oid: number;
  spawn: Spawn;
  info: MobInfo;
  hp: number;
  damage: Map<number, number>;
}
interface Drop {
  oid: number;
  owner: number;
  source: number;
  position: Point;
  item: number;
  amount: number;
  created: number;
}

function mobPacket(m: Mob, control = false, fresh = false) {
  const w = new Writer(control ? Out.MobControlRequest : Out.MobEnterField);
  if (control) w.u8(1);
  return w
    .i32(m.oid)
    .i32(m.spawn.MapleId)
    .point(m.position)
    .u8(m.stance)
    .i16(0)
    .i16(m.foothold)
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
  if (!existing) w.point(d.position).i16(0);
  if (d.item) w.i64(permanent);
  return w.u8(0);
}

export class Channel {
  readonly fields = new Map<number, Field>();
  readonly online = new Map<string, Player>();
  readonly world: World;
  readonly index: number;
  readonly data: Data;
  readonly loot: LootTable;
  readonly random: () => number;
  constructor(world: World, index: number, data: Data, loot: LootTable, random = Math.random) {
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
      f = new Field(this, info);
      this.fields.set(id, f);
    }
    return f;
  }
  tick(now: number) {
    for (const [id, f] of this.fields) {
      if (!f.players.size && now - f.emptySince > 120000 && !f.waiting.size) this.fields.delete(id);
      else f.tick(now);
    }
  }
}

// All mutations of a live field run synchronously on its owning channel.
export class Field {
  readonly players = new Map<number, Player>();
  readonly stalls = new Map<number, Merchant>();
  readonly mobs = new Map<number, Mob>();
  readonly npcs = new Map<number, Spawn>();
  readonly drops = new Map<number, Drop>();
  readonly waiting = new Map<Spawn, number>();
  readonly info: MapInfo;
  readonly channel: Channel;
  musicUntil = 0;
  weatherUntil = 0;
  emptySince = Date.now();
  controller?: Player;
  private next = 100000;
  constructor(channel: Channel, info: MapInfo) {
    this.channel = channel;
    this.info = info;
    for (const n of info.Npcs) this.npcs.set(this.next++, n);
    for (const s of info.SpawnPoints) this.spawn(s);
  }
  broadcast(w: Writer, except?: Player) {
    const shared = this.players.size > (except ? 2 : 1) ? new Broadcast(w) : w;
    for (const player of this.players.values()) if (player !== except) player.send(shared);
  }
  join(p: Player) {
    for (const other of this.players.values()) p.send(remote(other.c, other.body));
    this.broadcast(remote(p.c, p.body));
    this.players.set(p.c.id, p);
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
    if (!this.players.size) this.emptySince = Date.now();
  }
  private spawn(spawn: Spawn) {
    const info = this.channel.data.mobs.get(spawn.MapleId);
    if (!info?.MaxHealth) return;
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
  }
  kill(m: Mob) {
    this.mobs.delete(m.oid);
    this.broadcast(new Writer(Out.MobLeaveField).i32(m.oid).u8(1).zeros(16));
    this.waiting.set(m.spawn, Date.now() + (m.spawn.RespawnTime || 7) * 1000);
  }
  drop(owner: number, source: number, position: Point, item: number, amount: number) {
    if (this.drops.size >= 200 || amount <= 0) return false;
    const d = { oid: this.next++, owner, source, position, item, amount, created: Date.now() };
    this.drops.set(d.oid, d);
    this.broadcast(dropPacket(d));
    return true;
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
    if (this.musicUntil && this.musicUntil <= now) {
      this.musicUntil = 0;
      this.broadcast(new Writer(Out.JukeboxEffect).i32(0));
    }
    if (this.weatherUntil && this.weatherUntil <= now) {
      this.weatherUntil = 0;
      this.broadcast(new Writer(Out.WeatherEffect).bool(false).i32(0));
    }
    for (const p of this.players.values()) {
      p.buffs.tick(now);
      if (p.trade && p.trade.expires <= now) p.trade.close();
    }
    for (const [s, time] of this.waiting)
      if (now >= time) {
        this.waiting.delete(s);
        this.spawn(s);
      }
    for (const d of this.drops.values()) if (now - d.created >= 90000) this.removeDrop(d.oid);
  }
}
