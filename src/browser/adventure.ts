import type { Player } from '../game/player.ts';
import { portalScripts } from '../game/portals.ts';
import { mountNeed, mountSlot, mountState, riding } from '../game/mounts.ts';
import { Carnival } from '../game/carnival.ts';
import { point, type Skill } from '../game/data.ts';
import { specialKind, specials } from '../client/cashitems.ts';
import { tab, type Item } from '../game/character.ts';
import { bodySlots, held } from '../game/inventory.ts';
import {
  attackRefusal,
  beholderMastery,
  cooling,
  damageBonus,
  damageBuffs,
  snipe,
  summons,
} from '../game/skills.ts';
import { Effect } from '../game/buffs.ts';
import { experience } from '../game/experience.ts';
import { In, Out } from '../protocol/opcodes.ts';
import { statBits } from '../protocol/character.ts';
import { Reader, Writer } from '../protocol/packet.ts';
import { canLearn } from '../game/jobs.ts';
import {
  apRange,
  hitRoll,
  recovery,
  skillCap,
  rangedWeapon,
  requirements,
  weaponBase,
} from '../game/ability.ts';
import { journal } from '../game/quests.ts';
import { Motion, terrain, TICKS, walls } from './physics.ts';
import { equipped } from '../game/equipment.ts';
import type {
  Command,
  Community,
  Event,
  FrameWire,
  MapView,
  OwnWire,
  Point,
  Timer,
} from './messages.ts';
import { hold } from '../client/predict.ts';
import { appearance, fieldFrame, lookKey, stances, Viewer } from './frames.ts';
import type { ClientAssets } from '../wz/assets.ts';
import { Herd, gait } from './mobs.ts';
import { AdminTools } from './admin.ts';
import { damageMob, shielded } from '../game/combat.ts';
import { mobDamage, mobMind } from '../game/mobai.ts';
import type { Field, Mob } from '../game/field.ts';
import { REACH } from '../game/reactors.ts';
import { moderate, online } from '../game/moderation.ts';
import { permits, stallRefusal } from '../game/merchant.ts';
import { gameSets, MiniGame, roomRefusal } from '../game/minigame.ts';
import { buy, marketView, sell, settle } from '../game/market.ts';
import { cashView, shopCommand } from '../game/shop.ts';
import { expandCost, guildRules } from '../game/guilds.ts';
export { appearance, lookKey };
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
  private lastHit = 0;
  private herd!: Herd;
  /** The way the player is pressing to walk, and whether a monster's hold overrides it. */
  private wanted = 0;
  private held = false;
  private readonly tools: AdminTools;
  private nextLoot = 0;
  /** Drops this player just failed to take (a full bag), skipped until the time given. */
  private readonly unreachable = new Map<number, number>();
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
    player.summonHit = (at, damage, skill) => this.send({ type: 'summonHit', at, damage, skill });
    player.pop = (text) => this.send({ type: 'pop', text });
    player.knock = (from) => {
      this.motion.knock(from.x);
      this.pushes++;
    };
    player.show = (event) => this.send(event);
  }
  /** When the last notice went out, so a refused portal that already said why says nothing more. */
  private noticedAt = 0;
  private notice(text: string) {
    this.noticedAt = Date.now();
    this.send({ type: 'notice', text });
  }
  /** Fill in the client's name codes: NPCs, maps, items, counts and the player. */
  private names(text: string) {
    const { data, c } = this.p;
    return text
      .replace(/#p(\d+)#/g, (_, id: string) => data.names.Npcs[Number(id)] ?? 'someone')
      .replace(/#m(\d+)#/g, (_, id: string) => data.names.Maps[Number(id)] ?? 'somewhere')
      .replace(/#[tz](\d+)#/g, (_, id: string) => data.names.Items[Number(id)] ?? 'an item')
      .replace(/#o(\d+)#/g, (_, id: string) => data.names.Mobs[Number(id)] ?? 'monsters')
      .replace(/#c(\d+)#/g, (_, id: string) =>
        String(c.items.filter((i) => i.id === Number(id)).reduce((n, i) => n + i.quantity, 0)),
      )
      .replace(/#h ?#/g, c.name)
      .replace(/\r\n|\r/g, '\n');
  }
  /** The character may have changed outside an action: send it again. */
  changed() {
    this.statsDirty = this.communityDirty = true;
  }
  private packet(op: number, w: Writer) {
    this.p.handle(op, new Reader(w.build()));
    this.p.flush();
  }
  private field(seq: number) {
    const { field, body, c, data, channel } = this.p;
    this.seq = seq;
    this.prompt = undefined;
    this.forget();
    const lines = terrain(field.info);
    // Ladders and ropes exist only in the client archive, not in the data cache.
    const ladders = this.client?.ladders(c.map) ?? [];
    const sides = walls(field.info);
    this.motion = new Motion(lines, body.position, ladders, sides);
    this.since = 0;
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
      walls: sides.map((w) => [w.x, w.y1, w.y2]),
      npcs: this.npcList(),
      // Inside a party quest, scripted portals lead somewhere too: the quest decides where.
      // So do the public portals whose scripts the server knows, as the Clocktower's gate.
      portals: field.info.Portals.filter(
        (t) =>
          t.Label !== 'sp' &&
          (data.maps.has(t.DestinationMapId ?? 0) ||
            (!!t.Script && (!!this.p.instance?.portal || t.Script in portalScripts))),
      ).map((t) =>
        data.maps.has(t.DestinationMapId ?? 0)
          ? { ...point(t.Position), name: t.Label }
          : { ...point(t.Position), name: t.Label, hidden: true as const },
      ),
    };
    this.send(this.map);
  }
  /** The browser starts afresh, on a new map or connection: send everything again as it comes up. */
  private forget() {
    this.statsDirty = true;
    this.viewer.reset();
    this.lastJournal = '';
    // The browser forgets the reactors with each new map, even one entered again from inside it.
    this.reactorField = undefined;
    this.lastOwn = '';
  }
  /** The connection dropped: stand still, and end what cannot wait for it to come back. */
  pause() {
    this.wanted = this.motion.dir = this.motion.vdir = 0;
    this.prompt = undefined;
    this.p.closeInteraction(true);
  }
  /** The player is back on a new connection, whose browser knows nothing yet. */
  resume() {
    this.forget();
    this.lastCommunity = this.lastCarnival = this.lastQuiz = this.lastTimers = '';
    this.lastCoconut = this.lastSnowball = '';
    // The new page counts its inputs from the start.
    this.reached = this.since = 0;
    this.send(this.map);
    this.send({ type: 'clock', seconds: Math.max(0, Math.ceil((this.clockEnd - Date.now()) / 1000)) });
    this.send({ type: 'ticker', text: this.p.channel.world.TickerMessage });
    if (this.tune) this.send({ type: 'music', name: this.tune });
    const { weather } = this;
    if (weather && weather.until > Date.now())
      this.send({ ...weather.event, ms: weather.until - Date.now() });
    this.communityDirty = true;
    this.snapshot();
  }
  /** What a page that comes back must be told again: the countdown, the field's music, the weather. */
  private clockEnd = 0;
  private tune = '';
  private weather?: { event: Extract<Event, { type: 'weather' }>; until: number };
  private countdown(seconds: number) {
    this.clockEnd = Date.now() + seconds * 1000;
    this.send({ type: 'clock', seconds });
  }
  /** The map's NPCs as the browser draws them. */
  private npcList() {
    const { field, data } = this.p;
    return Array.from(field.npcs, ([id, n]) => ({
      ...point(n.Position),
      id,
      template: n.MapleId,
      flip: !n.FacesLeft,
      name: n.MapleId === 9900000 ? 'KIN · Guide' : (data.names.Npcs[n.MapleId] ?? 'Villager'),
    }));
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
        this.tune = '';
        this.weather = undefined;
        this.field(r.u8());
        this.countdown(0);
        break;
      case Out.MapEffect: {
        const kind = r.u8(),
          path = r.string(80);
        if (kind === 3 && /party\/(clear|wrong)/.test(path))
          this.send({ type: 'stage', ok: path.includes('clear') });
        else if (kind === 3 && /coconut\/(victory|lose)/.test(path))
          this.send({
            type: 'stage',
            ok: path.includes('victory'),
            text: path.includes('victory') ? 'Victory! Your team wins.' : 'Your team lost this round.',
          });
        // Field sounds live in Sound/Field.img.
        else if (kind === 4) this.send({ type: 'sound', name: 'Field/' + path });
        else if (kind === 6) this.send({ type: 'music', name: (this.tune = path) });
        break;
      }
      case Out.MapClock:
        if (r.u8() === 2) this.countdown(r.i32());
        break;
      case Out.NpcEnterField: {
        // An NPC that appeared after the map was drawn, as one a quest calls up.
        const oid = r.i32();
        if (this.map?.id === this.p.c.map && !this.map.npcs.some((n) => n.id === oid)) {
          this.map.npcs = this.npcList();
          this.send({ type: 'npcs', npcs: this.map.npcs });
        }
        break;
      }
      case Out.GroupMessage: {
        const mode = r.u8();
        const channel = (['buddy', 'party', 'guild'] as const)[mode];
        if (channel) this.send({ type: 'chat', name: r.string(), text: r.string(200), channel });
        break;
      }
      case Out.Whisper: {
        const code = r.u8();
        if (code === 18) {
          const from = r.string();
          r.u8();
          r.u8();
          this.send({ type: 'chat', name: from, text: r.string(200), channel: 'whispered' });
        } else if (code === 10) {
          const name = r.string(),
            found = r.u8();
          const sent = this.whispered;
          this.whispered = undefined;
          if (!found) this.notice(name + ' is not online.');
          else if (sent)
            this.send({ type: 'chat', name: sent.name, text: sent.text, channel: 'whisper' });
        }
        break;
      }
      case Out.RemotePlayerChat: {
        const id = r.i32();
        r.skip(1);
        this.send({
          type: 'chat',
          id,
          name: field.players.get(id)?.c.name ?? 'Player',
          text: r.string(),
        });
        break;
      }
      case Out.RemotePlayerMeleeAttack:
      case Out.RemotePlayerRangedAttack:
      case Out.RemotePlayerMagicAttack: {
        // Another player's attack: who, which skill, which way and what it hit.
        const id = r.i32(),
          packed = r.u8(),
          level = r.u8(),
          skill = level ? r.i32() : 0;
        // The display byte carries the facing; then the animation, a pad and the ammo.
        const left = (r.u8() & 128) !== 0;
        r.skip(6);
        const targets: { at: Point; damage: number }[] = [];
        for (let i = 0; i < packed >> 4; i++) {
          const mob = field.mobs.get(r.i32());
          r.u8();
          let damage = 0;
          for (let j = 0; j < (packed & 15); j++) damage += r.i32() & 0x7fffffff;
          if (mob) targets.push({ at: { ...mob.position }, damage });
        }
        this.send({ type: 'strike', id, left, targets, skill: skill || undefined });
        break;
      }
      case Out.Notice: {
        const kind = r.u8();
        if (kind === 5) this.notice(r.string(4096));
        // Megaphones: kind 2 to the map, kind 3 to the whole world.
        else if (kind === 2) this.send({ type: 'megaphone', text: r.string(4096), world: false });
        else if (kind === 3) {
          const text = r.string(4096),
            channel = r.u8() + 1,
            whisper = !!r.u8();
          this.send({ type: 'megaphone', text, world: true, channel, whisper });
        }
        // World notices from administrators.
        else if (kind === 0 || kind === 1) this.send({ type: 'broadcast', text: r.string(4096) });
        else if (kind === 4) this.send({ type: 'ticker', text: r.u8() ? r.string(4096) : '' });
        break;
      }
      case Out.WeatherEffect: {
        // Item 0, with no message, ends the weather.
        const stop = !!r.u8(),
          item = r.i32(),
          text = item && r.remaining ? r.string(4096) : '',
          info = data.items.get(item);
        const event = {
          type: 'weather' as const,
          item,
          text: stop || !info?.Weather ? '' : text,
          art: (!stop && info?.Weather) || '',
          float: (!stop && info?.WeatherFloat) || 0,
          ms: stop || !info?.Weather ? 0 : Math.max(0, field.weatherUntil - this.p.channel.now()),
        };
        this.weather = event.ms ? { event, until: Date.now() + event.ms } : undefined;
        this.send(event);
        break;
      }
      case Out.JukeboxEffect: {
        // Item 0 ends the song.
        const item = r.i32();
        this.send({ type: 'jukebox', item, name: item && r.remaining ? r.string(4096) : '' });
        break;
      }
      case Out.Messenger:
      case Out.PlayerInteraction:
        // Trades and stalls show through the community view.
        this.communityDirty = true;
        this.statsDirty = true;
        break;
      case Out.TeleportRock: {
        const code = r.u8();
        if (code === 2 || code === 3) this.rocks();
        else
          this.notice(
            {
              6: 'That player is not online, or is somewhere the rock cannot reach.',
              8: 'The rock cannot take you there.',
              9: 'You cannot use the rock here.',
              10: 'This map cannot be saved: it may be full, already saved or out of reach.',
            }[code] ?? 'The rock did not work.',
          );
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
        if (Date.now() - this.noticedAt > 100) this.notice('This passage is closed.');
        break;
      case Out.SkillsGiveBuff:
      case Out.SkillsGiveDebuff:
        // Buffs change what the stat window shows.
        this.statsDirty = true;
        this.timers();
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
        uid: i.uid,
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
    // A skill a book must teach stays out of the window until it does.
    const shown = this.skillIds.filter((id) => skillCap(c, data, id) > 0);
    this.send({
      type: 'stats',
      skills: shown.map((id) => {
        const levels = data.skills.get(id)!;
        const level = c.skills[id] ?? 0;
        const req = requirements(data, id);
        const locked = req.find(([r, need]) => (c.skills[r] ?? 0) < need);
        return {
          id,
          name: data.names.Skills[id] ?? String(id),
          level,
          active: Math.trunc(id / 1000) % 10 !== 0,
          max: skillCap(c, data, id),
          ...(skillCap(c, data, id) < Object.keys(levels).length && { top: Object.keys(levels).length }),
          ...(req.length && {
            req: req.map(([r, need]) => ({
              id: r,
              name: data.names.Skills[r] ?? String(r),
              level: need,
            })),
          }),
          // Why a point can't go in now, beyond having no SP or mastering it.
          ...(locked
            ? {
                locked: `Needs ${data.names.Skills[locked[0]] ?? 'skill ' + locked[0]} level ${locked[1]}`,
              }
            : id < 10000 && c.job
              ? { locked: 'Beginner skills are raised before the first job' }
              : {}),
        };
      }),
      ...this.abilities(),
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
      ...(c.items.some((i) => i.slot === mountSlot) && {
        mount: {
          ...mountState(this.p),
          need: mountNeed(mountState(this.p).level),
          riding: !!riding(this.p),
        },
      }),
      ...(this.p.admin && { admin: { ...this.tools.flags } }),
      items: c.items.map(({ uid, id, slot, quantity, bonus, slots, successes, pet }) => ({
        uid,
        id,
        slot,
        quantity,
        ...(pet && { pet: { ...pet, out: this.p.companions.petUid === uid } }),
        ...(bonus && Object.values(bonus).some(Boolean) && { bonus }),
        ...(slots !== undefined && { slots }),
        ...(successes && { successes }),
        name: data.names.Items[id] ?? 'Item ' + id,
        usable:
          tab(id) <= 2 || !!pet || permits.includes(id) || gameSets.includes(id) || specials.has(id),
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
  private lastCarnival = '';
  private carnivalAt = 0;
  private lastQuiz = '';
  private lastCoconut = '';
  private lastSnowball = '';
  /** Snowball's lanes, sent when they change. */
  private snowball() {
    const view = this.p.channel.events.snowballView(this.p);
    const text = JSON.stringify({ type: 'snowball', view });
    if (text === this.lastSnowball || (!view && !this.lastSnowball)) return;
    this.lastSnowball = view ? text : '';
    this.send({ type: 'snowball', view }, text);
  }
  /** Coconut Harvest's score bar and coconuts, sent when they change. */
  private coconut() {
    const view = this.p.channel.events.coconutView(this.p);
    const text = JSON.stringify({ type: 'coconut', view });
    if (text === this.lastCoconut || (!view && !this.lastCoconut)) return;
    this.lastCoconut = view ? text : '';
    this.send({ type: 'coconut', view }, text);
  }
  /** The OX Quiz's question card, sent when it changes. */
  private quiz() {
    const view = this.p.channel.events.quizView(this.p);
    const text = JSON.stringify({ type: 'quiz', view });
    if (text === this.lastQuiz || (!view && !this.lastQuiz)) return;
    this.lastQuiz = view ? text : '';
    this.send({ type: 'quiz', view }, text);
  }
  /** The buffs and cooldowns running, sent when one starts or ends. */
  private timers() {
    const { p } = this,
      now = p.channel.now(),
      { names, skills } = p.data;
    const buffs: Timer[] = [];
    let key = '';
    for (const [id, { expires, duration }] of p.buffs.sources()) {
      key += `${id}:${expires},`;
      buffs.push({
        id,
        name: (id < 0 ? names.Items[-id] : names.Skills[id]) ?? 'Buff',
        left: expires - now,
        total: duration,
      });
    }
    const cooldowns: Timer[] = [];
    for (const [id, until] of p.cooldowns) {
      if (until <= now) continue;
      key += `/${id}:${until}`;
      const total = (skills.get(id)?.[p.c.skills[id] ?? 0]?.Cooldown ?? 0) * 1000;
      cooldowns.push({
        id,
        name: names.Skills[id] ?? 'Skill',
        left: until - now,
        total: Math.max(total, until - now),
      });
    }
    if (key === this.lastTimers) return;
    this.lastTimers = key;
    this.send({ type: 'timers', buffs, cooldowns });
  }
  private lastTimers = '';
  /** Walking speed and jump in percent: gear and buffs within the client's caps, or a mount's own pace. */
  private pace() {
    const { p } = this;
    const within = (cap: number, key: 'Speed' | 'Jump', bit: number) =>
      Math.min(cap, Math.max(100, 100 + equipped(p, key) + p.buffs.value(bit)));
    const mounted = riding(p);
    const speed = within(140, 'Speed', Effect.speed);
    return {
      speed: mounted ? Math.max(speed, mounted.speed) : speed,
      jump: within(123, 'Jump', Effect.jump),
    };
  }
  /** The Carnival window's state, sent when it changes. */
  private carnival() {
    const run = this.p.instance;
    const view = run instanceof Carnival ? run.view(this.p) : undefined;
    const text = JSON.stringify({ type: 'carnival', view });
    if (text === this.lastCarnival || (!view && !this.lastCarnival)) return;
    this.lastCarnival = view ? text : '';
    this.send({ type: 'carnival', view }, text);
  }
  /** Equipment's share of each stat, and the stat window's details. */
  private abilities() {
    const { p } = this,
      { c, data } = p;
    const bonus = {
      str: equipped(p, 'Strength'),
      dex: equipped(p, 'Dexterity'),
      int: equipped(p, 'Intelligence'),
      luk: equipped(p, 'Luck'),
    };
    const weapon = c.items.find((i) => i.slot === -11)?.id;
    const dex = c.dex + bonus.dex,
      luk = c.luk + bonus.luk;
    const base = weapon
      ? weaponBase({ str: c.str + bonus.str, dex, luk }, data, weapon, rangedWeapon(weapon))
      : 0;
    return {
      bonus,
      detail: {
        attack: [Math.ceil(base * hitRoll[0]), Math.ceil(base * hitRoll[1])] as [number, number],
        weaponAttack: equipped(p, 'WeaponAttack'),
        weaponDefense: equipped(p, 'WeaponDefense'),
        magic: c.int + bonus.int + equipped(p, 'MagicAttack'),
        magicDefense: equipped(p, 'MagicDefense'),
        accuracy: Math.floor(dex * 0.8 + luk * 0.5) + equipped(p, 'Accuracy'),
        avoid: Math.floor(dex * 0.25 + luk * 0.5) + equipped(p, 'Avoidability'),
        speed: this.pace().speed,
        jump: this.pace().jump,
        apHp: apRange(c, data, 'maxHp'),
        apMp: apRange(c, data, 'maxMp'),
      },
    };
  }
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
    const stall = p.merchant?.view(p);
    const game = p.game?.view(p);
    const messenger = social.messengerView(p);
    const messengerInvite = social.messengerInvite(p);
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
      ...this.guildView(),
      buddies: this.buddies,
      nearby: [...field.players.values()]
        .filter((q) => q !== p)
        .slice(0, 20)
        .map(member),
      ...(stall && { stall }),
      ...(game && { game }),
      ...(messenger && { messenger }),
      ...(messengerInvite && { messengerInvite: { from: messengerInvite.from } }),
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
  private guildView(): Pick<Community, 'guild' | 'guildInvite' | 'founding'> {
    const { p } = this;
    const { social, data } = p;
    const guilds = social.guilds;
    const g = guilds.of(p);
    const invite = guilds.invitation(p);
    if (g) guilds.refresh(p);
    if (!g)
      return {
        founding: { cost: guildRules.createCost, minLevel: guildRules.minLevel },
        ...(invite && { guildInvite: invite }),
      };
    return {
      guild: {
        id: g.id,
        name: g.name,
        leader: g.leader,
        notice: g.notice,
        capacity: g.capacity,
        points: g.points,
        ...(g.emblem && { emblem: g.emblem }),
        titles: g.titles,
        rank: g.members.get(p.c.id)?.rank ?? 5,
        members: [...g.members.values()]
          .map((m) => {
            const q = social.online.get(m.id);
            return {
              id: m.id,
              name: q?.c.name ?? m.name,
              level: q?.c.level ?? m.level,
              job: q?.c.job ?? m.job,
              rank: m.rank,
              online: !!q,
              map: q ? (data.names.Maps[q.c.map] ?? '') : '',
              channel: q ? q.channel.index + 1 : 0,
            };
          })
          .sort((a, b) => a.rank - b.rank || +b.online - +a.online || a.name.localeCompare(b.name)),
        costs: {
          create: guildRules.createCost,
          expand: expandCost(g.capacity),
          emblem: guildRules.emblemCost,
        },
      },
    };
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
  /** The last whisper sent, echoed once the server finds its recipient. */
  private whispered?: { name: string; text: string };
  /** Chat to the map, or to the party, guild, buddies or one player. */
  private talk(msg: Extract<Command, { type: 'chat' }>) {
    const { p } = this;
    const to = msg.to ?? 'all';
    if (to === 'all' || msg.text.startsWith(p.config.CommandIndicator))
      return this.packet(In.PlayerChat, new Writer().string(msg.text));
    const left = p.mutedUntil - Date.now();
    if (left > 0) return this.notice(`You are muted for ${Math.ceil(left / 60000)} more minutes.`);
    if (!p.ready('chat', 250)) return this.notice('You are chatting too fast.');
    const { social } = p;
    const group = (mode: number, list: Player[]) => {
      const w = new Writer(Out.GroupMessage).u8(mode).string(p.c.name).string(msg.text);
      for (const q of new Set([p, ...list])) q.send(w);
    };
    switch (to) {
      case 'party':
        if (!social.party(p)) return this.notice('You are not in a party.');
        return group(1, social.members(p));
      case 'buddy':
        return group(
          0,
          p.store.contacts(p.c.id).flatMap((b) => (b.accepted ? (social.online.get(b.id) ?? []) : [])),
        );
      case 'guild': {
        const res = social.guilds.chat(p, msg.text);
        if (!res.ok) this.notice(res.text);
        return;
      }
      case 'whisper': {
        if (!msg.name) return this.notice('Whisper to whom?');
        if (msg.name.toLowerCase() === p.c.name.toLowerCase()) return this.notice("That's you!");
        this.whispered = { name: msg.name, text: msg.text };
        return this.packet(In.CommandWhisperFind, new Writer().u8(6).string(msg.name).string(msg.text));
      }
    }
  }
  private guild(op: Extract<Command, { type: 'guild' }>) {
    const { p } = this;
    const guilds = p.social.guilds;
    const tell = (res: { ok: boolean; text?: string }) => {
      if (res.text) this.notice(res.text);
      return res.ok;
    };
    switch (op.op) {
      case 'create':
        return void tell(guilds.create(p, op.name ?? ''));
      case 'invite': {
        const q = this.someone(op.id, op.name);
        if (q) tell(guilds.invite(p, q));
        return;
      }
      case 'accept':
        return void tell(guilds.accept(p));
      case 'decline':
        return void tell(guilds.decline(p));
      case 'leave':
        return void tell(guilds.leave(p));
      case 'expel':
        return void tell(guilds.expel(p, op.id ?? -1));
      case 'rank':
        return void tell(guilds.rank(p, op.id ?? -1, op.rank ?? 0));
      case 'transfer':
        return void tell(guilds.transfer(p, op.id ?? -1));
      case 'titles':
        return void tell(guilds.titles(p, op.titles ?? []));
      case 'notice':
        return void tell(guilds.notice(p, op.text ?? ''));
      case 'expand':
        this.statsDirty = true;
        return void tell(guilds.expand(p));
      case 'emblem':
        this.statsDirty = true;
        return void tell(guilds.emblem(p, op.emblem ?? undefined));
      case 'disband':
        return void tell(guilds.disband(p));
      case 'board':
        return this.board(op.page ?? 0);
      case 'read':
        return this.post(op.id ?? -1);
      case 'post': {
        const res = guilds.post(p, op.title ?? '', op.text ?? '', op.icon ?? 0, !!op.notice);
        if (tell(res) && res.id !== undefined) this.post(res.id);
        return;
      }
      case 'reply':
        tell(guilds.reply(p, op.id ?? -1, op.text ?? ''));
        return this.post(op.id ?? -1);
      case 'edit':
        tell(guilds.edit(p, op.id ?? -1, op.title ?? '', op.text ?? '', op.icon ?? 0));
        return this.post(op.id ?? -1);
      case 'remove':
        if (tell(guilds.remove(p, op.id ?? -1, op.thread)))
          return op.thread !== undefined ? this.post(op.thread) : this.board(0);
        return;
      case 'ranking':
        return this.send({
          type: 'guildRanking',
          guilds: guilds.ranking().map((g) => ({
            name: g.name,
            points: g.points,
            members: g.members.size,
            ...(g.emblem && { emblem: g.emblem }),
          })),
        });
    }
  }
  private board(page: number) {
    const view = this.p.social.guilds.threads(this.p, page);
    if (!view) return this.notice('You are not in a guild.');
    this.send({
      type: 'board',
      page: view.page,
      pages: view.pages,
      threads: view.threads.map((t) => ({
        id: t.id,
        author: t.authorName,
        title: t.title,
        notice: !!t.notice,
        icon: t.icon,
        created: t.created,
        replies: t.replies,
      })),
    });
  }
  private post(id: number) {
    const post = this.p.social.guilds.read(this.p, id);
    if (!post) return this.board(0);
    this.send({
      type: 'board',
      post: {
        id: post.id,
        author: post.authorName,
        authorId: post.author,
        title: post.title,
        body: post.body,
        notice: !!post.notice,
        icon: post.icon,
        created: post.created,
        edited: post.edited,
        replies: post.replies.map((r) => ({
          id: r.id,
          author: r.authorName,
          authorId: r.author,
          body: r.body,
          created: r.created,
        })),
      },
    });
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
  private minigame(op: Extract<Command, { type: 'game' }>) {
    const { p } = this;
    const g = p.game;
    switch (op.op) {
      case 'open': {
        if (g || op.id === undefined) return;
        const refusal =
          roomRefusal(p, op.id) ?? (op.text?.trim() ? undefined : 'Give your room a title.');
        if (refusal) return this.notice(refusal);
        this.motion.dir = 0;
        const room = new MiniGame(p, op.id, op.text!.trim());
        if (op.count) room.setCount(p, op.count);
        return;
      }
      case 'visit': {
        const room = op.id !== undefined ? p.field.games.get(op.id) : undefined;
        if (!room) return this.notice('That game room has closed.');
        if (g === room) return;
        const refusal = room.join(p);
        if (refusal) return this.notice(refusal);
        this.motion.dir = 0;
        return;
      }
      case 'ready':
      case 'unready':
        return g?.setReady(p, op.op === 'ready');
      case 'cards':
        if (op.count) g?.setCount(p, op.count);
        return;
      case 'start':
        return g?.start(p);
      case 'move':
        if (op.index !== undefined) g?.move(p, op.index);
        return;
      case 'giveup':
        return g?.giveUp(p);
      case 'tie':
        return g?.tie(p);
      case 'tieyes':
      case 'tieno':
        return g?.tie(p, op.op === 'tieyes');
      case 'kick':
        return g?.kick(p);
      case 'leave':
        return g?.leave(p);
      case 'say':
        if (op.text) g?.say(p, op.text);
        return;
    }
  }
  private messenger(op: Extract<Command, { type: 'messenger' }>) {
    const { p } = this;
    const go = (x: Writer) => this.packet(In.CuiMessenger, x);
    const room = p.social.messengerView(p);
    switch (op.op) {
      case 'open':
        if (!room) go(new Writer().u8(0).i32(0));
        return;
      case 'invite': {
        if (!op.name) return;
        if (!room) go(new Writer().u8(0).i32(0));
        if ((p.social.messengerView(p)?.members.length ?? 3) >= 3)
          return this.notice('The messenger holds three people.');
        const q = p.social.named(op.name);
        if (!q || q === p) return this.notice(op.name + ' is not online.');
        if (p.social.messengerView(q))
          return this.notice(q.c.name + ' is already chatting with others.');
        go(new Writer().u8(3).string(q.c.name));
        return this.notice('Invited ' + q.c.name + ' to chat.');
      }
      case 'accept': {
        const invite = p.social.messengerInvite(p);
        if (!invite) return this.notice('That invitation has expired.');
        if (room) go(new Writer().u8(2));
        go(new Writer().u8(0).i32(invite.id));
        if (!p.social.messengerView(p)) this.notice('That chat is full or closed.');
        return;
      }
      case 'decline':
        return go(new Writer().u8(5));
      case 'say':
        if (room && op.text) go(new Writer().u8(6).string(op.text));
        return;
      case 'leave':
        if (room) go(new Writer().u8(2));
        return;
    }
  }
  private stall(op: Extract<Command, { type: 'stall' }>) {
    const { p } = this;
    const w = (code: number) => new Writer().u8(code);
    const go = (x: Writer) => this.packet(In.PlayerInteraction, x);
    const mine = p.merchant?.owner === p ? p.merchant : undefined;
    switch (op.op) {
      case 'open': {
        if (p.merchant) return;
        const refusal = stallRefusal(p);
        if (refusal) return this.notice(refusal);
        if (!op.text?.trim()) return this.notice('Give your stall a title.');
        this.motion.dir = 0;
        return go(w(0).u8(4).string(op.text.trim()));
      }
      case 'list': {
        const item = held(p.c, op.uid);
        if (!mine || mine.opened || !item || !op.price) return;
        if (item.cash) return this.notice('Cash items cannot be sold in a stall.');
        const each = Math.min(op.each ?? 1, item.quantity);
        const bundles = Math.max(1, Math.min(op.bundles ?? 1, Math.floor(item.quantity / each)));
        return go(w(22).u8(tab(item.id)).i16(item.slot).i16(bundles).i16(each).i32(op.price));
      }
      case 'unlist':
        if (mine && !mine.opened) {
          const at = mine.view(p).listings.findIndex((l) => l.uid === op.uid);
          if (at >= 0) go(w(27).i16(at));
        }
        return;
      case 'start':
        if (!mine || mine.opened) return;
        if (!mine.view(p).listings.length) return this.notice('Put something up for sale first.');
        go(w(30));
        return this.notice('Your stall is open. Shoppers can click your sign to come in.');
      case 'close':
        if (p.merchant) go(w(10));
        return;
      case 'visit': {
        const stall = op.id !== undefined ? p.field.stalls.get(op.id) : undefined;
        if (!stall) return this.notice('That stall has closed.');
        if (p.busy) return this.notice('Finish what you are doing first.');
        go(w(4).i32(op.id!));
        if (!p.merchant) this.notice('That stall is full. Try again shortly.');
        return;
      }
      case 'buy': {
        if (!p.merchant || mine) return;
        const { listings } = p.merchant.view(p);
        const at = listings.findIndex((l) => l.uid === op.uid);
        const listing = listings[at];
        if (!listing) return;
        const n = Math.min(op.bundles ?? 1, listing.bundles);
        if (p.c.meso < n * listing.price) return this.notice("You don't have enough mesos.");
        return go(w(23).u8(at).i16(n));
      }
      case 'chat':
        if (p.merchant && op.text) go(w(6).string(op.text));
        return;
    }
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
        const item = held(p.c, op.uid);
        const view = p.trade?.view(p);
        if (!item || !view) return;
        const taken = new Set(view.mine.items.map((i) => i.at));
        const at = [1, 2, 3, 4, 5, 6, 7, 8, 9].find((n) => !taken.has(n));
        if (!at) return this.notice('The trade window is full.');
        const n = Math.min(item.quantity, op.quantity ?? item.quantity);
        return go(w(15).u8(tab(item.id)).i16(item.slot).i16(n).u8(at));
      }
    }
  }
  /** The Trading Post tab, search and page last shown. */
  private marketAt = { tab: 2, query: '', page: 0 };
  private readonly viewer = new Viewer();
  /** Send this player's frame; stamp identifies the tick so a field builds its entries once. */
  snapshot(stamp = -1, now = Date.now()) {
    if (this.statsDirty) this.stats();
    if (stamp < 0 || stamp % 6 === 0 || this.communityDirty) {
      this.communityDirty = false;
      this.community();
      this.timers();
    }
    const { field, data, body } = this.p;
    // Reactors change rarely, so their whole list goes out only when one changes.
    if (field !== this.reactorField || field.reactors.stamp !== this.reactorStamp) {
      this.reactorField = field;
      this.reactorStamp = field.reactors.stamp;
      this.send({ type: 'reactors', list: field.reactors.view() });
    }
    const encoded = this.viewer.frame(
      fieldFrame(field, data, stamp),
      body.position,
      Math.round(now),
      this.own(),
    );
    if (encoded) this.send({ type: 'frame' } as FrameWire, encoded);
  }
  /** The last numbered input taken, and the ticks run since. */
  private reached = 0;
  private since = 0;
  /** Counts what moves the player that their browser cannot foresee: blows, and turning to face a target. */
  private pushes = 0;
  private lastOwn = '';
  private ownAt = 0;
  /** Why the player's keys may be ignored. */
  private holding() {
    const { p } = this;
    return (
      (this.held || p.merchant?.owner === p || p.game ? hold.rooted : 0) |
      (p.c.hp ? 0 : hold.still) |
      (p.ailing(122) ? hold.grounded : 0)
    );
  }
  /**
   * The player's own movement for their browser, which moves them by itself
   * from the last report: sent when an input was taken or something it cannot
   * foresee happened, and twice a second while moving in case they part ways.
   */
  private own() {
    const m = this.motion.save(),
      holding = this.holding();
    const key = [this.reached, m.dir, m.vdir, m.speed, m.jumpPower, holding, this.pushes].join();
    const moving = m.vx || m.vy || (m.climb && m.vdir);
    if (key === this.lastOwn && !(moving && this.since - this.ownAt >= TICKS / 2)) return;
    this.lastOwn = key;
    this.ownAt = this.since;
    const { x, y, vx, vy, floor, climb, dir, vdir, left, speed, jumpPower } = m;
    const own: OwnWire = [
      this.reached,
      this.since,
      x,
      y,
      vx,
      vy,
      floor,
      climb,
      dir,
      vdir,
      left ? 1 : 0,
      speed,
      jumpPower,
      holding,
    ];
    return JSON.stringify(own);
  }
  /** Take note of a numbered input. */
  private reach(n: number | undefined) {
    if (n === undefined) return;
    this.reached = n;
    this.since = this.ownAt = 0;
  }
  /** Set after the player's own party, buddy or trade action, to show it at once. */
  private communityDirty = false;
  private reactorField?: Field;
  private reactorStamp = -1;
  // Only the field's controller drives its monsters, so each moves once a tick.
  private patrol() {
    const p = this.p;
    if (p.field.controller !== p) return;
    const now = p.channel.now();
    this.herd.step(p.field.mobs.values(), now, 1 / TICKS);
    mobMind(p.field, now, (id) => this.client?.mobGait(id));
  }
  step(now: number) {
    this.patrol();
    this.autoLoot(now);
    if (now >= this.carnivalAt) {
      this.carnivalAt = now + 500;
      this.carnival();
      this.quiz();
      this.coconut();
      this.snowball();
    }
    const p = this.p,
      m = this.motion;
    this.since++;
    if (!p.c.hp) {
      m.dir = 0;
      return;
    }
    const pace = this.pace();
    m.speed = pace.speed;
    m.jumpPower = pace.jump;
    // A monster's hold: a stun roots the player, a seduction walks them toward
    // the monster, and a slow drags their feet to a fifth of their speed.
    const stun = p.ailing(123),
      seduce = p.ailing(128),
      slow = p.ailing(126);
    if (stun) m.dir = 0;
    else if (seduce) m.dir = (seduce.from ?? m.x) < m.x ? -1 : 1;
    if (stun || seduce) this.held = true;
    else if (this.held) {
      this.held = false;
      m.dir = this.wanted;
    }
    if (slow) m.speed = Math.max(20, Math.round((m.speed * (100 - slow.x)) / 100));
    m.step(1 / TICKS);
    this.rest(now);
    p.companions.follow(1 / TICKS, this.map.lines);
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
      // Monsters without a body attack, such as Zakum's arms, don't hurt by touch.
      if (mob && !mob.friendly && mob.info.IsBodyAttack) {
        this.lastHit = now;
        this.packet(
          In.TakeDamage,
          new Writer()
            .u8(255)
            .i32(mobDamage(p, mob, mob.info.WeaponAttack ?? 8, false))
            .u8(0)
            .i32(mob.oid)
            .i32(mob.spawn.MapleId)
            .u8(stance),
        );
      }
    }
  }
  private restedAt = Date.now();
  /** Standing still for ten seconds gives back some HP and MP, as in the client. */
  private rest(now: number) {
    const { p, motion: m } = this;
    const { c } = p;
    if (m.dir || !m.floor || p.ailing(125) || (c.hp >= p.buffs.maxHp && c.mp >= p.buffs.maxMp)) {
      this.restedAt = now;
      return;
    }
    if (now - this.restedAt < 10000) return;
    this.restedAt = now;
    const { hp, mp } = recovery(c, p.data);
    this.packet(In.HealOverTime, new Writer().i32(0).i16(hp).i16(mp));
  }
  // Administrators can have drops within reach collected as they land.
  private autoLoot(now: number) {
    const p = this.p;
    if (!p.admin || !this.tools.flags.autoLoot || !p.c.hp || now < this.nextLoot) return;
    this.nextLoot = now + 90;
    this.pickUp(240, 240);
  }
  /**
   * Pick up the nearest drop this player may take within reach: the client's
   * pickup box around the character, wider than it is tall. Drops owned by
   * someone else for their first 15 seconds, and ones that just failed because
   * the bag is full, are passed over so a held key keeps sweeping the floor.
   */
  private pickUp(reachX = 60, reachY = 50) {
    const p = this.p;
    const now = p.channel.now();
    const at = p.body.position;
    for (const [oid, until] of this.unreachable)
      if (until <= now || !p.field.drops.has(oid)) this.unreachable.delete(oid);
    let best: { oid: number } | undefined;
    let distance = Infinity;
    for (const d of p.field.drops.values()) {
      if (d.owner && d.owner !== p.c.id && now - d.created < 15000) continue;
      if (this.unreachable.has(d.oid)) continue;
      const dx = Math.abs(d.position.x - at.x),
        dy = Math.abs(d.position.y - at.y);
      if (dx > reachX || dy > reachY) continue;
      const how = dx + dy * 2;
      if (how < distance) {
        best = d;
        distance = how;
      }
    }
    if (!best) return;
    this.packet(In.DropPickup, new Writer().point(at).i32(best.oid));
    if (p.field.drops.has(best.oid)) this.unreachable.set(best.oid, now + 3000);
  }
  private strike(id = 0) {
    const { field, body, c, data } = this.p;
    if (this.motion.climb || !this.p.ready('browserSwing', 360)) return;
    const weapon = c.items.find((i) => i.slot === -11);
    if (!weapon) return this.notice('Equip a weapon in your bag.');
    const skill = id ? data.skills.get(id)?.[c.skills[id] ?? 0] : undefined;
    if (id && !skill) return;
    const refusal = id ? attackRefusal(this.p, id) : undefined;
    if (refusal) return this.notice(refusal);
    if (id && cooling(this.p, id)) return;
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
    const reach = magic || ranged ? 660 : 138;
    // Aim past what cannot be hurt yet: Zakum's body behind its arms, Horntail behind his parts.
    const mob = nearest(
      [...field.mobs.values()].filter((m) => !m.friendly && !shielded(field, m)),
      body.position,
      (m) => m.position,
      reach,
    );
    if (mob) {
      const left = mob.position.x < body.position.x;
      if (left !== this.motion.left) this.pushes++;
      this.motion.left = left;
    }
    const targets = this.targets(mob, skill, reach);
    const hits = Math.min(15, skill?.HitCount ?? skill?.CostBullet ?? 1);
    const swing = new Writer()
      .u8(targets.length * 16 + (targets.length ? hits : 0))
      .i32(id)
      .u8(2)
      .u8(this.motion.left ? 129 : 1)
      .u8(0);
    if (ammo) swing.i16(ammo.slot).u8(0);
    const before = new Map(targets.map((m) => [m, m.hp]));
    for (const mob of targets) {
      const { buffs } = this.p;
      const main = magic
        ? buffs.stat(c.int) * 1.7
        : weaponBase(
            {
              str: buffs.stat(c.str) + equipped(this.p, 'Strength'),
              dex: buffs.stat(c.dex) + equipped(this.p, 'Dexterity'),
              luk: buffs.stat(c.luk) + equipped(this.p, 'Luck'),
            },
            data,
            weapon.id,
            ranged,
          );
      const base =
        ((main * (skill?.MagicAttack ?? skill?.Damage ?? 100)) / 100) *
        (magic ? 1 : damageBonus(this.p, id));
      swing.i32(mob.oid).zeros(14);
      const [least, high] = hitRoll;
      const low = Math.min(high, least + beholderMastery(this.p));
      if (id === snipe) {
        swing.u32(195000 + Math.floor(this.p.channel.random() * 5000));
        continue;
      }
      // Sharp Eyes: some hits are critical, for its share more damage.
      const sharp = this.p.buffs.value(Effect.sharpEyes);
      for (let hit = 0; hit < hits; hit++) {
        const roll = Math.ceil(base * (low + this.p.channel.random() * (high - low)));
        const critical = sharp && this.p.channel.random() * 100 < sharp >> 8;
        swing.u32(critical ? (Math.ceil((roll * (sharp & 255)) / 100) | 0x80000000) >>> 0 : roll);
      }
    }
    this.packet(
      magic ? In.AttackMagic : ranged ? In.AttackRanged : In.AttackMelee,
      swing.point(body.position),
    );
    if (this.p.admin && this.tools.flags.oneHit)
      for (const mob of targets) if (field.mobs.has(mob.oid)) damageMob(this.p, mob, mob.hp);
    field.reactors.strike(this.p, this.motion.left, magic || ranged ? REACH.ranged : REACH.melee);
    this.p.channel.events.strike(this.p, this.motion.left, magic || ranged ? REACH.ranged : REACH.melee);
    this.send({
      type: 'strike',
      id: c.id,
      left: this.motion.left,
      targets: targets.map((m) => ({ at: { ...m.position }, damage: before.get(m)! - m.hp })),
      skill: id || undefined,
    });
  }
  /**
   * The monsters an attack hits: the nearest, or for a skill that hits several,
   * every one in its area (the client's lt and rb, mirrored when the caster faces
   * right), nearest first, up to its count.
   */
  private targets(first: Mob | undefined, skill: Skill | undefined, reach: number) {
    const count = Math.min(15, skill?.MobCount ?? 1);
    if (!first || count <= 1) return first ? [first] : [];
    const at = this.p.body.position,
      left = this.motion.left;
    const lt = skill?.Lt,
      rb = skill?.Rb;
    // Without an area, a skill reaches its usual range ahead of the caster.
    const [x0, x1, y0, y1] =
      lt && rb
        ? [left ? lt.X : -rb.X, left ? rb.X : -lt.X, lt.Y, rb.Y]
        : [left ? -reach : -30, left ? 30 : reach, -100, 100];
    return [...this.p.field.mobs.values()]
      .filter((m) => {
        const dx = m.position.x - at.x,
          dy = m.position.y - at.y;
        return (
          m.hp > 0 &&
          !m.friendly &&
          !shielded(this.p.field, m) &&
          dx >= x0 &&
          dx <= x1 &&
          dy >= y0 &&
          dy <= y1
        );
      })
      .sort(
        (a, b) =>
          Math.hypot(a.position.x - at.x, a.position.y - at.y) -
          Math.hypot(b.position.x - at.x, b.position.y - at.y),
      )
      .slice(0, count);
  }
  /** Cash items that take a message, a destination or a choice, through the client's handler. */
  private special(msg: Extract<Command, { type: 'special' }>) {
    const { c } = this.p,
      item = held(c, msg.uid);
    if (!item || !specials.has(item.id)) return;
    const w = new Writer().i16(item.slot).i32(item.id),
      kind = specialKind(item.id);
    if (kind === 'rock') {
      if (msg.map !== undefined) w.u8(0).i32(msg.map);
      else if (msg.name) w.u8(1).string(msg.name);
      else return this.notice('Choose a saved map or a player.');
    } else if (kind === 'reset') {
      if (!msg.add || !msg.subtract) return this.notice('Choose a stat to raise and one to lower.');
      w.i32(statBits[msg.add]).i32(statBits[msg.subtract]);
    } else if (kind === 'megaphone' || kind === 'channel' || kind === 'world' || kind === 'weather') {
      if (!msg.text) return this.notice('Write a message first.');
      const left = this.p.mutedUntil - Date.now();
      if (left > 0) return this.notice(`You are muted for ${Math.ceil(left / 60000)} more minutes.`);
      w.string(msg.text);
      if (kind === 'world') w.u8(msg.whisper ? 1 : 0);
    }
    this.packet(In.UseCashItem, w);
    this.statsDirty = true;
  }
  /** The Teleport Rock's saved maps, and whether this one can be saved. */
  private rocks() {
    const { c, data } = this.p;
    const name = (id: number) => data.names.Maps[id] ?? 'Map ' + id;
    const limit = data.maps.get(c.map)?.FieldLimit ?? 0;
    this.send({
      type: 'rocks',
      maps: c.rocks.map((id) => ({ id, name: name(id) })),
      here: { id: c.map, name: name(c.map), allowed: !(limit & 0x40) && !this.p.instance },
    });
  }
  private use(item: Item | undefined) {
    const { c, data } = this.p;
    if (!item) return;
    const ref = data.items.get(item.id);
    if (!ref) return;
    if (tab(item.id) === 2)
      this.packet(
        ref.CMoveTo !== undefined ? In.UseReturnScroll : In.UseItem,
        new Writer().i16(item.slot).i32(item.id),
      );
    else if (tab(item.id) === 5 && item.pet) this.packet(In.PetEnterField, new Writer().i16(item.slot));
    else if (tab(item.id) === 1) {
      const slots = bodySlots(ref);
      if (!slots.length) return;
      // A ring goes on the first free finger, or swaps with the first.
      const to =
        item.slot < 0
          ? Array.from({ length: 24 }, (_, i) => i + 1).find(
              (n) => !c.items.some((t) => tab(t.id) === 1 && t.slot === n),
            )
          : (slots.find((s) => !c.items.some((t) => t.slot === s)) ?? slots[0]);
      if (to) this.packet(In.InventoryChangeSlot, new Writer().u8(1).i16(item.slot).i16(to).i16(1));
    }
  }
  input(msg: Command) {
    const p = this.p,
      { c, body } = p;
    switch (msg.type) {
      case 'walk':
        this.reach(msg.n);
        this.wanted = p.merchant?.owner === p || p.game ? 0 : msg.dir;
        if (!this.held) this.motion.dir = this.wanted;
        return;
      case 'climb':
        this.reach(msg.n);
        if (p.ailing(123) || p.ailing(128) || p.merchant?.owner === p || p.game) return;
        this.motion.vdir = msg.dir;
        this.motion.grab();
        return;
      case 'unbuff':
        // Only what is yours to call off: a potion or a skill, not a monster's hold.
        if (p.buffs.active(msg.id)) this.packet(In.SkillStop, new Writer().i32(msg.id));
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
      case 'carnival': {
        const run = p.instance;
        if (!(run instanceof Carnival)) return;
        const why = run.buy(p, msg.tab, msg.index);
        if (why) this.notice(why);
        return this.carnival();
      }
      case 'cast': {
        if (p.ailing(123)) return this.notice('You are stunned.');
        const level = c.skills[msg.id];
        if (!level || !canLearn(c, msg.id)) return;
        const skill = p.data.skills.get(msg.id)?.[level];
        if (
          ((skill?.Damage || skill?.MagicAttack) && !summons.has(msg.id) && !damageBuffs.has(msg.id)) ||
          msg.id === snipe
        )
          return this.strike(msg.id);
        const mp = c.mp;
        this.packet(In.SkillUse, new Writer().i32(msg.id).u8(level));
        if (c.mp !== mp) this.send({ type: 'sound', name: `Skill/${msg.id}/Use` });
        return;
      }
      case 'stat':
        return this.packet(In.DistributeAp, new Writer().i32(statBits[msg.key]));
      case 'chat':
        return this.talk(msg);
      case 'guild':
        this.communityDirty = true;
        return this.guild(msg);
      case 'item':
        return this.use(c.items.find((i) => i.uid === msg.uid));
      case 'dropItem': {
        const item = held(c, msg.uid);
        if (!item || !c.hp) return;
        if (item.cash) return this.notice('Cash items cannot be dropped.');
        const n = Math.min(msg.quantity, item.quantity);
        return this.packet(
          In.InventoryChangeSlot,
          new Writer().u8(tab(item.id)).i16(item.slot).i16(0).i16(n),
        );
      }
      case 'dropMeso':
        if (!c.hp) return;
        if (c.meso < msg.amount) return this.notice('You do not have that many mesos.');
        return this.packet(In.MesoDrop, new Writer().i32(msg.amount));
      case 'use': {
        const item = c.items.find((i) => i.id === msg.id && i.slot > 0);
        if (!item) return this.notice(`No ${p.data.names.Items[msg.id] ?? 'items'} left.`);
        return this.use(item);
      }
      case 'special':
        return this.special(msg);
      case 'rock':
        if (msg.op === 'list') return this.rocks();
        if (msg.op === 'save') return this.packet(In.TeleportRockUse, new Writer().u8(1));
        if (msg.map !== undefined) this.packet(In.TeleportRockUse, new Writer().u8(0).i32(msg.map));
        return;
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
        const item = held(c, msg.uid);
        if (!p.shop || !item) return;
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
          shopCommand(p, msg.op, String((msg.op === 'claim' ? msg.uid : msg.n) ?? 0), msg.name);
          this.statsDirty = true;
        }
        return this.send({ type: 'cash', ...cashView(p, msg.op === 'open') });
      }
      case 'party':
        this.communityDirty = true;
        return this.party(msg);
      case 'buddy':
        this.communityDirty = true;
        return this.buddy(msg);
      case 'market': {
        const view = this.marketAt;
        const tabIndex = msg.tab ?? view.tab,
          query = msg.query ?? (msg.tab !== undefined ? '' : view.query),
          page =
            msg.page ??
            (msg.op === 'open' && (msg.tab !== undefined || msg.query !== undefined) ? 0 : view.page);
        this.marketAt = { tab: tabIndex, query, page };
        let refusal: string | undefined;
        if (msg.op !== 'open') {
          if (p.busy || !c.hp) return this.notice('Finish what you are doing first.');
          if (msg.op === 'sell') refusal = sell(p, held(c, msg.uid), msg.quantity ?? 1, msg.price ?? 0);
          else if (msg.id === undefined) return;
          else refusal = msg.op === 'buy' ? buy(p, msg.id) : settle(p, msg.id);
          if (refusal) this.notice(refusal);
          else this.statsDirty = true;
        }
        return this.send({ type: 'market', ...marketView(p, tabIndex, query, page) });
      }
      case 'messenger':
        this.communityDirty = true;
        return this.messenger(msg);
      case 'game':
        this.communityDirty = true;
        return this.minigame(msg);
      case 'stall':
        this.communityDirty = true;
        this.stall(msg);
        this.statsDirty = true;
        return;
      case 'trade':
        this.communityDirty = true;
        this.trade(msg);
        // Items and mesos may have moved.
        this.statsDirty = true;
        return;
      case 'vault': {
        if (p.storageFee === undefined) return;
        const w = new Writer();
        if (msg.op === 'put') {
          const item = held(c, msg.uid);
          if (!item) return;
          w.u8(4)
            .i16(item.slot)
            .i32(item.id)
            .i16(Math.min(msg.quantity ?? item.quantity, item.quantity));
        } else if (msg.op === 'take') {
          // The server counts storage items per inventory tab.
          const item = p.vault.items.find((i) => i.uid === msg.uid);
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
        if (p.ailing(123)) return this.notice('You are stunned.');
        this.strike();
        break;
      case 'jump':
      case 'drop': {
        this.reach(msg.n);
        if (p.merchant?.owner === p || p.game) break;
        // Weakness, a stun or a seduction keeps the player's feet on the ground.
        if (p.ailing(122) || p.ailing(123) || p.ailing(128)) break;
        const before = this.motion.vy;
        this.motion.jump(msg.key === 'drop');
        // A page that counts its inputs has played the jump already.
        if (this.motion.vy < before && msg.n === undefined)
          this.send({ type: 'sound', name: 'Game/Jump' });
        break;
      }
      case 'portal': {
        if (p.companions.enterDoor()) break;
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
        const potion = c.items.find((i) => i.id === 2000000);
        if (!potion) this.notice('No Red Potions left.');
        else if (c.hp < c.maxHp) this.use(potion);
        else this.notice('HP is full.');
        break;
      }
      case 'loot':
        if (p.c.hp) this.pickUp();
        break;
    }
  }
}
