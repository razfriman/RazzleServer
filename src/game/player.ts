import { excursion } from '../scripts/excursions.ts';
import { specialRooms } from '../scripts/specialrooms.ts';
import { petPark } from '../scripts/petpark.ts';
import { consignment } from '../scripts/consignment.ts';
import { townNpc } from '../scripts/towns.ts';
import type { MobShow } from './mobai.ts';
import { partyBoard } from './partyboard.ts';
import { wedding, weddingHost, weddingVenue } from './wedding.ts';
import { partyNpc } from '../scripts/partyquests.ts';
import { zakum } from '../scripts/zakum.ts';
import { crafting } from '../scripts/crafting.ts';
import { island } from '../scripts/island.ts';
import '../scripts/questscripts.ts';
import { gatherings } from '../scripts/gatherings.ts';
import { aliases, labels, LiveSettings } from '../server/settings.ts';
import { onDeath, renamePet } from './benefits.ts';
import { shopCommand, expireItems } from './shop.ts';
import { apGrowth, healthCap, recovery, skillRefusal, statCap } from './ability.ts';
import { Companions } from './companions.ts';
import { tire } from './mounts.ts';
import { portalScripts } from './portals.ts';
import { type Instance, privateMap } from './instance.ts';
import { specialNpc, recoverTrip, tickTravel } from './travel.ts';
import { manageQuest, questScript, showQuests } from './quests.ts';
import { autoStart, enteredMap } from './questbook.ts';
import type { Config } from '../config.ts';
import type { Store } from '../server/store.ts';
import type { Signal } from './signals.ts';
import { Dialogue, choose, type Script, type Context } from '../scripts/dialogue.ts';
import { service } from '../scripts/services.ts';
import { ownScript, resolveScript, scripts } from '../scripts/npcs.ts';
import { maxMeso, type Character, type Item, type Stat, type Storage } from './character.ts';
import { point, type Offer, type Point } from './data.ts';
import { near, type Body, type Channel, type Field } from './field.ts';
import { grant } from './inventory.ts';
import { openShop, openVault } from './economy.ts';
import type { Merchant } from './merchant.ts';
import type { MiniGame } from './minigame.ts';
import type { Trade } from './trade.ts';

import { canLearn, advance } from './jobs.ts';
import { moderationCommand, moderationCommands } from './moderation.ts';
import { Buffs } from './buffs.ts';
import { eventCommand } from './gmevents.ts';

