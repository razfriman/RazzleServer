import type { Player } from '../game/player.ts';
import { point } from '../game/data.ts';
import { tab, type Character } from '../game/character.ts';
import { experience } from '../game/experience.ts';
import { In, Out } from '../protocol/opcodes.ts';
import { statBits } from '../protocol/character.ts';
import { Reader, Writer } from '../protocol/packet.ts';
import type { Outgoing } from '../protocol/transport.ts';
import { canLearn } from '../game/jobs.ts';
import { Motion, terrain, landing, walls } from './physics.ts';
import { equipped } from '../game/equipment.ts';
import type { Act, Command, Event, MapView, Point, Frame } from './messages.ts';
import type { ClientAssets } from '../wz/assets.ts';

export function appearance(c: Character) {
  return [30020, 31040].includes(c.hair) ? 1 : [30000, 31050].includes(c.hair) ? 2 : 0;
}
/** Identify the worn look for client art. Cash items cover the matching slot. */
export function lookKey(c: Pick<Character, 'skin' | 'face' | 'hair' | 'items'>) {
  const worn = new Map<number, number>();
  for (const i of c.items) if (i.slot < 0 && i.slot > -100) worn.set(i.slot, i.id);
  for (const i of c.items) if (i.slot <= -100) worn.set(i.slot + 100, i.id);
  const ids = [...worn.values()].filter((id) => tab(id) === 1).sort((a, b) => a - b);
  return [c.skin, c.face, c.hair, ...ids.slice(0, 16)].join('.');
}
// Climbing and prone stances follow the later client numbering. Browser
// renderers infer walking from motion, so native stances also display.
const stances = { ladder: 14, rope: 16, prone: 10, jump: 6 } as const;
function act(stance: number, alive: boolean): Act {
  if (!alive) return 'dead';
  const s = stance & ~1;
  return s === stances.ladder
    ? 'ladder'
    : s === stances.rope
      ? 'rope'
      : s === stances.prone
        ? 'prone'
        : s === stances.jump
          ? 'jump'
          : 'stand';
}
function nearest<T>(list: Iterable<T>, at: Point, position: (t: T) => Point, range: number) {
  let result: T | undefined;
  for (const value of list) {
    const pos = position(value);
    const distance = Math.hypot(pos.x - at.x, pos.y - at.y);
    if (distance <= range) {
      result = value;
      range = distance;
    }
  }
  return result;
}
export class Adventure {
  private motion!: Motion;
  private map!: MapView;
  private seq = 0;
  private prompt?: number;
  private statsDirty = true;
  private lastFrame = '';
  private lastHit = 0;
  private nextPatrol = 0;
  private readonly skillIds: number[] = [];
  private job = -1;
  private readonly p: Player;
  private readonly send: (event: Event, encoded?: string) => void;
  private readonly client?: ClientAssets;
  constructor(player: Player, send: (event: Event, encoded?: string) => void, client?: ClientAssets) {
    this.p = player;
    this.send = send;
    this.client = client;
  }
  private notice(text: string) {
    this.send({ type: 'notice', text });
  }
  private packet(op: number, w: Writer) {
    this.p.handle(op, new Reader(w.build()));
    this.p.flush();
  }
  private field(seq: number) {
    const { field, body, c, data, channel } = this.p;
    this.seq = seq;
    this.prompt = undefined;
    this.statsDirty = true;
    this.lastFrame = '';
    const lines = terrain(field.info);
    // Ladders and ropes exist only in the client archive, not in the data cache.
    const ladders = this.client?.ladders(c.map) ?? [];
    this.motion = new Motion(lines, body.position, ladders, walls(field.info));
    this.map = {
      type: 'field',
      id: c.map,
      name: data.names.Maps[c.map] ?? 'Field ' + c.map,
      channel: channel.index + 1,
      self: c.id,
      lines,
      ladders,
      npcs: Array.from(field.npcs, ([id, n]) => ({
        ...point(n.Position),
        id,
        template: n.MapleId,
        flip: !n.FacesLeft,
        name: n.MapleId === 9900000 ? 'KIN · Guide' : (data.names.Npcs[n.MapleId] ?? 'Villager'),
      })),
      portals: field.info.Portals.filter(
        (t) => t.Label !== 'sp' && data.maps.has(t.DestinationMapId ?? 0),
      ).map((t) => ({ ...point(t.Position), name: t.Label })),
    };
    this.send(this.map);
  }
  // Translate the same responses used by TCP sessions. Keep raw packets and
  // character/account objects on the server side of the browser boundary.
  receive(packet: Outgoing) {
    const r = new Reader(packet.build()),
      op = r.u8();
    const { field, data } = this.p;
    switch (op) {
      case Out.SetField:
        r.i32();
        this.field(r.u8());
        break;
      case Out.RemotePlayerChat: {
        const speaker = field.players.get(r.i32());
        r.skip(1);
        this.send({ type: 'chat', name: speaker?.c.name ?? 'Player', text: r.string() });
        break;
      }
      case Out.RemotePlayerMeleeAttack:
      case Out.RemotePlayerRangedAttack:
      case Out.RemotePlayerMagicAttack:
        this.send({ type: 'strike', id: r.i32() });
        break;
      case Out.Notice:
        if (r.u8() === 5) this.notice(r.string(4096));
        break;
      case Out.NpcScriptChat: {
        r.skip(1);
        const npc = r.i32(),
          kind = (this.prompt = r.u8()),
          body = r.string(32768);
        const options =
          kind === 4
            ? [...body.matchAll(/#L\d+#(.*?)#l/g)].map((m) => m[1]!)
            : kind === 1
              ? ['No', 'Yes']
              : ['Continue'];
        const text = body.split('#b#L')[0]!.trim();
        if (kind === 3) r.i32();
        this.send({
          type: 'dialogue',
          name: data.names.Npcs[npc] ?? 'Guide',
          options,
          text,
          range: kind === 3 ? [r.i32(), r.i32()] : undefined,
        });
        break;
      }
      case Out.NpcShopShow:
        this.send({
          type: 'shop',
          offers: (this.p.shop ?? [])
            .map((o, index) => ({
              name: data.names.Items[o.MapleId] ?? 'Item',
              price: o.Price ?? 0,
              index,
            }))
            .filter((o) => o.price > 0),
        });
        break;
      case Out.NpcShopResult:
        this.notice(r.u8() === 0 ? 'Purchase complete.' : 'Check your mesos and bag space.');
        break;
      case Out.StorageShow:
        this.p.closeInteraction();
        this.notice('Storage requires the desktop client.');
        break;
      case Out.DropLeaveField: {
        const mode = r.u8(),
          id = r.i32();
        if (mode === 2) this.send({ type: 'pickup', id, by: r.i32() });
        break;
      }
      case Out.TransferFieldReqIgnored:
        this.notice('This passage is closed.');
        break;
      case Out.StatsChanged:
      case Out.InventoryOperation:
      case Out.SkillsAddPoint:
      case Out.Message:
        this.statsDirty = true;
        break;
    }
  }
  private stats() {
    const { c, data } = this.p;
    const {
      name,
      level,
      job,
      fame,
      meso,
      kills,
      exp,
      hp,
      maxHp,
      mp,
      maxMp,
      ap,
      sp,
      str,
      dex,
      int,
      luk,
    } = c;
    if (this.job !== job) {
      this.job = job;
      this.skillIds.length = 0;
      for (const id of data.skills.keys()) if (canLearn(c, id)) this.skillIds.push(id);
    }
    this.send({
      type: 'stats',
      skills: this.skillIds.map((id) => {
        const levels = data.skills.get(id)!;
        const level = c.skills[id] ?? 0;
        return {
          id,
          name: data.names.Skills[id] ?? String(id),
          level,
          active: Math.trunc(id / 1000) % 10 !== 0,
          max: Object.keys(levels).length,
        };
      }),
      name,
      level,
      job,
      fame,
      meso,
      kills,
      exp,
      hp,
      maxHp,
      mp,
      maxMp,
      ap,
      sp,
      str,
      dex,
      int,
      luk,
      next: experience[c.level] ?? 1,
      items: c.items.map(({ id, slot, quantity }) => ({
        id,
        slot,
        quantity,
        name: data.names.Items[id] ?? 'Item ' + id,
        usable: tab(id) <= 2,
      })),
    });
    this.statsDirty = false;
  }
  snapshot() {
    if (this.statsDirty) this.stats();
    const { field, data, body } = this.p;
    const visible = (at: Point) =>
      Math.abs(body.position.x - at.x) < 1100 && Math.abs(body.position.y - at.y) < 800;
    const frame: Frame = { type: 'frame', t: Date.now(), players: [], mobs: [], drops: [] };
    for (const { body: b, c } of field.players.values())
      if (visible(b.position))
        frame.players.push({
          ...b.position,
          id: c.id,
          name: c.name,
          style: appearance(c),
          look: lookKey(c),
          act: act(b.stance, c.hp > 0),
          left: !!(b.stance & 1),
        });
    for (const m of field.mobs.values())
      if (visible(m.position)) {
        const template = m.spawn.MapleId;
        frame.mobs.push({
          ...m.position,
          id: m.oid,
          template,
          name: data.names.Mobs[template] ?? 'Monster',
          hp: m.hp,
          max: m.info.MaxHealth,
        });
      }
    const now = this.p.channel.now();
    for (const d of field.drops.values())
      if (visible(d.position))
        frame.drops.push({
          ...d.position,
          id: d.oid,
          item: d.item,
          ...(now - d.created < 1500 && { from: d.origin }),
          ...(!d.item && { meso: d.amount }),
        });
    const value = JSON.stringify(frame);
    if (value !== this.lastFrame) {
      this.send(frame, value);
      this.lastFrame = value;
    }
  }
  // Only the assigned field controller drives monsters. Move along walkable
  // sections near the spawn and report the path to native peers as well.
  private patrol(now: number) {
    const p = this.p;
    if (p.field.controller !== p || now < this.nextPatrol) return;
    this.nextPatrol = now + 200;
    for (const m of p.field.mobs.values()) {
      const home = point(m.spawn.Position);
      const dir = m.stance & 1 ? -1 : 1;
      const x = m.position.x + dir * 5;
      const floor = landing(this.map.lines, x, m.position.y - 10, m.position.y + 110);
      const turn =
        !floor ||
        Math.abs(home.x - x) > 64 ||
        x < (m.spawn.MinimumClickX ?? -32768) ||
        x > (m.spawn.MaximumClickX ?? 32767);
      const pos = !turn && floor ? { x, y: Math.round(floor.y) } : m.position;
      const stance = (turn ? -dir : dir) > 0 ? 2 : 3;
      const move = new Writer()
        .i32(m.oid)
        .i16(0)
        .zeros(2)
        .point(m.position)
        .point(m.position)
        .u8(1)
        .u8(0)
        .point(pos)
        .zeros(4)
        .i16(turn ? m.foothold : floor!.id)
        .u8(stance)
        .i16(200);
      this.packet(In.MobMovement, move);
    }
  }
  step(now: number) {
    this.patrol(now);
    const p = this.p,
      m = this.motion;
    if (!p.c.hp) {
      m.dir = 0;
      return;
    }
    // Equipment raises speed and jump within the client's caps.
    m.speed = Math.min(140, Math.max(100, 100 + equipped(p, 'Speed')));
    m.jumpPower = Math.min(123, Math.max(100, 100 + equipped(p, 'Jump')));
    m.step(1 / 30);
    const pos = { x: Math.round(m.x), y: Math.round(m.y) },
      stance = m.climb
        ? m.climb.rope
          ? stances.rope
          : stances.ladder
        : (m.left ? 1 : 0) + (m.floor ? (m.dir ? 0 : m.vdir > 0 ? stances.prone : 2) : stances.jump);
    if (
      pos.x !== p.body.position.x ||
      pos.y !== p.body.position.y ||
      stance !== p.body.stance ||
      m.floor !== p.body.foothold
    )
      this.packet(
        In.PlayerMovement,
        new Writer()
          .u8(this.seq)
          .point(p.body.position)
          .u8(1)
          .u8(0)
          .point(pos)
          .zeros(4)
          .i16(m.floor)
          .u8(stance)
          .i16(33),
      );
    if (now - this.lastHit > 1500) {
      const mob = nearest(p.field.mobs.values(), pos, (t) => t.position, 50);
      if (mob) {
        this.lastHit = now;
        this.packet(
          In.TakeDamage,
          new Writer()
            .u8(255)
            .i32(Math.max(1, Math.ceil((mob.info.WeaponAttack ?? 8) / 4)))
            .u8(0)
            .i32(mob.oid)
            .i32(mob.spawn.MapleId)
            .u8(stance),
        );
      }
    }
  }
  private strike(id = 0) {
    const { field, body, c, data } = this.p;
    if (this.motion.climb || !this.p.ready('browserSwing', 360)) return;
    const weapon = c.items.find((i) => i.slot === -11);
    if (!weapon) return this.notice('Equip a weapon in your bag.');
    const skill = id ? data.skills.get(id)?.[c.skills[id] ?? 0] : undefined;
    if (id && !skill) return;
    const kind = Math.trunc(weapon.id / 10000);
    const magic = !!skill?.MagicAttack;
    const ranged = !magic && [145, 146, 147].includes(kind);
    const ammo =
      ranged &&
      c.items.find((item) => {
        const ref = data.items.get(item.id);
        return (
          item.quantity > 0 &&
          (kind === 145
            ? ref?.IsArrowForBow
            : kind === 146
              ? ref?.IsArrowForCrossbow
              : ref?.IsThrowingStar)
        );
      });
    if (ranged && !ammo) return this.notice('You need ammunition for this weapon.');
    const mob = nearest(
      field.mobs.values(),
      body.position,
      (m) => m.position,
      magic || ranged ? 660 : 138,
    );
    if (mob) this.motion.left = mob.position.x < body.position.x;
    const hits = Math.min(15, skill?.HitCount ?? skill?.CostBullet ?? 1);
    const swing = new Writer()
      .u8(mob ? 16 + hits : 0)
      .i32(id)
      .u8(2)
      .u8(this.motion.left ? 129 : 1)
      .u8(0);
    if (ammo) swing.i16(ammo.slot).u8(0);
    const before = mob?.hp ?? 0;
    if (mob) {
      const power = data.items.get(weapon.id)?.WeaponAttack ?? 1;
      const main = magic
        ? c.int * 1.7
        : (((ranged ? Math.max(c.dex, c.luk) : c.str) * 4 + c.dex) * power) / 100;
      const base = (main * (skill?.MagicAttack ?? skill?.Damage ?? 100)) / 100;
      swing.i32(mob.oid).zeros(14);
      for (let hit = 0; hit < hits; hit++)
        swing.u32(Math.ceil(base * (0.8 + this.p.channel.random() * 0.5)));
    }
    this.packet(
      magic ? In.AttackMagic : ranged ? In.AttackRanged : In.AttackMelee,
      swing.point(body.position),
    );
    this.send({
      type: 'strike',
      id: c.id,
      at: mob?.position,
      damage: mob ? before - mob.hp : undefined,
      skill: id || undefined,
    });
  }
  private use(index: number) {
    const { c, data } = this.p,
      item = c.items[index];
    if (!item) return;
    const ref = data.items.get(item.id);
    if (!ref) return;
    if (tab(item.id) === 2)
      this.packet(
        ref.CMoveTo !== undefined ? In.UseReturnScroll : In.UseItem,
        new Writer().i16(item.slot).i32(item.id),
      );
    else if (tab(item.id) === 1) {
      const kind = Math.floor(item.id / 10000);
      const slot = ref.IsWeapon ? 11 : [1, 2, 3, 4, 5, 5, 6, 7, 8, 10, 9][kind - 100];
      if (!slot) return;
      const to =
        item.slot < 0
          ? Array.from({ length: 24 }, (_, i) => i + 1).find(
              (n) => !c.items.some((t) => tab(t.id) === 1 && t.slot === n),
            )
          : -slot;
      if (to) this.packet(In.InventoryChangeSlot, new Writer().u8(1).i16(item.slot).i16(to).i16(1));
    }
  }
  input(msg: Command) {
    const p = this.p,
      { c, body } = p;
    switch (msg.type) {
      case 'walk':
        this.motion.dir = msg.dir;
        return;
      case 'climb':
        this.motion.vdir = msg.dir;
        this.motion.grab();
        return;
      case 'npc':
        if (
          this.map.npcs.some(
            (n) => n.id === msg.id && Math.hypot(n.x - body.position.x, n.y - body.position.y) <= 500,
          )
        )
          this.packet(In.NpcSelect, new Writer().i32(msg.id));
        else this.notice('Move closer to that villager.');
        return;
      case 'learn': {
        const before = c.sp;
        this.packet(In.DistributeSp, new Writer().i32(msg.id));
        if (c.sp === before) this.notice('Check skill prerequisites and remaining points.');
        return;
      }
      case 'cast': {
        const level = c.skills[msg.id];
        if (!level || !canLearn(c, msg.id)) return;
        const skill = p.data.skills.get(msg.id)?.[level];
        if (skill?.Damage || skill?.MagicAttack) return this.strike(msg.id);
        const mp = c.mp;
        this.packet(In.SkillUse, new Writer().i32(msg.id).u8(level));
        if (c.mp !== mp) this.send({ type: 'sound', name: `Skill/${msg.id}/Use` });
        return;
      }
      case 'stat':
        return this.packet(In.DistributeAp, new Writer().i32(statBits[msg.key]));
      case 'chat':
        return this.packet(In.PlayerChat, new Writer().string(msg.text));
      case 'item':
        return this.use(msg.index);
      case 'buy': {
        const offer = p.shop?.[msg.index];
        if (offer) this.packet(In.NpcShop, new Writer().u8(0).i16(msg.index).i32(offer.MapleId).i16(1));
        return;
      }
      case 'reply': {
        if (this.prompt === undefined) return;
        const kind = this.prompt;
        this.prompt = undefined;
        return this.packet(
          In.NpcChat,
          new Writer()
            .u8(kind)
            .u8(msg.answer < 0 ? 255 : kind === 1 ? (msg.answer === 1 ? 1 : 0) : 1)
            .i32(msg.answer),
        );
      }
      case 'action':
        break;
      default:
        return;
    }
    switch (msg.key) {
      case 'cancel':
        p.closeInteraction();
        this.prompt = undefined;
        break;
      case 'talk': {
        const nearby = this.map.npcs.filter((n) => Math.abs(n.y - body.position.y) < 80);
        const npc =
          nearest(nearby, body.position, (n) => n, 480) ??
          nearest(this.map.npcs, body.position, (n) => n, 480);
        if (npc) this.packet(In.NpcSelect, new Writer().i32(npc.id));
        else this.notice('Move closer to a villager.');
        break;
      }
      case 'attack':
        this.strike();
        break;
      case 'jump':
      case 'drop': {
        const before = this.motion.vy;
        this.motion.jump(msg.key === 'drop');
        if (this.motion.vy < before) this.send({ type: 'sound', name: 'Game/Jump' });
        break;
      }
      case 'portal': {
        const t = nearest(this.map.portals, body.position, (v) => v, 100);
        if (t) {
          const map = c.map;
          this.packet(In.ChangeField, new Writer().u8(this.seq).i32(-1).string(t.name));
          if (c.map !== map) this.send({ type: 'sound', name: 'Game/Portal' });
        } else if (!this.motion.climb) this.notice('Stand beside a glowing portal.');
        break;
      }
      case 'town':
        this.packet(In.PlayerChat, new Writer().string(p.config.CommandIndicator + 'town'));
        break;
      case 'revive':
        if (!c.hp) this.packet(In.ChangeField, new Writer().u8(this.seq).i32(0).string(''));
        break;
      case 'potion': {
        const i = c.items.findIndex((item) => item.id === 2000000);
        if (i < 0) this.notice('No Red Potions left.');
        else if (c.hp < c.maxHp) this.use(i);
        else this.notice('HP is full.');
        break;
      }
      case 'loot': {
        const d = nearest(p.field.drops.values(), body.position, (x) => x.position, 60);
        if (d) this.packet(In.DropPickup, new Writer().point(body.position).i32(d.oid));
        break;
      }
    }
  }
}
