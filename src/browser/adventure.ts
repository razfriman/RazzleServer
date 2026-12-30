import type { Player } from '../game/player.ts';
import { portalScripts, scriptedDestinations } from '../game/portals.ts';
import { mountNeed, mountSlot, mountState, riding } from '../game/mounts.ts';
import { Carnival } from '../game/carnival.ts';
import { point, type Skill } from '../game/data.ts';
import { specialKind, specials } from '../client/cashitems.ts';
import { tab, type Item } from '../game/character.ts';
import { bodySlots, held } from '../game/inventory.ts';
import {
  attackRefusal,
  beholderMastery,
  cast,
  cooling,
  damageBonus,
  damageBuffs,
  snipe,
  summons,
} from '../game/skills.ts';
import { Effect } from '../game/buffs.ts';
import { experience } from '../game/experience.ts';
import type { RockResult, ShopResult, Signal, StorageProblem } from '../game/signals.ts';
import type { Prompt } from '../scripts/dialogue.ts';
import * as economy from '../game/economy.ts';
import { forgetMap, saveMap, special } from '../game/special.ts';
import { Trade } from '../game/trade.ts';
import { canLearn } from '../game/jobs.ts';
import { apRange, hitRoll, skillCap, rangedWeapon, requirements, weaponBase } from '../game/ability.ts';
import { journal } from '../game/quests.ts';
import { Motion, TICKS } from '../client/physics.ts';
import { terrain, walls } from '../game/terrain.ts';
import { equipped, scroll, slotsLeft } from '../game/equipment.ts';
import { whiteScroll } from '../client/scrolls.ts';
import { docked } from '../game/travel.ts';
import { faceItem, faceOf } from '../client/faces.ts';
import type {
  Command,
  Community,
  Event,
  FrameWire,
  MapView,
  OwnWire,
  Point,
  Timer,
  Report,
} from './messages.ts';
import { hold } from '../client/predict.ts';
import { appearance, fieldFrame, lookKey, stances, Viewer } from './frames.ts';
import type { ClientAssets } from '../wz/assets.ts';
import { Reports } from './reports.ts';
import { AdminTools } from './admin.ts';
import { attack, damageMob, shielded, touched, type Swing } from '../game/combat.ts';
import { mobDamage } from '../game/mobai.ts';
import type { Field, Mob } from '../game/field.ts';
import { REACH } from '../game/reactors.ts';
import { moderate, online } from '../game/moderation.ts';
import { Merchant, permits, stallRefusal } from '../game/merchant.ts';
import { gameSets, MiniGame, roomRefusal } from '../game/minigame.ts';
import { achievements } from '../game/achievements.ts';
import { deliver, inbox } from '../game/mail.ts';
import { buy, marketView, sell, settle } from '../game/market.ts';
import { useBenefit, renamePet } from '../game/benefits.ts';
import { isPet, isBenefit, nameTag } from '../client/benefits.ts';
import { cashView, shopCommand } from '../game/shop.ts';
import { expandCost, guildRules } from '../game/guilds.ts';
export { appearance, lookKey };
/** How far away a clicked NPC can be: about a screen, as in the client. */
export const reach = 1000;
const shopResults: Record<ShopResult, string> = {
  bought: 'Bought.',
  sold: 'Sold.',
  recharged: 'Recharged.',
  poor: 'You do not have enough mesos.',
  full: 'Your bag is full.',
  unsellable: 'That cannot be sold here.',
  unrechargeable: 'That cannot be recharged.',
};
const storageProblems: Record<StorageProblem, string> = {
  stuck: 'That cannot be moved.',
  poor: 'You do not have enough mesos.',
  full: 'Your storage is full.',
};
const rockProblems: Record<Exclude<RockResult, 'changed'>, string> = {
  offline: 'That player is not online, or is somewhere the rock cannot reach.',
  unreachable: 'The rock cannot take you there.',
  forbidden: 'You cannot use the rock here.',
  unsaved: 'This map cannot be saved: it may be full, already saved or out of reach.',
};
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
  /** Whether a page of a conversation is waiting for an answer. */
  private asked = false;
  private statsDirty = true;
  private lastHit = 0;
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
  private readonly send: (event: Event, encoded?: string | Uint8Array) => void;
  private readonly client?: ClientAssets;
  constructor(
    player: Player,
    send: (event: Event, encoded?: string | Uint8Array) => void,
    client?: ClientAssets,
  ) {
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
  private field(revision = false) {
    const { field, body, c, data, channel } = this.p;
    this.asked = false;
    this.forget();
    const lines = terrain(field.info);
    const base = this.client?.ladders(c.map) ?? data.mechanics?.maps[c.map]?.ladders ?? [];
    const ladders = field.info.climbs ? base.concat(field.info.climbs) : base;
    const sides = walls(field.info);
    const original = data.maps.get(c.map);
    const overlay =
      original &&
      (original.Footholds !== field.info.Footholds || field.info.climbs || (!this.client && base.length))
        ? {
            lines: terrain(original).length,
            walls: walls(original).length,
            ladders: this.client ? base.length : 0,
          }
        : undefined;
    this.motion = new Motion(lines, body.position, ladders, sides);
    this.since = 0;
    this.map = {
      type: 'field',
      ...(overlay && { overlay }),
      ...(field.info.music && { music: field.info.music }),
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
        data.maps.has(t.DestinationMapId ?? 0) ||
        (t.Script && scriptedDestinations(c.map, t.Script).length)
          ? { ...point(t.Position), name: t.Label }
          : { ...point(t.Position), name: t.Label, hidden: true as const },
      ),
    };
    this.send(revision ? { ...this.map, revision: true } : this.map);
  }
  /** The browser starts afresh, on a new map or connection: send everything again as it comes up. */
  private forget() {
    this.statsDirty = true;
    this.viewer.reset();
    // The browser forgets the reactors with each new map, even one entered again from inside it.
    this.reactorField = undefined;
    this.lastOwn = undefined;
    this.lastShip = undefined;
  }
  /** The connection dropped: stand still, and end what cannot wait for it to come back. */
  pause() {
    this.wanted = this.motion.dir = this.motion.vdir = 0;
    this.asked = false;
    this.p.closeInteraction(true);
  }
  /** The player is back on a new connection, whose browser knows nothing yet. */
  resume() {
    this.forget();
    this.reports.reset();
    this.lastCarnival = this.lastQuiz = this.lastTimers = '';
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
  /** Turn what the game says into the browser's events. The game's own objects stay on this side. */
  receive(signal: Signal) {
    const { p } = this,
      { names } = p.data;
    switch (signal.type) {
      case 'terrain':
        return this.field(true);
      case 'entered':
        this.tune = '';
        this.weather = undefined;
        this.field();
        return this.countdown(0);
      case 'stats':
        this.statsDirty = true;
        return;
      case 'buffs':
        // Buffs change what the stat window shows.
        this.statsDirty = true;
        return this.timers();
      case 'community':
        // Trades and stalls show through the community view, and move items as they end.
        this.communityDirty = this.statsDirty = true;
        return;
      case 'npcs': {
        // An NPC that appeared after the map was drawn, as one a quest calls up.
        if (this.map?.id !== p.c.map) return;
        const npcs = this.npcList();
        if (
          npcs.length === this.map.npcs.length &&
          npcs.every((n) => this.map.npcs.some((old) => old.id === n.id))
        )
          return;
        this.map.npcs = npcs;
        return this.send({ type: 'npcs', npcs });
      }
      case 'closed':
        if (Date.now() - this.noticedAt > 100) this.notice('This passage is closed.');
        return;
      case 'notice':
        return this.notice(signal.text);
      case 'megaphone': {
        const { text, world } = signal;
        return this.send({ type: 'megaphone', text, world: !!world, ...world });
      }
      case 'say':
        return this.send({
          type: 'chat',
          id: signal.id,
          name: p.field.players.get(signal.id)?.c.name ?? 'Player',
          text: signal.text,
        });
      case 'whisper':
        return this.send({ type: 'chat', name: signal.from, text: signal.text, channel: 'whispered' });
      case 'whispered': {
        const { name, text, found } = signal;
        if (!found) return this.notice(name + ' is not online.');
        return this.send({ type: 'chat', name, text, channel: 'whisper' });
      }
      case 'clock':
        return this.countdown(signal.seconds);
      case 'music':
        this.tune = signal.name;
        return this.send(signal);
      case 'weather': {
        const info = p.data.items.get(signal.item);
        const event = {
          type: 'weather' as const,
          item: signal.item,
          text: info?.Weather ? signal.text : '',
          art: info?.Weather ?? '',
          float: (info?.Weather && info.WeatherFloat) || 0,
          ms: info?.Weather ? Math.max(0, p.field.weatherUntil - p.channel.now()) : 0,
        };
        this.weather = event.ms ? { event, until: Date.now() + event.ms } : undefined;
        return this.send(event);
      }
      case 'rock':
        if (signal.result === 'changed') return this.rocks();
        return this.notice(rockProblems[signal.result]);
      case 'mailbox':
        return this.send(signal);
      case 'dialogue':
        return this.page(signal.npc, signal.prompt);
      case 'shop':
        return this.send({
          type: 'shop',
          npc: signal.npc,
          name: names.Npcs[signal.npc] ?? 'Shop',
          offers: (p.shop ?? [])
            .map((o, index) => {
              const ref = p.data.items.get(o.MapleId);
              return {
                id: o.MapleId,
                name: names.Items[o.MapleId] ?? 'Item',
                price: o.Price ?? 0,
                index,
                stack: ref?.IsRechargeable ? 1 : (ref?.MaxPerStack ?? 1),
              };
            })
            .filter((o) => o.price > 0),
          recharge: (p.shop ?? []).flatMap((o) => {
            const ref = p.data.items.get(o.MapleId);
            return o.UnitRechargeRate && ref?.IsRechargeable
              ? [{ id: o.MapleId, full: ref.MaxPerStack ?? 1, rate: o.UnitRechargeRate }]
              : [];
          }),
        });
      case 'shopResult':
        this.notice(shopResults[signal.result]);
        return this.send({ type: 'sound', name: 'Game/PickUpItem' });
      case 'storage':
        if (signal.npc !== undefined) this.storageNpc = signal.npc;
        if (signal.problem) this.notice(storageProblems[signal.problem]);
        return this.sendStorage();
      default:
        // The rest reach the page just as the game says them.
        return this.send(signal);
    }
  }
  /** Show a page of a conversation. */
  private page(npc: number, prompt: Prompt) {
    this.asked = true;
    const { type } = prompt;
    const options =
      type === 4
        ? prompt.options.map((o) => plain(this.names(o)))
        : type === 1
          ? ['No', 'Yes']
          : [type === 0 && prompt.next ? 'Next' : 'OK'];
    // Some pages list their options in the text too. Without them, colour codes and
    // blank lines left at the end would only pad the box.
    const text = this.names(prompt.text.replace(/#L\d+#.*?#l/gs, ''))
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/(\s|#[bkrdgen])+$/, '')
      .trim();
    this.send({
      type: 'dialogue',
      name: this.p.data.names.Npcs[npc] ?? 'Guide',
      npc,
      options,
      text,
      range: type === 3 ? [prompt.min, prompt.max] : undefined,
    });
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
  private readonly reports = new Reports();
  /** Send a report, or what changed in it since the last one. */
  private report(event: Report) {
    const encoded = this.reports.encode(event);
    if (encoded) this.send(event, encoded);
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
    this.report({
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
      items: c.items.map((item) => {
        const { uid, id, slot, quantity, bonus, successes, pet } = item;
        const order = pet ? this.p.companions.order(uid) : 0;
        const slots = item.slots ?? (slotsLeft(data, item) || undefined);
        return {
          uid,
          id,
          slot,
          quantity,
          ...(pet && isPet(id) && { pet: { ...pet, out: order > 0, ...(order && { order }) } }),
          ...(bonus && Object.values(bonus).some(Boolean) && { bonus }),
          ...(slots !== undefined && { slots }),
          ...(successes && { successes }),
          name: data.names.Items[id] ?? 'Item ' + id,
          usable:
            tab(id) <= 2 ||
            (!!pet && isPet(id)) ||
            isBenefit(id) ||
            permits.includes(id) ||
            gameSets.includes(id) ||
            specials.has(id) ||
            !!data.items.get(id)?.Chair ||
            faceOf(id) !== undefined,
          ...(slot > 0 && data.items.get(id)?.SalePrice ? { price: data.items.get(id)!.SalePrice } : {}),
        };
      }),
    });
    this.statsDirty = false;
    this.report({ type: 'quests', ...journal(this.p) });
  }
  private lastCarnival = '';
  private carnivalAt = 0;
  private lastQuiz = '';
  private lastCoconut = '';
  private lastShip?: boolean;
  /** The ship at a station's dock, told of as it comes and goes. */
  private ship() {
    const { p } = this;
    if (!p.field.info.HasShip) return;
    const here = docked(p.channel.now());
    if (here === this.lastShip) return;
    this.lastShip = here;
    this.send({ type: 'ship', docked: here });
  }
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
    this.report(view);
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
  /** Chat to the map, or to the party, guild, buddies or one player. */
  private talk(msg: Extract<Command, { type: 'chat' }>) {
    const { p } = this;
    const to = msg.to ?? 'all';
    if (to === 'all' || msg.text.startsWith(p.config.CommandIndicator))
      return p.act(() => p.chat(msg.text), 'nothing');
    const left = p.mutedUntil - Date.now();
    if (left > 0) return this.notice(`You are muted for ${Math.ceil(left / 60000)} more minutes.`);
    if (!p.ready('chat', 250)) return this.notice('You are chatting too fast.');
    const { social } = p;
    const group = (channel: 'party' | 'buddy', list: Player[]) => {
      for (const q of new Set([p, ...list]))
        q.send({ type: 'chat', channel, name: p.c.name, text: msg.text });
    };
    switch (to) {
      case 'party':
        if (!social.party(p)) return this.notice('You are not in a party.');
        return group('party', social.members(p));
      case 'buddy':
        return group(
          'buddy',
          p.store.contacts(p.c.id).flatMap((b) => (b.accepted ? (social.online.get(b.id) ?? []) : [])),
        );
      case 'guild': {
        const res = social.guilds.chat(p, msg.text);
        if (!res.ok) this.notice(res.text);
        return;
      }
      case 'whisper': {
        const { name, text } = msg;
        if (!name) return this.notice('Whisper to whom?');
        if (name.toLowerCase() === p.c.name.toLowerCase()) return this.notice("That's you!");
        return p.act(() => p.whisper(name, text), 'nothing');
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
    const { p } = this,
      { social } = p;
    switch (op.op) {
      case 'create':
        return p.act(() => social.startParty(p));
      case 'leave':
        return p.act(() => social.leaveParty(p));
      case 'accept': {
        const invite = social.invitation(p);
        if (!invite) return this.notice('That invitation has expired.');
        return p.act(() => social.acceptParty(p, invite.id));
      }
      case 'decline':
        return p.act(() => social.declineParty(p));
      case 'invite': {
        const q = this.someone(op.id, op.name);
        if (!q) return;
        if (social.party(q)) return this.notice(q.c.name + ' is already in a party.');
        // Inviting without a party starts one, as later clients do.
        if (!social.party(p)) p.act(() => social.startParty(p));
        if (social.party(p)?.leader !== p.c.id) return this.notice('Only the party leader can invite.');
        p.act(() => social.inviteToParty(p, q));
        return this.notice('Invited ' + q.c.name + ' to your party.');
      }
      case 'kick': {
        const { id } = op;
        if (id !== undefined) p.act(() => social.kickFromParty(p, id));
        return;
      }
    }
  }
  private buddy({ op, id, name: typed }: Extract<Command, { type: 'buddy' }>) {
    const { p } = this,
      { social } = p;
    this.buddiesAt = 0;
    if (op === 'add') {
      const name = typed ?? (id !== undefined ? social.online.get(id)?.c.name : undefined);
      if (!name) return this.notice('Type a name to add.');
      if (name.toLowerCase() === p.c.name.toLowerCase()) return this.notice("That's you!");
      return p.act(() => social.buddy(p, { add: name }));
    }
    if (id !== undefined)
      p.act(() => social.buddy(p, op === 'accept' ? { accept: id } : { remove: id }));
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
  // The messenger is its own window, usable while trading or minding a stall.
  private messenger(op: Extract<Command, { type: 'messenger' }>) {
    const { p } = this,
      { social } = p;
    const go = (work: () => void) => p.act(work, 'life');
    const room = social.messengerView(p);
    switch (op.op) {
      case 'open':
        if (!room) go(() => social.openMessenger(p));
        return;
      case 'invite': {
        if (!op.name) return;
        if (!room) go(() => social.openMessenger(p));
        if ((social.messengerView(p)?.members.length ?? 3) >= 3)
          return this.notice('The messenger holds three people.');
        const q = social.named(op.name);
        if (!q || q === p) return this.notice(op.name + ' is not online.');
        if (social.messengerView(q)) return this.notice(q.c.name + ' is already chatting with others.');
        go(() => social.inviteToMessenger(p, q));
        return this.notice('Invited ' + q.c.name + ' to chat.');
      }
      case 'accept': {
        const invite = social.messengerInvite(p);
        if (!invite) return this.notice('That invitation has expired.');
        if (room) go(() => social.leaveMessenger(p));
        go(() => social.joinMessenger(p, invite.id));
        if (!social.messengerView(p)) this.notice('That chat is full or closed.');
        return;
      }
      case 'decline':
        return go(() => social.declineMessenger(p));
      case 'say': {
        const { text } = op;
        if (room && text) go(() => social.sayInMessenger(p, text));
        return;
      }
      case 'leave':
        if (room) go(() => social.leaveMessenger(p));
        return;
    }
  }
  private stall(op: Extract<Command, { type: 'stall' }>) {
    const { p } = this,
      { merchant } = p;
    const go = (work: () => void) => p.act(work, 'life');
    const mine = merchant?.owner === p ? merchant : undefined;
    switch (op.op) {
      case 'open': {
        if (merchant) return;
        const refusal = stallRefusal(p),
          title = op.text?.trim();
        if (refusal) return this.notice(refusal);
        if (!title) return this.notice('Give your stall a title.');
        this.motion.dir = 0;
        return go(() => {
          new Merchant(p, title);
        });
      }
      case 'list': {
        const item = held(p.c, op.uid),
          { price } = op;
        if (!mine || mine.opened || !item || !price) return;
        if (item.cash) return this.notice('Cash items cannot be sold in a stall.');
        const each = Math.min(op.each ?? 1, item.quantity);
        const bundles = Math.max(1, Math.min(op.bundles ?? 1, Math.floor(item.quantity / each)));
        return go(() => mine.list(p, item, bundles, each, price));
      }
      case 'unlist': {
        const { uid } = op;
        if (mine && !mine.opened && uid !== undefined) go(() => mine.unlist(p, uid));
        return;
      }
      case 'start':
        if (!mine || mine.opened) return;
        if (!mine.view(p).listings.length) return this.notice('Put something up for sale first.');
        go(() => mine.start(p));
        return this.notice('Your stall is open. Shoppers can click your sign to come in.');
      case 'close':
        if (merchant) go(() => merchant.leave(p));
        return;
      case 'visit': {
        const stall = op.id !== undefined ? p.field.stalls.get(op.id) : undefined;
        if (!stall) return this.notice('That stall has closed.');
        if (p.busy) return this.notice('Finish what you are doing first.');
        go(() => stall.visit(p));
        if (!p.merchant) this.notice('That stall is full. Try again shortly.');
        return;
      }
      case 'buy': {
        if (!merchant || mine) return;
        const listing = merchant.view(p).listings.find((l) => l.uid === op.uid);
        if (!listing) return;
        const n = Math.min(op.bundles ?? 1, listing.bundles);
        if (p.c.meso < n * listing.price) return this.notice("You don't have enough mesos.");
        return go(() => merchant.buy(p, listing.uid, n));
      }
      case 'chat': {
        const { text } = op;
        if (merchant && text) go(() => merchant.say(p, text));
        return;
      }
    }
  }
  private trade(op: Extract<Command, { type: 'trade' }>) {
    const { p } = this;
    if (op.op === 'invite') {
      const q = op.id !== undefined ? p.field.players.get(op.id) : undefined;
      if (!q || q === p) return this.notice('Stand on the same map to trade.');
      if (q.busy) return this.notice(q.c.name + ' is busy right now.');
      if (p.busy && !p.trade) return this.notice('Finish what you are doing first.');
      p.act(() => (p.trade ?? new Trade(p)).invite(p, q), 'life');
      return this.notice('Asked ' + q.c.name + ' to trade.');
    }
    const { trade } = p;
    if (!trade) {
      if (op.op === 'accept') this.notice('That trade is no longer open.');
      return;
    }
    const go = (work: () => void) => p.act(work, 'life');
    switch (op.op) {
      case 'accept':
        return go(() => trade.accept(p));
      case 'decline':
      case 'cancel':
        return go(() => trade.close());
      case 'confirm':
        return go(() => trade.confirm(p));
      case 'meso': {
        const { amount } = op;
        if (amount) go(() => trade.addMesos(p, amount));
        return;
      }
      case 'item': {
        const item = held(p.c, op.uid);
        if (!item) return;
        const n = Math.min(item.quantity, op.quantity ?? item.quantity);
        return go(() => {
          if (!trade.addItem(p, item, n)) this.notice('The trade window is full.');
        });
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
  private lastOwn?: {
    reached: number;
    dir: number;
    vdir: number;
    speed: number;
    jumpPower: number;
    holding: number;
    pushes: number;
  };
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
    // The common case sends nothing. Avoid copying Motion and building a
    // string signature for every connected player 30 times per second.
    const m = this.motion,
      holding = this.holding(),
      last = this.lastOwn;
    const { dir, vdir, speed, jumpPower } = m;
    const moving = m.vx || m.vy || (m.climb && vdir);
    if (
      last &&
      last.reached === this.reached &&
      last.dir === dir &&
      last.vdir === vdir &&
      last.speed === speed &&
      last.jumpPower === jumpPower &&
      last.holding === holding &&
      last.pushes === this.pushes &&
      !(moving && this.since - this.ownAt >= TICKS / 2)
    )
      return;
    this.lastOwn = { reached: this.reached, dir, vdir, speed, jumpPower, holding, pushes: this.pushes };
    this.ownAt = this.since;
    const { x, y, vx, vy, floor, climb, left } = m.save();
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
  /** Move the player and what is theirs by one tick. The map's monsters have moved already. */
  step(now: number) {
    this.autoLoot(now);
    if (now >= this.carnivalAt) {
      this.carnivalAt = now + 500;
      this.carnival();
      this.quiz();
      this.coconut();
      this.snowball();
      this.ship();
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
    // Any move, wanted or not, gets the player up.
    if (p.seat && (m.dir || m.vdir || m.climb || !m.floor || this.held || Math.round(m.x) !== p.seat.x))
      p.seat = undefined;
    this.rest(now);
    p.companions.follow(1 / TICKS, this.map.lines);
    const pos = { x: Math.round(m.x), y: Math.round(m.y) },
      stance = p.seat
        ? stances.sit + (m.left ? 1 : 0)
        : m.climb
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
      p.act(() => p.move(pos, stance, m.floor), 'life');
    if (now - this.lastHit > 1500 && !(p.admin && this.tools.flags.godMode)) {
      const mob = nearest(p.field.mobs.values(), pos, (t) => t.position, 50);
      // Monsters without a body attack, such as Zakum's arms, don't hurt by touch.
      if (mob && !mob.friendly && mob.info.IsBodyAttack) {
        this.lastHit = now;
        const amount = mobDamage(p, mob, mob.info.WeaponAttack ?? 8, false);
        p.act(() => touched(p, mob, amount), 'life');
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
    p.act(() => p.rest());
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
    const { oid } = best;
    p.act(() => economy.pickUp(p, oid));
    if (p.field.drops.has(oid)) this.unreachable.set(oid, now + 3000);
  }
  private strike(id = 0) {
    this.p.seat = undefined;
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
    const swing: Swing = {
      skill: id,
      style: magic ? 'magic' : ranged ? 'ranged' : 'melee',
      left: this.motion.left,
      ...(ammo && { ammo }),
      targets: [],
    };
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
      const rolls: Swing['targets'][number]['hits'] = [];
      swing.targets.push({ mob, hits: rolls });
      const [least, high] = hitRoll;
      const low = Math.min(high, least + beholderMastery(this.p));
      if (id === snipe) {
        rolls.push({
          damage: 195000 + Math.floor(this.p.channel.random() * 5000),
          critical: false,
        });
        continue;
      }
      // Sharp Eyes: some hits are critical, for its share more damage.
      const sharp = this.p.buffs.value(Effect.sharpEyes);
      for (let hit = 0; hit < hits; hit++) {
        const roll = Math.ceil(base * (low + this.p.channel.random() * (high - low)));
        const critical = !!sharp && this.p.channel.random() * 100 < sharp >> 8;
        rolls.push({ damage: critical ? Math.ceil((roll * (sharp & 255)) / 100) : roll, critical });
      }
    }
    this.p.act(() => attack(this.p, swing));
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
  /** Cash items that take a message, a destination or a choice. */
  private special(msg: Extract<Command, { type: 'special' }>) {
    const { p } = this,
      item = held(p.c, msg.uid);
    if (item?.id === nameTag) return p.act(() => renamePet(p, msg.name, item.uid));
    if (!item || !specials.has(item.id)) return;
    const kind = specialKind(item.id);
    if (kind === 'rock' && msg.map === undefined && !msg.name)
      return this.notice('Choose a saved map or a player.');
    if (kind === 'reset' && (!msg.add || !msg.subtract))
      return this.notice('Choose a stat to raise and one to lower.');
    if (kind === 'megaphone' || kind === 'channel' || kind === 'world' || kind === 'weather') {
      if (!msg.text) return this.notice('Write a message first.');
      const left = p.mutedUntil - Date.now();
      if (left > 0) return this.notice(`You are muted for ${Math.ceil(left / 60000)} more minutes.`);
    }
    p.act(() => special(p, item, msg));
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
  /** Sit down on a chair from the bag, or a seat of the map's within reach; or get up again. */
  private sit(chair?: Item) {
    const { p, motion: m } = this;
    if (!p.c.hp || m.climb || !m.floor || this.held || this.wanted) return;
    const old = p.seat;
    p.seat = undefined;
    if (old && old.chair === (chair?.id ?? old.chair)) return;
    if (p.merchant || p.game) return this.notice('Finish what you are doing first.');
    if (riding(p)) return this.notice('Get off your mount first.');
    m.vx = 0;
    if (chair) {
      const need = p.data.items.get(chair.id)?.RequiredLevel ?? 0;
      if (p.c.level < need) return this.notice(`You must be level ${need} to use this chair.`);
      m.x = Math.round(m.x);
      p.seat = { chair: chair.id, x: m.x, y: p.body.position.y };
      return;
    }
    const taken = [...p.field.players.values()].flatMap((q) =>
      q.seat && !q.seat.chair ? [q.seat] : [],
    );
    const spot = nearest(
      p.field.info.Seats.map((s) => point(s.Position)).filter(
        (s) => Math.abs(s.y - p.body.position.y) <= 40 && !taken.some((t) => t.x === s.x && t.y === s.y),
      ),
      p.body.position,
      (s) => s,
      80,
    );
    if (!spot) return this.notice('Stand by a seat, or use a chair from the Set-up tab of your bag.');
    m.x = spot.x;
    // Their browser cannot foresee being moved onto the seat.
    this.pushes++;
    p.seat = { chair: 0, ...spot };
  }
  /** Pull a face for everyone on the map to see; the cash ones need their item. */
  private express(face: number) {
    const { p } = this,
      item = faceItem(face);
    if (item && !p.c.items.some((i) => i.id === item && i.slot > 0))
      return this.notice(`You need the ${p.data.names.Items[item] ?? 'cash item'} for that.`);
    if (p.c.hp && p.ready('face', 500)) p.field.broadcast({ type: 'face', id: p.c.id, face });
  }
  /** Show another player's details. */
  private profile(id: number) {
    const q = this.someone(id);
    if (!q) return;
    const { c } = q,
      pets = q.companions.activePets(),
      mount = c.items.find((i) => i.slot === mountSlot);
    this.send({
      type: 'profile',
      id,
      name: c.name,
      level: c.level,
      job: c.job,
      fame: c.fame,
      style: appearance(c),
      look: lookKey(c),
      ...(q.social.guilds.of(q) && { guild: q.social.guilds.of(q)!.name }),
      ...(pets.length && { pet: pets[0], ...(pets.length > 1 && { pets }) }),
      ...(mount && { mount: { id: mount.id, level: mountState(q).level } }),
    });
  }
  private complain(msg: Extract<Command, { type: 'report' }>) {
    const { p } = this,
      q = this.someone(msg.id);
    if (!q) return;
    if (!p.ready('report', 60000)) return this.notice('You can send one report a minute.');
    p.store.addReport(p.c.id, q.c.id, msg.reason, msg.text.trim());
    this.notice(`Your report about ${q.c.name} was sent to the administrators.`);
  }
  private use(item: Item | undefined) {
    const { p } = this,
      { c, data } = p;
    if (!item) return;
    const ref = data.items.get(item.id);
    if (!ref) return;
    const face = faceOf(item.id);
    if (face) this.express(face);
    else if (ref.Chair) this.sit(item);
    else if (tab(item.id) === 2) p.act(() => economy.useItem(p, item));
    else if (isBenefit(item.id)) p.act(() => useBenefit(p, item));
    else if (tab(item.id) === 5 && item.pet) p.act(() => p.companions.toggle(item));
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
      if (to) p.act(() => economy.moveItem(p, item, to));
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
        if (p.buffs.active(msg.id)) p.act(() => p.stopSkill(msg.id));
        return;
      case 'npc':
        if (
          this.map.npcs.some(
            (n) => n.id === msg.id && Math.hypot(n.x - body.position.x, n.y - body.position.y) <= reach,
          )
        )
          p.act(() => p.selectNpc(msg.id));
        else this.notice('Move closer to that villager.');
        return;
      case 'learn': {
        const before = c.sp;
        p.act(() => p.learn(msg.id));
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
        p.seat = undefined;
        const mp = c.mp;
        p.act(() => cast(p, msg.id, level));
        if (c.mp !== mp) this.send({ type: 'sound', name: `Skill/${msg.id}/Use` });
        return;
      }
      case 'stat':
        return p.act(() => p.ability(msg.key));
      case 'chat':
        return this.talk(msg);
      case 'guild':
        this.communityDirty = true;
        return this.guild(msg);
      case 'petLead':
        return p.act(() => p.companions.lead(msg.uid));
      case 'item':
        return this.use(c.items.find((i) => i.uid === msg.uid));
      case 'scroll': {
        const paper = held(c, msg.uid),
          gear = c.items.find((i) => i.uid === msg.gear && tab(i.id) === 1);
        if (!paper || !gear) return;
        const white = msg.white ? c.items.find((i) => i.id === whiteScroll && i.slot > 0) : undefined;
        if (msg.white && !white) return this.notice('You have no White Scroll left.');
        return p.act(() => scroll(p, paper, gear, white));
      }
      case 'moveItem': {
        const item = held(c, msg.uid);
        if (item) p.act(() => economy.moveItem(p, item, msg.to));
        return;
      }
      case 'recharge': {
        const item = held(c, msg.uid);
        if (p.shop && item) p.act(() => economy.recharge(p, item));
        return;
      }
      case 'express':
        return this.express(msg.face);
      case 'fame': {
        const q = this.someone(msg.id);
        if (!q) return;
        return p.act(() => {
          const refusal = p.social.fame(p, q, msg.up);
          this.notice(refusal ?? `You ${msg.up ? 'raised' : 'lowered'} ${q.c.name}'s fame.`);
        }, 'life');
      }
      case 'profile':
        return this.profile(msg.id);
      case 'report':
        return this.complain(msg);
      case 'dropItem': {
        const item = held(c, msg.uid);
        if (!item || !c.hp) return;
        if (item.cash) return this.notice('Cash items cannot be dropped.');
        const n = Math.min(msg.quantity, item.quantity);
        return p.act(() => economy.dropItem(p, item, n));
      }
      case 'dropMeso':
        if (!c.hp) return;
        if (c.meso < msg.amount) return this.notice('You do not have that many mesos.');
        return p.act(() => economy.dropMeso(p, msg.amount));
      case 'use': {
        const item = c.items.find((i) => i.id === msg.id && i.slot > 0);
        if (!item) return this.notice(`No ${p.data.names.Items[msg.id] ?? 'items'} left.`);
        return this.use(item);
      }
      case 'special':
        return this.special(msg);
      case 'rock':
        if (msg.op === 'list') return this.rocks();
        if (msg.op === 'save') return p.act(() => saveMap(p));
        {
          const { map } = msg;
          if (map !== undefined) p.act(() => forgetMap(p, map));
        }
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
        p.act(() => economy.buy(p, msg.index, n));
        return;
      }
      case 'sell': {
        const item = held(c, msg.uid);
        if (!p.shop || !item) return;
        const n = Math.min(msg.quantity ?? item.quantity, item.quantity);
        p.act(() => economy.sell(p, item, n));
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
      case 'mail': {
        const request = msg.request;
        const error = request.op === 'open' ? undefined : deliver(p, request);
        if (request.op !== 'open' && !error) this.statsDirty = true;
        return this.send({ type: 'mail', ...inbox(p), error, sent: request.op === 'send' && !error });
      }
      case 'achievements':
        return this.send({ type: 'achievements', view: achievements(c) });
      case 'marketRecords': {
        const { type, mode, item, family } = msg;
        if (mode === 'sales')
          return this.send({ type, mode, item, rows: p.store.prices(c.world, item) });
        if (mode === 'receipts') return this.send({ type, mode, rows: p.store.receipts(c) });
        return this.send({ type, mode, family, rows: p.store.playerRanks(c.world, family) });
      }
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
        if (msg.op === 'put') {
          const item = held(c, msg.uid);
          if (!item) return;
          const n = Math.min(msg.quantity ?? item.quantity, item.quantity);
          p.act(() => economy.deposit(p, item, n));
        } else if (msg.op === 'take') {
          const item = p.vault.items.find((i) => i.uid === msg.uid);
          if (!item) return;
          p.act(() => economy.withdraw(p, item));
        } else p.act(() => economy.moveMesos(p, msg.amount ?? 0));
        this.statsDirty = true;
        return;
      }
      case 'reply':
        if (!this.asked) return;
        this.asked = false;
        return p.act(() => p.advanceDialogue(msg.answer));
      case 'action':
        break;
      default:
        return;
    }
    switch (msg.key) {
      case 'cancel':
        p.closeInteraction();
        this.asked = false;
        break;
      case 'talk': {
        const nearby = this.map.npcs.filter((n) => Math.abs(n.y - body.position.y) < 80);
        const npc =
          nearest(nearby, body.position, (n) => n, 480) ??
          nearest(this.map.npcs, body.position, (n) => n, 480);
        if (npc) p.act(() => p.selectNpc(npc.id));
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
          p.act(() => p.enterPortal(t.name), 'nothing');
          if (c.map !== map) this.send({ type: 'sound', name: 'Game/Portal' });
        } else if (!this.motion.climb) this.notice('Stand beside a glowing portal.');
        break;
      }
      case 'town':
        p.act(() => p.chat(p.config.CommandIndicator + 'town'), 'nothing');
        break;
      case 'revive':
        if (!c.hp) p.act(() => p.revive(), 'nothing');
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
      case 'sit':
        this.sit();
        break;
    }
  }
}