interface Dependencies {
  config: Config;
  channel: Channel;
  store: Store;
  character: Character;
  admin: boolean;
  /** Tell this player's session something. */
  send: (signal: Signal) => void;
  /** Tell everyone in the world. */
  announce?: (signal: Signal) => void;
  lookup: (name: string) => Player | undefined;
  /** End this player's session with a message, for administrators' kicks and bans. */
  kick?: (text: string) => void;
  /** Until when the account may not chat (epoch ms). */
  muted?: number;
}
export interface Ailment {
  until: number;
  level: number;
  x: number;
  /** Where the monster that seduced the player stands. */
  from?: number;
}
/** How much more a seat of the map's gives back. The client's data has no figure; players measured this one. */
const mapSeatRest = 1.5;
export class Player {
  readonly companions = new Companions(this);
  /** Show the player their summon's hit; set by the browser session. */
  summonHit?: (at: { x: number; y: number }, damage: number, skill: number) => void;
  /** Show the player a word over their head, such as a blocked hit; set by the browser session. */
  pop?: (text: string) => void;
  /** Show the player a monster's attack or skill; set by the browser session. */
  show?: (event: MobShow) => void;
  /** Knock the player back from a blow at this point; set by the browser session. */
  knock?: (from: { x: number; y: number }) => void;
  /** When each skill with a cooldown may be used again (channel ms). */
  readonly cooldowns = new Map<number, number>();
  /**
   * Monster skills holding the player, by mob skill id (120 seal, 121 darkness,
   * 122 weakness, 123 stun, 124 curse, 125 poison, 126 slow, 128 seduce): until
   * when, at which level, its x value, and for a seduction where the monster stands.
   */
  readonly ailments = new Map<number, Ailment>();
  /** The ailment, while it lasts. */
  ailing(id: number) {
    const a = this.ailments.get(id);
    if (a && a.until > this.channel.now()) return a;
    if (a) this.ailments.delete(id);
  }
  /** Lift every ailment, or those given. */
  cure(ids?: number[]) {
    for (const id of ids ?? [...this.ailments.keys()]) this.ailments.delete(id);
  }
  get silencedUntil() {
    return this.ailing(120)?.until ?? 0;
  }
  get blindUntil() {
    return this.ailing(121)?.until ?? 0;
  }
  /** Chat is blocked until this time (epoch ms) when an administrator mutes the account. */
  mutedUntil = 0;
  readonly kick: (text: string) => void;
  private nextPoison = 0;
  /** When a ridden mount next tires a point. */
  nextTire = 0;
  readonly buffs = new Buffs(this);
  readonly c: Character;
  readonly config: Config;
  readonly channel: Channel;
  readonly vault: Storage;
  readonly send: Dependencies['send'];
  readonly announce: (signal: Signal) => void;
  /** Whether this account is an administrator; the admin portal can change it while they play. */
  admin: boolean;
  readonly store: Store;
  readonly lookup: Dependencies['lookup'];
  private readonly cooldown = new Map<string, number>();
  instance?: Instance;
  inTransit?: { departure: number; arrival: number; destination: number; ship: number };
  private deadline = 0;
  private nextDamage = 0;
  /** An administrator's god mode: nothing in the world hurts them, the air of a map included. */
  invulnerable = false;
  get social() {
    return this.channel.social;
  }
  private dialogue?: Dialogue;
  field: Field;
  body: Body = { position: { x: 0, y: 0 }, stance: 2, foothold: 0 };
  dirty = false;
  vaultDirty = false;
  /** Where the player sits: a chair of their own by item id, or one of the map's (0). */
  seat?: { chair: number; x: number; y: number };
  merchant?: Merchant;
  /** The Omok or Match Cards room you sit in. */
  game?: MiniGame;
  trade?: Trade;
  get busy() {
    return !!(this.merchant || this.game || this.trade || this.dialogue || this.shop || this.storageFee);
  }
  /** Trading, shopping or in a game: busy for anything but reading an NPC's words. */
  get occupied() {
    return !!(this.merchant || this.game || this.trade || this.shop || this.storageFee);
  }
  commitTrade(a: Character, b: Character) {
    this.store.saveTrade(a, b);
  }
  shop?: Offer[];
  storageFee?: number;

