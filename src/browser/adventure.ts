import type { Player } from '../game/player.ts';
import { point } from '../game/data.ts';
import { tab, type Character } from '../game/character.ts';
import { experience } from '../game/experience.ts';
import { In, Out } from '../protocol/opcodes.ts';
import { statBits } from '../protocol/character.ts';
import { Reader, Writer } from '../protocol/packet.ts';
import { canLearn } from '../game/jobs.ts';
import { journal } from '../game/quests.ts';
import { Motion, terrain, walls } from './physics.ts';
import { equipped } from '../game/equipment.ts';
import type { Act, Command, Community, Event, MapView, Point, Frame } from './messages.ts';
import type { ClientAssets } from '../wz/assets.ts';
import { Herd, gait, act as mobAct } from './mobs.ts';
import { AdminTools } from './admin.ts';
import { damageMob } from '../game/combat.ts';
import { moderate, online } from '../game/moderation.ts';
import { cashView, shopCommand } from '../game/shop.ts';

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
// Climbing and prone stances follow the later client numbering. The renderer
// also infers walking from motion.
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
/** How far away a clicked NPC can be: about a screen, as in the client. */
export const reach = 1000;
/** Text without the client's colour and style codes. */
const plain = (text: string) => text.replace(/#[bkrdegn]/g, '').trim();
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
  private herd!: Herd;
  private readonly tools: AdminTools;
  private nextLoot = 0;
  private readonly skillIds: number[] = [];
  private job = -1;
  private readonly p: Player;
  private readonly send: (event: Event, encoded?: string) => void;
  private readonly client?: ClientAssets;
  constructor(player: Player, send: (event: Event, encoded?: string) => void, client?: ClientAssets) {
    this.p = player;
    this.send = send;
    this.client = client;
    this.tools = new AdminTools(player, send, (text) => this.notice(text));
  }
  private notice(text: string) {
    this.send({ type: 'notice', text });
  }
  /** Fill in the client's name codes: NPCs, maps, items, counts and the player. */
  private names(text: string) {
    const { data, c } = this.p;
    return text
      .replace(/#p(\d+)#/g, (_, id: string) => data.names.Npcs[Number(id)] ?? 'someone')
      .replace(/#m(\d+)#/g, (_, id: string) => data.names.Maps[Number(id)] ?? 'somewhere')
      .replace(/#[tz](\d+)#/g, (_, id: string) => data.names.Items[Number(id)] ?? 'an item')
      .replace(/#c(\d+)#/g, (_, id: string) =>
        String(c.items.filter((i) => i.id === Number(id)).reduce((n, i) => n + i.quantity, 0)),
      )
      .replace(/#h ?#/g, c.name)
      .replace(/\r\n|\r/g, '\n');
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
    this.lastJournal = '';
    const lines = terrain(field.info);
    // Ladders and ropes exist only in the client archive, not in the data cache.
    const ladders = this.client?.ladders(c.map) ?? [];
    const sides = walls(field.info);
    this.motion = new Motion(lines, body.position, ladders, sides);
    this.herd = new Herd(
      lines,
      sides,
      (id) => {
        const g = this.client?.mobGait(id);
        return g ? gait(g.speed, g.flySpeed, g.actions) : gait();
      },
      (id) => {
        for (const other of this.p.field.players.values())
          if (other.c.id === id && other.c.hp > 0) return other.body.position;
      },
    );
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
  // Turn the game's responses into browser events. Raw responses and
  // character/account objects stay on the server side of the browser boundary.
  receive(packet: Writer) {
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
      case Out.Notice: {
        const kind = r.u8();
        if (kind === 5) this.notice(r.string(4096));
        // World notices from administrators.
        else if (kind === 0 || kind === 1) this.send({ type: 'broadcast', text: r.string(4096) });
        else if (kind === 4) this.send({ type: 'ticker', text: r.u8() ? r.string(4096) : '' });
        break;
      }
      case Out.NpcScriptChat: {
        r.skip(1);
        const npc = r.i32(),
          kind = (this.prompt = r.u8()),
          body = r.string(32768);
        // A page says whether another follows; menus list their options as
        // #L<n>#label#l after the question.
        let last = true;
        if (kind === 0 && r.remaining >= 2) {
          r.u8();
          last = !r.u8();
        }
        const options =
          kind === 4
            ? [...body.matchAll(/#L\d+#(.*?)#l/gs)].map((m) => plain(this.names(m[1]!)))
            : kind === 1
              ? ['No', 'Yes']
              : [last ? 'OK' : 'Next'];
        // With the options lifted out, trailing colour codes and the blank lines
        // that separated them would only pad the box.
        const text = this.names(body.replace(/#L\d+#.*?#l/gs, ''))
          .replace(/[ \t]+\n/g, '\n')
          .replace(/\n{3,}/g, '\n\n')
          .replace(/(\s|#[bkrdgen])+$/, '')
          .trim();
        if (kind === 3) r.i32();
        this.send({
          type: 'dialogue',
          name: data.names.Npcs[npc] ?? 'Guide',
          npc,
          options,
          text,
          range: kind === 3 ? [r.i32(), r.i32()] : undefined,
        });
        break;
      }
      case Out.NpcShopShow: {
        const npc = r.i32();
        this.send({
          type: 'shop',
          npc,
          name: data.names.Npcs[npc] ?? 'Shop',
          offers: (this.p.shop ?? [])
            .map((o, index) => ({
              id: o.MapleId,
              name: data.names.Items[o.MapleId] ?? 'Item',
              price: o.Price ?? 0,
              index,
              stack: data.items.get(o.MapleId)?.IsRechargeable
                ? 1
                : (data.items.get(o.MapleId)?.MaxPerStack ?? 1),
            }))
            .filter((o) => o.price > 0),
        });
        break;
      }
      case Out.NpcShopResult: {
        const code = r.u8();
        const text: Record<number, string> = {
          2: 'You do not have enough mesos.',
          3: 'Your bag is full.',
          6: 'That cannot be sold here.',
          10: 'You do not have enough mesos.',
          11: 'That cannot be recharged.',
        };
        const done: Record<number, string> = { 0: 'Bought.', 4: 'Sold.', 8: 'Recharged.' };
        this.notice(done[code] ?? text[code] ?? 'The shop could not do that.');
        this.send({ type: 'sound', name: 'Game/PickUpItem' });
        break;
      }
      case Out.StorageShow:
        this.storageNpc = r.i32();
        this.sendStorage();
        break;
      case Out.StorageResult: {
        const code = r.u8();
        const text: Record<number, string> = {
          8: 'That cannot be moved.',
          11: 'You do not have enough mesos.',
          12: 'Your storage is full.',
        };
        if (text[code]) this.notice(text[code]);
        this.sendStorage();
        break;
      }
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
  private storageNpc = 0;
  private sendStorage() {
    const { vault, data, storageFee } = this.p;
    if (storageFee === undefined) return;
    this.send({
      type: 'storage',
      npc: this.storageNpc,
      name: data.names.Npcs[this.storageNpc] ?? 'Storage',
      fee: storageFee,
      slots: 16,
      meso: vault.meso,
      items: vault.items.map((i) => ({
        id: i.id,
        quantity: i.quantity,
        name: data.names.Items[i.id] ?? 'Item ' + i.id,
      })),
    });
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
      ...(this.p.admin && { admin: { ...this.tools.flags } }),
      items: c.items.map(({ id, slot, quantity, bonus, slots, successes }) => ({
        id,
        slot,
        quantity,
        ...(bonus && Object.values(bonus).some(Boolean) && { bonus }),
        ...(slots !== undefined && { slots }),
        ...(successes && { successes }),
        name: data.names.Items[id] ?? 'Item ' + id,
        usable: tab(id) <= 2,
        ...(slot > 0 && data.items.get(id)?.SalePrice ? { price: data.items.get(id)!.SalePrice } : {}),
      })),
    });
    this.statsDirty = false;
    const log = JSON.stringify({ type: 'quests', ...journal(this.p) });
    if (log !== this.lastJournal) {
      this.lastJournal = log;
      this.send(JSON.parse(log) as Event, log);
    }
  }
  private lastJournal = '';
  // Party, buddies, nearby players and trade go out when they change. Buddies
  // come from the database, so they are read every two seconds or after a change.
  private lastCommunity = '';
  private buddies: Community['buddies'] = [];
  private buddiesAt = 0;
  private community() {
    const { p } = this;
    const { social, data, field } = p;
    const now = Date.now();
    if (now - this.buddiesAt > 2000) {
      this.buddiesAt = now;
      this.buddies = p.store.contacts(p.c.id).map((b) => {
        const on = social.online.get(b.id);
        return {
          id: b.id,
          name: b.name,
          online: !!b.accepted && !!on,
          channel: b.accepted && on ? on.channel.index + 1 : 0,
          ...(!b.accepted && { pending: b.sender === p.c.id ? ('out' as const) : ('in' as const) }),
        };
      });
    }
    const member = (q: Player) => ({ id: q.c.id, name: q.c.name, level: q.c.level, job: q.c.job });
    const group = social.party(p);
    const invite = social.invitation(p);
    const trade = p.trade?.view(p);
    const named = (o: NonNullable<typeof trade>['mine']) => ({
      ...o,
      items: o.items.map((i) => ({ ...i, name: data.names.Items[i.id] ?? 'Item ' + i.id })),
    });
    const view: Community = {
      type: 'community',
      ...(group && {
        party: {
          leader: group.leader,
          members: [...group.members].map((id) => {
            const q = social.online.get(id);
            if (!q)
              return {
                id,
                name: this.known.get(id) ?? 'Away',
                level: 0,
                job: 0,
                online: false,
                map: '',
                channel: 0,
                here: false,
              };
            this.known.set(id, q.c.name);
            const here = q.field === field;
            return {
              ...member(q),
              online: true,
              map: data.names.Maps[q.c.map] ?? '',
              channel: q.channel.index + 1,
              here,
              ...(here && { hp: q.c.hp, maxHp: q.buffs.maxHp }),
            };
          }),
        },
      }),
      ...(invite && { invite: { from: invite.from } }),
      buddies: this.buddies,
      nearby: [...field.players.values()]
        .filter((q) => q !== p)
        .slice(0, 20)
        .map(member),
      ...(trade && {
        trade: {
          state: trade.state,
          mine: named(trade.mine),
          ...(trade.theirs && { theirs: named(trade.theirs) }),
        },
      }),
    };
    const encoded = JSON.stringify(view);
    if (encoded !== this.lastCommunity) {
      this.lastCommunity = encoded;
      this.send(view, encoded);
    }
  }
  /** Names of party members seen online, to show them while they are away. */
  private readonly known = new Map<number, string>();
  /** Find a player for a party, buddy or trade command, or say why not. */
  private someone(id?: number, name?: string) {
    const { social } = this.p;
    const q = id !== undefined ? social.online.get(id) : name ? social.named(name) : undefined;
    if (!q) this.notice((name ? name + ' is' : 'That player is') + ' not online.');
    else if (q === this.p) return void this.notice("That's you!");
    return q;
  }
  private party(op: Extract<Command, { type: 'party' }>) {
    const { social } = this.p;
    const w = () => new Writer();
    switch (op.op) {
      case 'create':
        return this.packet(In.PartyCreate, w().u8(1));
      case 'leave':
        return this.packet(In.PartyCreate, w().u8(2));
      case 'accept': {
        const invite = social.invitation(this.p);
        if (!invite) return this.notice('That invitation has expired.');
        return this.packet(In.PartyCreate, w().u8(3).i32(invite.id));
      }
      case 'decline':
        return this.packet(In.PartyMessage, w().u8(21));
      case 'invite': {
        const q = this.someone(op.id, op.name);
        if (!q) return;
        if (social.party(q)) return this.notice(q.c.name + ' is already in a party.');
        // Inviting without a party starts one, as later clients do.
        if (!social.party(this.p)) this.packet(In.PartyCreate, w().u8(1));
        const g = social.party(this.p);
        if (g?.leader !== this.p.c.id) return this.notice('Only the party leader can invite.');
        this.packet(In.PartyCreate, w().u8(4).i32(q.c.id));
        return this.notice('Invited ' + q.c.name + ' to your party.');
      }
      case 'kick':
        if (op.id !== undefined) this.packet(In.PartyCreate, w().u8(5).i32(op.id));
        return;
    }
  }
  private buddy(op: Extract<Command, { type: 'buddy' }>) {
    this.buddiesAt = 0;
    if (op.op === 'add') {
      const name =
        op.name ?? (op.id !== undefined ? this.p.social.online.get(op.id)?.c.name : undefined);
      if (!name) return this.notice('Type a name to add.');
      if (name.toLowerCase() === this.p.c.name.toLowerCase()) return this.notice("That's you!");
      return this.packet(In.Buddy, new Writer().u8(1).string(name));
    }
    if (op.id !== undefined)
      this.packet(In.Buddy, new Writer().u8(op.op === 'accept' ? 2 : 3).i32(op.id));
    // The other side's list refreshes on its next read.
  }
  private trade(op: Extract<Command, { type: 'trade' }>) {
    const { p } = this;
    const w = (code: number) => new Writer().u8(code);
    const go = (x: Writer) => this.packet(In.PlayerInteraction, x);
    switch (op.op) {
      case 'invite': {
        const q = op.id !== undefined ? p.field.players.get(op.id) : undefined;
        if (!q || q === p) return this.notice('Stand on the same map to trade.');
        if (q.busy) return this.notice(q.c.name + ' is busy right now.');
        if (p.busy && !p.trade) return this.notice('Finish what you are doing first.');
        if (!p.trade) go(w(0).u8(3));
        go(w(2).i32(q.c.id));
        return this.notice('Asked ' + q.c.name + ' to trade.');
      }
      case 'accept':
        return go(w(4));
      case 'decline':
        return go(w(3));
      case 'cancel':
        return go(w(10));
      case 'confirm':
        return go(w(17));
      case 'meso':
        if (op.amount) go(w(16).i32(op.amount));
        return;
      case 'item': {
        const item = op.index !== undefined ? p.c.items[op.index] : undefined;
        const view = p.trade?.view(p);
        if (!item || item.slot <= 0 || !view) return;
        const taken = new Set(view.mine.items.map((i) => i.at));
        const at = [1, 2, 3, 4, 5, 6, 7, 8, 9].find((n) => !taken.has(n));
        if (!at) return this.notice('The trade window is full.');
        const n = Math.min(item.quantity, op.quantity ?? item.quantity);
        return go(w(15).u8(tab(item.id)).i16(item.slot).i16(n).u8(at));
      }
    }
  }
  snapshot() {
    if (this.statsDirty) this.stats();
    this.community();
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
          act: mobAct(m.stance),
          left: !!(m.stance & 1),
          ...(m.info.IsBoss && { boss: true as const }),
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
  // Only the field's controller drives its monsters, so each moves once a tick.
  private patrol() {
    const p = this.p;
    if (p.field.controller !== p) return;
    this.herd.step(p.field.mobs.values(), p.channel.now(), 1 / 30);
  }
  step(now: number) {
    this.patrol();
    this.autoLoot(now);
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
    if (now - this.lastHit > 1500 && !(p.admin && this.tools.flags.godMode)) {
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
  // Administrators can have drops within reach collected as they land.
  private autoLoot(now: number) {
    const p = this.p;
    if (!p.admin || !this.tools.flags.autoLoot || !p.c.hp || now < this.nextLoot) return;
    this.nextLoot = now + 200;
    const d = nearest(
      [...p.field.drops.values()].filter(
        (d) => !d.owner || d.owner === p.c.id || p.channel.now() - d.created >= 15000,
      ),
      p.body.position,
      (x) => x.position,
      240,
    );
    if (d) this.packet(In.DropPickup, new Writer().point(p.body.position).i32(d.oid));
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
    if (mob && this.p.admin && this.tools.flags.oneHit && field.mobs.has(mob.oid))
      damageMob(this.p, mob, mob.hp);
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
            (n) => n.id === msg.id && Math.hypot(n.x - body.position.x, n.y - body.position.y) <= reach,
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
      case 'use': {
        const i = c.items.findIndex((item) => item.id === msg.id && item.slot > 0);
        if (i < 0) return this.notice(`No ${p.data.names.Items[msg.id] ?? 'items'} left.`);
        return this.use(i);
      }
      case 'admin':
        this.tools.handle(msg);
        this.statsDirty = true;
        return;
      case 'server': {
        const live = p.channel.settings;
        if (!p.admin || !live) return this.notice('Only administrators can do that.');
        if (msg.key && msg.value !== undefined) {
          const result = live.set(p.channel.world, msg.key, msg.value);
          if (result.ok) p.store.audit(p.c.name, 'setting', `${msg.key} = ${String(msg.value)}`);
          if (!result.told) this.notice(result.text);
          if (result.warning) this.notice(result.warning);
        }
        this.send({ type: 'settings', ...live.view(p.channel.world) });
        return;
      }
      case 'buy': {
        const offer = p.shop?.[msg.index];
        if (!offer) return;
        // A stack at most per purchase, like the client's quantity box.
        const ref = p.data.items.get(offer.MapleId);
        const n = Math.min(msg.quantity ?? 1, ref?.IsRechargeable ? 1 : (ref?.MaxPerStack ?? 1));
        this.packet(In.NpcShop, new Writer().u8(0).i16(msg.index).i32(offer.MapleId).i16(n));
        return;
      }
      case 'sell': {
        const item = c.items[msg.index];
        if (!p.shop || !item || item.slot <= 0) return;
        const n = Math.min(msg.quantity ?? item.quantity, item.quantity);
        this.packet(In.NpcShop, new Writer().u8(1).i16(item.slot).i32(item.id).i16(n));
        return;
      }
      case 'mod': {
        if (!p.admin) return this.notice('Only administrators can do that.');
        if (msg.op !== 'list') this.notice(moderate(p, msg.op, msg));
        return this.send({
          type: 'moderation',
          players: online(p),
          reports: p.store.reports(),
          audit: p.store.auditLog(),
        });
      }
      case 'cash': {
        if (msg.op !== 'open') {
          if (p.busy || !c.hp) return this.notice('Finish what you are doing first.');
          shopCommand(p, msg.op, String(msg.n ?? 0), msg.name);
          this.statsDirty = true;
        }
        return this.send({ type: 'cash', ...cashView(p) });
      }
      case 'party':
        return this.party(msg);
      case 'buddy':
        return this.buddy(msg);
      case 'trade':
        this.trade(msg);
        // Items and mesos may have moved.
        this.statsDirty = true;
        return;
      case 'vault': {
        if (p.storageFee === undefined) return;
        const w = new Writer();
        if (msg.op === 'put') {
          const item = c.items[msg.index ?? -1];
          if (!item || item.slot <= 0) return;
          w.u8(4)
            .i16(item.slot)
            .i32(item.id)
            .i16(Math.min(msg.quantity ?? item.quantity, item.quantity));
        } else if (msg.op === 'take') {
          // The server counts storage items per inventory tab.
          const item = p.vault.items[msg.index ?? -1];
          if (!item) return;
          const type = tab(item.id);
          w.u8(3)
            .u8(type)
            .u8(p.vault.items.filter((i) => tab(i.id) === type).indexOf(item));
        } else w.u8(5).i32(msg.amount ?? 0);
        this.packet(In.NpcStorage, w);
        this.statsDirty = true;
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