  constructor(d: Dependencies) {
    this.c = d.character;
    this.channel = d.channel;
    this.config = d.config;
    this.store = d.store;
    this.announce = d.announce ?? ((signal) => this.field.broadcast(signal));
    this.lookup = d.lookup;
    this.send = d.send;
    this.admin = d.admin;
    this.kick = d.kick ?? (() => undefined);
    this.mutedUntil = d.muted ?? 0;
    this.vault = d.store.vault(this.c);
    // A map the game data no longer has (v40's Henesys Free Market, say) sends
    // the player to the nearest town the data does have.
    if (!d.channel.data.maps.has(this.c.map)) {
      const town = Math.floor(this.c.map / 1000000) * 1000000;
      this.c.map = d.channel.data.maps.has(town) ? town : d.config.DefaultMapId;
      this.c.portal = 0;
      this.dirty = true;
    }
    const f = d.channel.field(this.c.map);
    if (!f) throw Error('Missing saved map');
    this.field = f;
  }
  get data() {
    return this.channel.data;
  }
  /** What a player takes along to another channel, beyond their character. */
  baggage() {
    return {
      cooldown: new Map(this.cooldown),
      cooldowns: new Map(this.cooldowns),
      ailments: new Map(this.ailments),
      buffs: this.buffs.running(),
    };
  }
  /** Come into the world, or with baggage from another channel. */
  join(baggage?: ReturnType<Player['baggage']>) {
    if (baggage) {
      for (const key of ['cooldown', 'cooldowns', 'ailments'] as const)
        for (const [k, v] of baggage[key]) (this[key] as Map<unknown, unknown>).set(k, v);
      this.buffs.carry(baggage.buffs);
    }
    if (recoverTrip(this.c.map) !== this.c.map) {
      this.c.map = recoverTrip(this.c.map);
      this.c.portal = 0;
      this.dirty = true;
    }
    if (this.c.map >= 108000100 && this.c.map <= 108010401) {
      this.c.map = 100000000;
      this.c.portal = 0;
      this.dirty = true;
    }
    // Wedding invitations are session-bound. Re-enter through the desk.
    if (weddingVenue(this.c.map)) {
      this.c.map = 680000000;
      this.c.portal = 0;
      this.dirty = true;
    }
    if (privateMap(this.c.map)) {
      this.c.map = 103000890;
      this.c.portal = 0;
      this.dirty = true;
    }
    this.channel.online.set(this.c.name.toLowerCase(), this);
    this.warp(this.c.map, this.c.portal, true);
    this.social.join(this, !!baggage);
    const ticker = this.channel.world.TickerMessage;
    if (ticker) this.send({ type: 'ticker', text: ticker });
    if (baggage) return this.notice(`You are now on channel ${this.channel.index + 1}.`);
    this.notice(
      'Welcome to ' +
        this.channel.world.Name +
        '. Type ' +
        this.config.CommandIndicator +
        'help for commands.',
    );
  }
  /** Step out of a party quest or other instance: alone where it allows, else the whole run ends. */
  leaveInstance() {
    const run = this.instance;
    if (run?.leave) run.leave(this);
    else run?.cancel();
  }
  leave(transfer = false) {
    this.leaveInstance();
    this.buffs.clear();
    this.companions.close();
    this.social.leave(this, transfer);
    this.closeInteraction();
    this.channel.online.delete(this.c.name.toLowerCase());
    this.field.leave(this);
    this.flush();
  }
  /** Keep the character as they are now; the answer puts them back if an action fails half way. */
  checkpoint() {
    const kept = structuredClone([this.c, this.vault]);
    return () => {
      // Where they stand is the world's to say.
      const { map, portal } = this.c;
      for (const [i, live] of [this.c, this.vault].entries()) {
        for (const key of Object.keys(live)) delete (live as unknown as Record<string, unknown>)[key];
        Object.assign(live, kept[i]);
      }
      Object.assign(this.c, { map, portal });
      // Something may have been saved along the way.
      this.dirty = this.vaultDirty = true;
    };
  }
  /** Have what changed saved with everyone else's, within a second. */
  flush() {
    if (this.dirty) this.store.later(this.c, this.vaultDirty ? this.vault : undefined);
    this.dirty = this.vaultDirty = false;
  }
  ready(key: string, ms: number) {
    const now = this.channel.now();
    if (now < (this.cooldown.get(key) ?? 0)) return false;
    this.cooldown.set(key, now + ms);
    return true;
  }
  /** Show the player their character again; naming what changed also saves it. */
  stats(...fields: Stat[]) {
    if (fields.length) this.dirty = true;
    this.send({ type: 'stats' });
  }
  notice(text: string) {
    this.send({ type: 'notice', text });
  }
  money(n: number) {
    if (!Number.isSafeInteger(n) || this.c.meso + n < 0 || this.c.meso + n > maxMeso) return false;
    this.c.meso += n;
    this.stats('meso');
    return true;
  }
  give(id: number, n: number, source?: Item) {
    if (!grant(this.c, this.data, id, n, source)) return false;
    this.dirty = true;
    this.stats();
    return true;
  }
  tick(now: number) {
    expireItems(this, now);
    this.companions.tick(now);
    this.buffs.tick(now);
    tickTravel(this, now);
    const info = this.field.info;
    if (this.deadline && now >= this.deadline) {
      this.deadline = 0;
      // Some event maps name themselves as their return map; their scripts move players on.
      const back = info.ForcedReturnMapId ?? info.ReturnMapId ?? 0;
      if (back !== this.field.id) this.warp(back);
    } else if (info.DecreaseHp && now >= this.nextDamage && this.c.hp > 0 && !this.invulnerable) {
      this.nextDamage = now + 10000;
      // The map's protective item, worn, keeps its air from hurting.
      const shielded =
        !!info.ProtectItem && this.c.items.some((i) => i.slot < 0 && i.id === info.ProtectItem);
      const drain = shielded ? 0 : (info.DecreaseHp ?? 0);
      this.c.hp = Math.max(0, this.c.hp - drain);
      if (!this.c.hp) onDeath(this);
      this.stats('hp');
    }
    tire(this, now);
    // Poison takes its x in HP each second, but never the last one.
    const poison = this.ailing(125);
    if (poison && this.c.hp > 1 && now >= this.nextPoison && !this.invulnerable) {
      this.nextPoison = now + 1000;
      this.c.hp = Math.max(1, this.c.hp - poison.x);
      this.stats('hp');
    }
    this.flush();
  }
  /** Move to a map, at a named or numbered portal, or at a point such as a Mystic Door. */
  warp(
    map: number,
    destination?: number | string | { x: number; y: number },
    initial = false,
    privateField?: Field,
  ) {
    if (this.instance && !privateField) return false;
    const field = privateField ?? this.channel.field(map);
    if (!field) return false;
    const spot = typeof destination === 'object' ? destination : undefined;
    const portal =
      field.info.Portals.find((x) =>
        typeof destination === 'string' ? x.Label === destination : (x.Id ?? 0) === destination,
      ) ??
      field.info.Portals.find((x) => x.Label === 'sp') ??
      field.info.Portals[0];
    if (!portal) return false;
    this.closeInteraction();
    this.seat = undefined;
    if (!initial) this.field.leave(this);
    this.field = field;
    this.c.map = map;
    this.c.portal = portal.Id ?? 0;
    this.body = { position: spot ? { ...spot } : point(portal.Position), stance: 2, foothold: 0 };
    this.send({ type: 'entered' });
    this.field.join(this);
    this.nextDamage = this.channel.now() + 10000;
    this.deadline = field.info.TimeLimit ? this.channel.now() + field.info.TimeLimit * 1000 : 0;
    if (this.deadline) this.send({ type: 'clock', seconds: field.info.TimeLimit! });
    enteredMap(this, map);
    if (initial) autoStart(this);
    this.dirty = !initial || this.dirty;
    return true;
  }
  /** Wake up after falling: at the last town, or wherever a party quest says. */
  revive() {
    if (this.c.hp) return;
    this.c.hp = Math.min(this.c.maxHp, 50);
    this.stats('hp');
    if (this.instance?.revive?.(this)) return;
    if (this.instance) return this.leaveInstance();
    if (!this.warp(this.field.info.ReturnMapId ?? 0)) this.send({ type: 'closed' });
  }
  /** Go through a portal the player stands beside. */
  enterPortal(label: string) {
    if (!this.c.hp || !this.through(label)) this.send({ type: 'closed' });
  }
  private through(label: string) {
    const portal = this.field.info.Portals.find(
      (x) => x.Label === label && near(point(x.Position), this.body.position, 300),
    );
    if (!portal) return false;
    const destination = portal.DestinationMapId ?? 0,
      nowhere = destination === 999999999;
    if (!nowhere && !this.data.maps.has(destination))
      this.notice('That destination is unavailable in this map set.');
    // A game master event's gates and towers decide first.
    const evented =
      this.instance || this.inTransit ? undefined : this.channel.events.portal(this, portal);
    if (evented !== undefined) return evented;
    if (this.instance?.portal) return !this.inTransit && this.instance.portal(this, portal);
    const script = nowhere && portalScripts[portal.Script ?? ''];
    if (this.inTransit) return false;
    if (script) return script(this);
    return !privateMap(destination) && this.warp(destination, portal.DestinationLabel);
  }
  /** End what the player is in the middle of; a stall or game room can be kept. */
  closeInteraction(keepRoom = false) {
    if (!keepRoom) {
      this.merchant?.leave(this);
      this.game?.leave(this);
    }
    this.trade?.close();
    this.shop = undefined;
    this.dialogue = undefined;
    this.storageFee = undefined;
  }
  selectNpc(oid: number) {
    const npc = this.field.npcs.get(oid);
    if (!npc || !near(this.body.position, point(npc.Position), 1000)) return this.stats();
    this.closeInteraction();
    const ref = this.data.npcs.get(npc.MapleId);
    if (ref?.ShopItems.length) return openShop(this, ref);
    if (ref?.StorageCost) return openVault(this, ref);
    const { c } = this;
    const ctx: Context = {
      prefix: this.config.CommandIndicator,
      name: c.name,
      level: c.level,
      job: c.job,
      kills: c.kills,
      npc: npc.MapleId,
      script: ref?.Script ?? '',
      map: c.map,
      flag: (key) => c.flags[key] ?? 0,
      setFlag: (key, value) => {
        c.flags[key] = value;
        this.dirty = true;
      },
      gainMeso: (n) => this.money(n),
      give: (id, n) => this.give(id, n),
      warp: (map) => this.warp(map),
      advance: (job) => advance(this, job),
      done: (quest) => c.completed[quest] !== undefined,
    };
    const own =
      scripts.get(ctx.npc) ??
      consignment(this, ctx.npc) ??
      petPark(this, ctx.npc) ??
      specialRooms(this, ctx.npc) ??
      weddingHost(this, ctx.npc) ??
      partyNpc(this, ctx.npc) ??
      townNpc(this, ctx.npc) ??
      zakum(this, ctx.script) ??
      crafting(this, ctx.npc) ??
      island(this, ctx.npc) ??
      gatherings(this, ctx.script) ??
      specialNpc(this, ctx.script) ??
      service(this, ctx.script) ??
      excursion(this, ctx.npc) ??
      ownScript(ctx.npc, ctx.script);
    const extra = this.channel.conversations.get(ctx.npc);
    const talk: Script | undefined =
      extra && own
        ? function* (ctx) {
            if (yield choose('How can I help?', ['Talk', 'Ask a question'])) yield* extra(ctx);
            else yield* own(ctx);
          }
        : (extra ?? own);
    // The NPC's quests come first, with its own talk as a choice beside them.
    const script = questScript(this, ctx.npc, talk) ?? resolveScript(ctx.npc, ctx.script);
    this.dialogue = new Dialogue(ctx, script);
    this.advanceDialogue();
  }
  /** Show the conversation's next page, after the player's answer to the last. */
  advanceDialogue(answer?: number) {
    const { dialogue } = this;
    if (!dialogue) return;
    const prompt = answer === undefined ? dialogue.step() : dialogue.reply(answer);
    if (prompt) this.send({ type: 'dialogue', npc: dialogue.npc, prompt });
    else this.dialogue = undefined;
  }
  private settingsCommand(cmd: string, args: string[]) {
    const world = this.channel.world,
      live = this.channel.settings;
    if (cmd === 'rates' || !live)
      return this.notice(
        `${world.Name}: EXP ${world.ExperienceRate}×, mesos ${world.MesoRate}×, drops ${world.DropRate}×, spawns ${world.SpawnRate}×.`,
      );
    const view = live.view(world);
    if (cmd === 'settings') {
      for (const [alias, key] of Object.entries(aliases)) {
        const v = view.values[key];
        this.notice(
          `${alias} · ${labels[key]}: ${typeof v === 'boolean' ? (v ? 'on' : 'off') : v === '' ? '(none)' : v}`,
        );
      }
      return this.notice(this.config.CommandIndicator + 'set <name> <value> changes one.');
    }
    const key = aliases[args[0]?.toLowerCase() ?? ''];
    if (!key)
      return this.notice(
        'Usage: ' + this.config.CommandIndicator + 'set ' + Object.keys(aliases).join('|') + ' <value>',
      );
    const result = live.set(world, key, LiveSettings.parse(key, args.slice(1).join(' ')));
    if (result.ok) this.store.audit(this.c.name, 'setting', `${key} = ${args.slice(1).join(' ')}`);
    if (!result.told) this.notice(result.text);
    if (result.warning) this.notice(result.warning);
  }
  chat(text: string) {
    if (!text.trim() || !this.ready('chat', 250)) return;
    const prefix = this.config.CommandIndicator;
    if (!text.startsWith(prefix)) {
      const left = this.mutedUntil - this.channel.now();
      if (left > 0) return this.notice(`You are muted for ${Math.ceil(left / 60000)} more minutes.`);
      this.field.broadcast({ type: 'say', id: this.c.id, text });
      return this.companions.hear(text);
    }
    const [cmd, arg, count] = text.slice(1).split(/\s+/);
    if (
      cmd &&
      ['points', 'exchange', 'catalog', 'buy', 'gift', 'claim'].includes(cmd) &&
      !this.busy &&
      this.c.hp
    )
      return shopCommand(this, cmd, arg, count);
    if (cmd === 'petname' && !this.busy && this.c.hp) return renamePet(this, arg);
    if (cmd === 'abandon' || cmd === 'recover') return manageQuest(this, cmd, arg);
    if (cmd === 'wedding') return wedding(this, arg, count);
    if (cmd === 'quests') return showQuests(this);
    if (cmd === 'rates' || ((cmd === 'settings' || cmd === 'set') && this.admin))
      return this.settingsCommand(cmd, text.slice(1).split(/\s+/).slice(1));
    if (this.admin && moderationCommands.includes(cmd ?? ''))
      return moderationCommand(this, cmd!, text.slice(1).split(/\s+/).slice(1));
    if (cmd === 'event' && this.admin) return this.notice(eventCommand(this.channel.events, arg));
    if (cmd === 'coconut' && this.admin)
      return this.notice(eventCommand(this.channel.events, 'coconut'));
    if (cmd === 'reset' && this.admin) return this.notice(eventCommand(this.channel.events, 'stop'));
    if (cmd === 'leave' && this.instance) return this.leaveInstance();
    if (cmd === 'party' && arg === 'leave') return this.social.leaveParty(this);
    if (cmd === 'party') return partyBoard(this, arg, count);
    if (cmd === 'town' && this.c.hp && !this.instance && !this.inTransit)
      this.warp(this.field.info.ReturnMapId ?? 0);
    else if (cmd === 'where')
      this.notice(
        'Map ' + this.c.map + ', channel ' + (this.channel.index + 1) + ', ' + this.c.kills + ' kills.',
      );
    else if (cmd === 'item' && this.admin && !this.busy) {
      const quantity = Number(count ?? 1);
      if (quantity > 1000 || !this.give(Number(arg), quantity))
        this.notice('Invalid item, quantity, or inventory space.');
      else
        this.store.audit(
          this.c.name,
          'item',
          `${quantity} × ${this.data.names.Items[Number(arg)] ?? arg}`,
        );
    } else if (cmd === 'map' && this.admin && this.data.maps.has(Number(arg))) {
      // An optional portal name picks where to arrive: !map 101030104 pt00.
      // Inside a party quest, a map of the quest is its private copy.
      const portal = count || undefined;
      if (this.instance?.enter?.(this, Number(arg), portal)) return;
      if (!this.warp(Number(arg), portal))
        this.notice(this.instance ? 'Leave the party quest first: !leave.' : 'Cannot warp there.');
    } else {
      this.notice(
        [
          'town',
          'where',
          'quests',
          'rates',
          'wedding',
          'abandon <id>',
          'recover <id>',
          'party list',
          'party leave',
          'leave',
          'help',
        ]
          .map((cmd) => prefix + cmd)
          .join('  '),
      );
      this.notice(
        ['points', 'catalog', 'exchange <points>', 'buy <id>', 'gift <id> <name>', 'claim <slot>']
          .map((cmd) => prefix + cmd)
          .join('  '),
      );
    }
  }
  whisper(name: string, text: string) {
    const other = this.lookup(name);
    other?.send({ type: 'whisper', from: this.c.name, text });
    this.send({ type: 'whispered', name, text, found: !!other });
  }
  /** Where the player's session has moved them. */
  move(position: Point, stance: number, foothold: number) {
    Object.assign(this.body, { position, stance, foothold });
  }
  /** Why the player can't move to another channel now, if they can't. */
  stuckHere() {
    if (!this.c.hp) return 'You cannot change channels while you are down.';
    if (this.busy) return 'Finish what you are doing first.';
    if (this.instance || this.inTransit || this.field.info.IsUnableToChangeChannel)
      return 'You cannot change channels here.';
  }
  /**
   * Get back some HP and MP from ten seconds' rest. A chair adds its own, a
   * seat of the map's makes it half as much again, and a sauna multiplies the HP.
   */
  rest() {
    const { c, buffs } = this;
    const { seat } = this,
      chair = seat && this.data.items.get(seat.chair)?.Chair,
      ease = seat && !seat.chair ? mapSeatRest : 1;
    const rest = recovery(c, this.data);
    const hp = Math.floor(rest.hp * ease * (this.field.info.RecoveryHp ?? 1)) + (chair?.Hp ?? 0),
      mp = Math.floor(rest.mp * ease) + (chair?.Mp ?? 0);
    const before = [c.hp, c.mp];
    if (hp > 0 && this.ready('hp', 2000)) c.hp = Math.min(buffs.maxHp, c.hp + hp);
    if (mp > 0 && this.ready('mp', 2000)) c.mp = Math.min(buffs.maxMp, c.mp + mp);
    if (before[0] !== c.hp || before[1] !== c.mp) this.stats('hp', 'mp');
  }
  /** Call off a buff or summon. */
  stopSkill(id: number) {
    this.companions.cancel(id);
    this.buffs.cancel(id);
  }
  /** Spend an ability point. */
  ability(key: 'str' | 'dex' | 'int' | 'luk' | 'maxHp' | 'maxMp') {
    const { c } = this;
    if (c.ap < 1) return this.stats();
    if (key === 'maxHp' || key === 'maxMp') {
      if (c[key] >= healthCap) return this.stats();
      c[key] = Math.min(healthCap, c[key] + apGrowth(c, this.data, key, this.channel.random));
    } else {
      if (c[key] >= statCap) return this.stats();
      c[key]++;
    }
    c.ap--;
    this.stats(key, 'ap');
  }
  /** Spend a skill point. */
  learn(id: number) {
    const next = (this.c.skills[id] ?? 0) + 1;
    const refusal = skillRefusal(this.c, this.data, id, (x) => canLearn(this.c, x));
    if (refusal || !this.data.skills.has(id)) {
      if (refusal) this.notice(refusal);
      return this.stats();
    }
    this.c.skills[id] = next;
    this.c.sp--;
    this.stats('sp');
  }
  /**
   * Carry out one thing the player asked for, if they can now. The dead can
   * only talk and leave ('nothing' needed); someone trading or minding a stall
   * can also move and chat ('life'), but their bag stays shut, so the goods on
   * the table stay theirs to give ('hands', which is most things).
   */
  act(work: () => void, needs: 'nothing' | 'life' | 'hands' = 'hands') {
    const able =
      needs === 'nothing' || (this.c.hp > 0 && (needs === 'life' || !(this.trade || this.merchant)));
    if (able) work();
    else this.stats();
    this.flush();
  }
}
