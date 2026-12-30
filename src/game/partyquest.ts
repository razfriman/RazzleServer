import { questObjects } from './questobjects.ts';
// Party quests: a party enters private copies of a set of maps for a limited
// time, clears stages together and shares the rewards. One engine runs them
// all; each quest adds its own rules for reactors, kills, portals and time.
// Rules follow the game of the v55 client's day; the code is our own.
import { Field, near, type Mob } from './field.ts';
import { recordClear } from './achievements.ts';
import { award } from './combat.ts';
import { discard, held } from '../scripts/exchange.ts';
import { guildRules, Rank } from './guilds.ts';
import type { Instance } from './instance.ts';
import type { Player } from './player.ts';
import type { Portal } from './data.ts';
import type { Point } from './data.ts';
import type { Reactor } from './reactors.ts';

export interface QuestSpec {
  key: string;
  title: string;
  /**
   * A guild quest: a guild master or junior master registers, and members of
   * the guild join during a strategy time before the way opens.
   */
  team?:
    | { kind: 'guild'; /** Seconds members have to join. */ strategy: number }
    /** One player alone, party or not, each in a room of their own. */
    | { kind: 'solo' }
    /** A party, or a player with none, as boss fights take them: one team at a time. */
    | { kind: 'open' };
  /** Where the party gathers to start. */
  recruit: number;
  levels: [number, number];
  size: [number, number];
  /** Every map the party gets a private copy of. */
  maps: number[];
  /** The first map, chosen when the run starts. */
  entry: (pq: PartyQuest) => number;
  /** Where players go when they leave, fail or run out of time. */
  exit: number;
  minutes: number;
  /** Items that only exist inside the quest and are taken away on leaving. */
  exclusive: number[];
  /** One of these is the prize at the end: [item, quantity]. */
  prizes: [number, number][];
  /** EXP each member earns as each stage clears, by stage number from 1. */
  stageExp?: number[];
  setup?(pq: PartyQuest): void;
  reactor?(pq: PartyQuest, p: Player, field: Field, r: Reactor): void;
  kill?(pq: PartyQuest, p: Player, mob: number): void;
  tick?(pq: PartyQuest, now: number): void;
  /** A portal that runs a script rather than naming its destination; true when it moved the player. */
  scripted?(pq: PartyQuest, p: Player, portal: Portal): boolean;
  /** An item dropped in a quest map; true when the quest took it. */
  dropped?(pq: PartyQuest, p: Player, field: Field, item: number, at: Point): boolean;
  /** Whether a portal between two quest maps is still closed. */
  closed?(pq: PartyQuest, from: number, to: number): boolean;
  /** What happens when time runs out; ending the run by default. */
  timeout?(pq: PartyQuest): void;
  /** Why a team that meets the size and levels still cannot start, such as needing both genders. */
  rule?(group: Player[]): string | undefined;
  /**
   * Any portal in a quest map, before the usual rules: true when it moved the
   * player, false to keep them where they are, undefined to carry on as usual.
   */
  route?(pq: PartyQuest, p: Player, portal: Portal): boolean | undefined;
  /** A member arrived in a quest map. */
  entered?(pq: PartyQuest, p: Player, map: number): void;
  /** Whether players may strike a reactor that has no hit of its own. */
  hittable?(pq: PartyQuest, field: Field, r: Reactor): boolean;
  /** A player struck a reactor in a quest map. */
  hit?(pq: PartyQuest, p: Player, field: Field, r: Reactor): void;
}

export class PartyQuest implements Instance {
  readonly spec: QuestSpec;
  readonly players: Player[];
  leader: Player;
  readonly cleared = new Set<number>();
  /** The quest's own counters. */
  readonly state: Record<string, number> = {};
  /** Set once the last stage is beaten. */
  finished = false;
  deadline: number;
  /** How many started, so an administrator's solo run is not ended for being small. */
  private size: number;
  /** A guild quest's guild, when one runs it. */
  guild = 0;
  /** While a guild quest's members may still join. */
  joining = false;
  private readonly fields = new Map<number, Field>();
  private active = true;
  private started: number;

  /** Start a run for the leader's party, or say why it cannot start. */
  static start(p: Player, spec: QuestSpec): string | undefined {
    if (spec.team?.kind === 'guild') return PartyQuest.register(p, spec);
    const alone = spec.team?.kind === 'solo';
    const party = alone ? undefined : p.social.party(p);
    // Administrators may enter alone, to try a quest out.
    const solo = alone || ((p.admin || spec.team?.kind === 'open') && !party);
    if (!party && !solo) return 'You need a party to take on this quest.';
    if (party && party.leader !== p.c.id) return 'Your party leader must talk to me to start.';
    if (p.c.map !== spec.recruit)
      return alone ? 'Come and see me here first.' : 'Gather your party here first.';
    if (!alone)
      for (const run of p.channel.instances)
        if (run instanceof PartyQuest && run.spec === spec && run.active)
          return 'Another party is inside right now. Please wait, or try another channel.';
    const group = solo ? [p] : p.social.nearby(p);
    const [min, max] = spec.size,
      [low, high] = spec.levels;
    if (!p.admin && !alone && (group.length < min || group.length > max))
      return `This quest needs ${min === max ? min : `${min} to ${max}`} party members here.`;
    const off = group.find((q) => q.c.level < low || q.c.level > high);
    if (off && !p.admin)
      return alone
        ? `You must be level ${low} to ${high}.`
        : `Every member must be level ${low} to ${high}; ${off.c.name} is not.`;
    const rule = p.admin ? undefined : spec.rule?.(group);
    if (rule) return rule;
    // A member reading an NPC's words is free; trading or shopping is not.
    if (group.some((q) => q.instance || q.inTransit || !q.c.hp || (q !== p && q.occupied)))
      return 'Every member must be here, alive and free.';
    const run = new PartyQuest(spec, p, group);
    p.channel.instances.add(run);
    spec.setup?.(run);
    run.warpAll(spec.entry(run));
    return undefined;
  }

  /**
   * A guild master or junior master registers the guild. The quest opens its
   * first map at once and members of the guild may join until strategy time ends.
   */
  private static register(p: Player, spec: QuestSpec): string | undefined {
    const strategy = spec.team?.kind === 'guild' ? spec.team.strategy : 0;
    const g = p.social.guilds.of(p);
    // Administrators may enter alone, to try a quest out, with or without a guild.
    if (!g && !p.admin) return 'You need to be in a guild to take on this quest.';
    const rank = g?.members.get(p.c.id)?.rank ?? Rank.lowest;
    if (g && rank > Rank.junior && !p.admin)
      return 'Your guild master or a junior master must register the guild.';
    if (p.c.map !== spec.recruit) return 'Register here, at the excavation site.';
    for (const run of p.channel.instances)
      if (run instanceof PartyQuest && run.spec === spec && run.active)
        return run.guild && run.guild === g?.id
          ? 'Your guild is already registered. Choose to join it instead.'
          : 'Another guild is inside right now. Please wait, or try another channel.';
    const [low, high] = spec.levels;
    if (!p.admin && (p.c.level < low || p.c.level > high))
      return `Every member must be level ${low} to ${high}.`;
    if (p.instance || p.inTransit || !p.c.hp) return 'You must be here, alive and free.';
    const run = new PartyQuest(spec, p, [p]);
    run.guild = g?.id ?? 0;
    run.joining = true;
    run.deadline = p.channel.now() + strategy * 1000;
    p.channel.instances.add(run);
    spec.setup?.(run);
    run.warpAll(spec.entry(run));
    if (g)
      for (const q of p.social.guilds.present(g))
        q.notice(
          `${g.name} is taking on ${spec.title}. Join through the excavation site's recruiter in the next ${Math.round(strategy / 60)} minutes.`,
        );
    return undefined;
  }
  /** A guild quest: a member of the registered guild joins while strategy time lasts. */
  static join(p: Player, spec: QuestSpec): string | undefined {
    const g = p.social.guilds.of(p);
    if (!g) return 'Only members of a guild can join a guild quest.';
    const run = [...p.channel.instances].find(
      (i): i is PartyQuest => i instanceof PartyQuest && i.spec === spec && i.active && i.guild === g.id,
    );
    if (!run) return 'Your guild is not registered on this channel.';
    if (!run.joining) return 'Your guild has already set out. You can no longer join.';
    if (run.players.length >= spec.size[1]) return 'Your guild has as many members inside as can go.';
    const [low, high] = spec.levels;
    if (p.c.level < low || p.c.level > high) return `Every member must be level ${low} to ${high}.`;
    if (p.c.map !== spec.recruit) return 'Join from here, at the excavation site.';
    if (p.instance || p.inTransit || !p.c.hp) return 'You must be here, alive and free.';
    run.players.push(p);
    p.instance = run;
    run.enter(p, spec.entry(run));
    run.notice(`${p.c.name} joined. ${run.players.length} of the guild are here.`);
    return undefined;
  }
  /** Strategy time is over: the members who joined are the team from now on. */
  setOut(minutes: number) {
    this.joining = false;
    this.started = this.channel.now();
    this.size = this.players.length;
    this.setTime(minutes * 60);
  }
  /** Guild points for the guild running the quest, as a stage clears. */
  guildPoints(points: number, what: string) {
    const guilds = this.leader.social.guilds;
    const g = guilds.get(this.guild);
    if (!g || points <= 0) return;
    guilds.award(g, this.leader.store, points);
    this.notice(`${g.name} earned ${points} guild points for ${what}.`);
  }
  /** Whether enough members remain to go on. */
  get short() {
    return this.players.length < Math.min(this.spec.size[0], this.size);
  }

  private constructor(spec: QuestSpec, leader: Player, players: Player[]) {
    this.spec = spec;
    this.leader = leader;
    this.players = [...players];
    this.size = players.length;
    this.started = leader.channel.now();
    this.deadline = this.started + spec.minutes * 60000;
    for (const q of players) q.instance = this;
  }

  /** The party's copy of a map. */
  field(map: number) {
    let f = this.fields.get(map);
    if (!f) {
      const channel = this.leader.channel;
      f = new Field(channel, channel.data.maps.get(map)!, map);
      f.quest = this;
      questObjects(f);
      this.fields.set(map, f);
    }
    return f;
  }
  /** The party's copy of a map, if anyone has been there. */
  existing(map: number) {
    return this.fields.get(map);
  }
  get channel() {
    return this.leader.channel;
  }
  get seconds() {
    return Math.max(0, Math.ceil((this.deadline - this.channel.now()) / 1000));
  }
  /** Move one member to a quest map. */
  enter(p: Player, map: number, portal?: number | string) {
    if (!this.spec.maps.includes(map)) return false;
    p.warp(map, portal, false, this.field(map));
    p.send({ type: 'clock', seconds: this.seconds });
    this.spec.entered?.(this, p, map);
    return true;
  }
  warpAll(map: number, portal?: number | string) {
    for (const q of this.players) {
      this.enter(q, map, portal);
      q.flush();
    }
  }
  /** Restart the clock, as when a bonus stage begins. */
  setTime(seconds: number) {
    this.deadline = this.channel.now() + seconds * 1000;
    for (const q of this.players) q.send({ type: 'clock', seconds });
  }
  notice(text: string) {
    for (const q of this.players) q.notice(text);
  }
  /** Whether every member stands in this map. */
  together(map: number) {
    return this.players.every((q) => q.c.map === map);
  }
  wrong(field: Field) {
    field.broadcast({ type: 'stage', ok: false });
    field.broadcast({ type: 'sound', name: 'Field/Party1/Failed' });
  }
  /** Mark a stage clear: the clear effect, its EXP for everyone, and its portal opens. */
  clear(stage: number, field: Field) {
    if (this.cleared.has(stage)) return;
    this.cleared.add(stage);
    field.broadcast({ type: 'stage', ok: true });
    field.broadcast({ type: 'sound', name: 'Field/Party1/Clear' });
    const exp = this.spec.stageExp?.[stage - 1];
    if (exp)
      for (const q of this.players) {
        award(q, Math.round(exp * this.channel.world.ExperienceRate));
        q.flush();
      }
  }
  /** The last stage is beaten: count the clear and credit guild points. */
  finish(kind: 'party' | 'boss' = 'party') {
    if (this.finished || !this.active) return;
    this.finished = true;
    const elapsed = this.channel.now() - this.started;
    const key = (kind === 'boss' ? 'boss_' : 'pq_') + this.spec.key;
    for (const q of this.players) recordClear(q, key, elapsed);
    if (kind === 'boss') return;
    this.leader.social.guilds.credit(this.players, guildRules.partyQuestPoints, this.spec.title);
  }
  /** Hand one member a random prize. False when their inventory is full. */
  prize(p: Player) {
    const prizes = this.spec.prizes.filter(([id]) => p.data.items.has(id));
    if (!prizes.length) return true;
    const [id, n] = prizes[Math.floor(this.channel.random() * prizes.length)]!;
    return p.give(id, n);
  }
  /** One member leaves: their quest items go, and the run ends when too few remain. */
  quit(p: Player, to = this.spec.exit) {
    const i = this.players.indexOf(p);
    if (i < 0) return;
    this.players.splice(i, 1);
    p.instance = undefined;
    discard(p, this.spec.exclusive);
    p.warp(to);
    p.flush();
    if (!this.active) return;
    if (p === this.leader && this.players.length) this.leader = this.players[0]!;
    if (!this.finished && !this.joining && this.short) this.end();
    else if (!this.players.length) this.end();
  }
  /** Everyone leaves. */
  end(to = this.spec.exit) {
    if (!this.active) return;
    this.active = false;
    this.channel.instances.delete(this);
    for (const q of [...this.players]) this.quit(q, to);
  }
  cancel() {
    this.end();
  }
  leave(p: Player) {
    this.quit(p);
  }
  kill(p: Player, mob: number) {
    this.spec.kill?.(this, p, mob);
  }
  reactor(p: Player, field: Field, r: Reactor) {
    this.spec.reactor?.(this, p, field, r);
  }
  hittable(field: Field, r: Reactor) {
    return this.spec.hittable?.(this, field, r) ?? false;
  }
  hit(p: Player, field: Field, r: Reactor) {
    this.spec.hit?.(this, p, field, r);
  }
  dropped(p: Player, field: Field, item: number, at: Point) {
    return this.spec.dropped?.(this, p, field, item, at) ?? false;
  }
  /** Take a portal inside the quest; true when the quest handled it. */
  portal(p: Player, portal: Portal) {
    const routed = this.spec.route?.(this, p, portal);
    if (routed !== undefined) return routed;
    const to = portal.DestinationMapId ?? 999999999;
    if (to === 999999999)
      return portal.Script ? (this.spec.scripted?.(this, p, portal) ?? false) : false;
    if (!this.spec.maps.includes(to)) {
      this.quit(p, to);
      return true;
    }
    if (this.spec.closed?.(this, p.c.map, to)) {
      p.notice('The portal is closed. Clear this stage first.');
      return false;
    }
    return this.enter(p, to, portal.DestinationLabel);
  }
  tick(now: number) {
    if (!this.active) return;
    if (now >= this.deadline) {
      if (this.spec.timeout) this.spec.timeout(this);
      else this.end();
      if (!this.active) return;
    }
    this.spec.tick?.(this, now);
    for (const f of this.fields.values()) f.tick(now);
  }
  /** A monster placed by the quest, at a point; friendly ones take no player damage. */
  place(field: Field, id: number, x: number, y: number, friendly = false): Mob | undefined {
    const before = new Set(field.mobs.keys());
    if (!field.summon(id, { x, y }, 0)) return undefined;
    const mob = [...field.mobs.values()].find((m) => !before.has(m.oid));
    if (mob && friendly) mob.friendly = true;
    return mob;
  }
}

// ---- Henesys: Primrose Hill ----
const seeds = [4001095, 4001096, 4001097, 4001098, 4001099, 4001100];
const riceCake = 4001101;
const moonBunny = 9300061;
export const henesys: QuestSpec = {
  key: 'henesys',
  title: 'the Henesys party quest',
  recruit: 100000200,
  levels: [10, 200],
  size: [3, 6],
  maps: [910010000, 910010100, 910010200],
  entry: () => 910010000,
  exit: 910010300,
  minutes: 10,
  exclusive: [...seeds, riceCake],
  prizes: [
    [2000000, 20],
    [2000003, 20],
    [2000001, 10],
    [2000006, 5],
    [2022003, 5],
    [2010009, 10],
  ],
  stageExp: [1600],
  reactor(pq, _p, field, r) {
    // A seed planted on its footing: the moon grows, and the sixth brings the Moon Bunny.
    if (!/^moonflower/.test(r.spawn.name ?? '')) return;
    pq.state.planted = (pq.state.planted ?? 0) + 1;
    const moon = field.reactors.named('fullmoon');
    if (moon) field.reactors.force(moon, Math.min(pq.state.planted, moon.spawn.kind.states.length - 1));
    if (pq.state.planted === 6) {
      const bunny = pq.place(field, moonBunny, moon?.spawn.x ?? -183, moon?.spawn.y ?? -433, true);
      if (bunny) {
        pq.state.bunny = bunny.oid;
        pq.state.nextCake = pq.channel.now() + 6000;
      }
      pq.notice('Protect the Moon Bunny while it makes rice cakes!');
    } else pq.notice(`Primroses in bloom: ${pq.state.planted} of 6.`);
  },
  tick(pq, now) {
    if (!pq.state.bunny || pq.cleared.has(1)) return;
    const field = pq.field(910010000);
    const bunny = field.mobs.get(pq.state.bunny);
    if (!bunny) return;
    if (now >= (pq.state.nextCake ?? 0)) {
      pq.state.nextCake = now + 6000;
      field.drop(0, 0, field.ground({ x: bunny.position.x, y: bunny.position.y }), riceCake, 1);
    }
    // Monsters near the bunny wear it down, once a second each.
    if (now < (pq.state.nextBite ?? 0)) return;
    pq.state.nextBite = now + 1000;
    let bite = 0;
    for (const m of field.mobs.values())
      if (m !== bunny && near(m.position, bunny.position, 100))
        bite += Math.ceil((m.info.WeaponAttack ?? 20) / 2);
    if (!bite) return;
    bunny.hp -= bite;
    const share = bunny.hp / bunny.info.MaxHealth;
    for (const mark of [0.5, 0.2])
      if (share <= mark && !pq.state['warned' + mark]) {
        pq.state['warned' + mark] = 1;
        pq.notice(`The Moon Bunny is hurt! ${Math.max(0, Math.round(share * 100))}% left.`);
      }
    if (bunny.hp <= 0) {
      field.kill(bunny);
      pq.notice('The Moon Bunny fell. Your party is sent away.');
      pq.end();
    }
  },
  timeout(pq) {
    pq.end(pq.cleared.has(1) ? 910010400 : 910010300);
  },
};

// ---- Ludibrium: the Ludibrium Maze ----
const coupon = 4001106;
const mazeRooms = Array.from({ length: 16 }, (_, i) => 809050000 + i);
export const maze: QuestSpec = {
  key: 'ludimaze',
  title: 'the Ludibrium Maze',
  recruit: 220000000,
  levels: [51, 70],
  size: [3, 6],
  maps: [...mazeRooms, 809050016],
  entry: (pq) => 809050000 + Math.floor(pq.channel.random() * 15),
  exit: 809050017,
  minutes: 15,
  exclusive: [coupon],
  prizes: [
    [2000004, 5],
    [2000005, 1],
    [2001001, 5],
    [2001002, 5],
    [2020008, 20],
    [2030008, 20],
    [2022000, 50],
    [2020007, 100],
    [2000006, 100],
    [2040601, 1],
    [2040602, 1],
    [2040001, 1],
    [2040002, 1],
    [2040504, 1],
    [2040501, 1],
    [2040901, 1],
    [2040902, 1],
    [2040401, 1],
    [2040402, 1],
    [1032013, 1],
    [1302016, 1],
  ],
  reactor(pq, _p, field, r) {
    // The maze's boxes let loose the monsters that carry the coupons.
    const id = Number(/(\d+)\.img$/.exec(r.spawn.kind.path)?.[1]);
    const { x, y } = r.spawn;
    const spawn = (mob: number, n: number) => {
      for (let i = 0; i < n; i++) pq.place(field, mob, x + (i % 2 ? 1 : -1) * 20 * i, y - 10);
    };
    if (id === 8091000) {
      spawn(9400210, 2);
      spawn(9400209, 2);
    } else if (id === 8098000) {
      const map = field.id;
      if ([809050000, 809050010, 809050014].includes(map)) {
        spawn(9400209, 6);
        spawn(9400210, 9);
      } else {
        const b = Math.abs(map - 809050005);
        spawn(9400217 - b, 2);
        spawn(9400218 - b, 3);
      }
    } else return;
    for (const q of field.players.values()) q.notice('Some monsters are summoned.');
  },
  timeout(pq) {
    pq.end(pq.finished ? 809050017 : pq.spec.exit);
  },
};

// ---- Ludibrium: Dimensional Schism ----
const pass = 4001022;
const key = 4001023;
const lpqStage = (map: number) =>
  map >= 922010100 && map < 922011200 ? Math.floor((map - 922010000) / 100) : 0;
/** Passes the leader brings the balloon for each stage; 0 for the climb, -1 for the boxes and the key. */
export const lpqPasses = [25, 15, 32, 6, 24, 0, 3, -1, -1];
export const ludibrium: QuestSpec = {
  key: 'ludibrium',
  title: 'the Ludibrium party quest',
  recruit: 221024500,
  levels: [35, 50],
  size: [5, 6],
  maps: [
    922010100, 922010200, 922010201, 922010300, 922010400, 922010401, 922010402, 922010403, 922010404,
    922010405, 922010500, 922010501, 922010502, 922010503, 922010504, 922010505, 922010506, 922010600,
    922010700, 922010800, 922010900, 922011000, 922011100,
  ],
  entry: () => 922010100,
  exit: 922010000,
  minutes: 45,
  exclusive: [pass, key],
  prizes: [
    [2040602, 1],
    [2040802, 1],
    [2040002, 1],
    [2040402, 1],
    [2040505, 1],
    [2040502, 1],
    [2040601, 1],
    [2044501, 1],
    [2044701, 1],
    [2044601, 1],
    [2043301, 1],
    [2040301, 1],
    [2040801, 1],
    [2040001, 1],
    [2040004, 1],
    [2040504, 1],
    [2040501, 1],
    [2040513, 1],
    [2043101, 1],
    [2044201, 1],
    [2044401, 1],
    [2040701, 1],
    [2044301, 1],
    [2043801, 1],
    [2040401, 1],
    [2043701, 1],
    [2040803, 1],
    [2000003, 85],
    [2000002, 85],
    [2000004, 10],
    [2000006, 60],
    [2000005, 2],
    [2022000, 20],
    [2001001, 15],
    [2001002, 15],
    [2022003, 20],
    [2001000, 15],
    [2020014, 10],
    [2020015, 5],
    [4003000, 35],
    [1102003, 1],
    [1102004, 1],
    [1102000, 1],
    [1102002, 1],
    [1102001, 1],
    [1102011, 1],
    [1102012, 1],
    [1102013, 1],
    [1102014, 1],
    [1032011, 1],
    [1032012, 1],
    [1032013, 1],
    [1032002, 1],
    [1032008, 1],
    [2070011, 1],
    [4010003, 10],
    [4010000, 10],
    [4010006, 6],
    [4010002, 10],
    [4010005, 10],
    [4010004, 10],
    [4010001, 10],
    [4020001, 10],
    [4020002, 10],
    [4020008, 4],
    [4020007, 4],
    [4020003, 10],
    [4020000, 10],
    [4020004, 10],
    [4020005, 10],
    [4020006, 10],
  ],
  stageExp: [210, 2520, 2940, 3360, 3770, 0, 4620, 5040, 5950],
  closed(pq, from, to) {
    const a = lpqStage(from),
      b = lpqStage(to);
    // The number climb has no balloon to check it: reaching the top is the clear.
    return b > a && a !== 6 && !pq.cleared.has(a);
  },
  reactor(pq, _p, field, r) {
    const id = Number(/(\d+)\.img$/.exec(r.spawn.kind.path)?.[1]);
    if (id !== 2201003) return;
    // Breaking the stone on the boss stage calls Alishar; elsewhere, Rombard.
    if (field.id === 922010900) {
      pq.place(field, 9300012, r.spawn.x, r.spawn.y);
      for (const q of field.players.values()) q.notice('Alishar has been summoned.');
    } else if (field.id === 922010700) {
      pq.place(field, 9300010, r.spawn.x, r.spawn.y);
      for (const q of field.players.values()) q.notice('Rombard has been summoned.');
    }
  },
  timeout(pq) {
    // After the boss, the bonus stage lasts a minute, then the reward room.
    if (pq.finished && !pq.state.rewarded) {
      pq.state.rewarded = 1;
      pq.warpAll(922011100);
      pq.setTime(120);
    } else pq.end();
  },
};

// ---- Orbis: the Tower of Goddess ----
/** Rooms off the tower's centre, by the script of the portal that leads in, with the portal to arrive at. */
const opqRooms: Record<string, [number, number]> = {
  party3_room1: [920010200, 13],
  party3_room2: [920010300, 1],
  party3_room3: [920010400, 8],
  party3_room4: [920010500, 3],
  party3_room5: [920010600, 17],
  party3_room6: [920010700, 23],
  party3_room8: [920011000, 0],
};
/** The portal back into the tower's centre from each room. */
const opqReturn: Record<number, number> = {
  920010200: 4,
  920010300: 12,
  920010400: 5,
  920010500: 13,
  920010600: 15,
  920010700: 14,
  920011000: 16,
};
/** Statue pieces, by stage: the centre's statue takes each one on its own base. */
export const opqPieces = {
  2: 4001044,
  3: 4001045,
  4: 4001046,
  5: 4001047,
  6: 4001048,
  7: 4001049,
} as const;
/** The music player wants the LP for today: Sunday's first, Saturday's last. */
export const todaysRecord = (now = new Date()) => 4001056 + now.getDay();
const lps = [4001056, 4001057, 4001058, 4001059, 4001060, 4001061, 4001062];
/** Drop a statue piece beside a stone, and show the stone opened. */
export function revealPiece(field: Field, stone: string, piece: number) {
  const r = field.reactors.named(stone);
  if (r) field.reactors.force(r, r.spawn.kind.states.length - 1);
  field.drop(0, 0, { x: r?.spawn.x ?? 0, y: (r?.spawn.y ?? 0) - 20 }, piece, 1);
}
export const orbis: QuestSpec = {
  key: 'orbis',
  title: 'the Orbis party quest',
  recruit: 200080101,
  levels: [51, 70],
  size: [5, 6],
  maps: [
    920010000, 920010100, 920010200, 920010300, 920010400, 920010500, 920010600, 920010601, 920010602,
    920010603, 920010604, 920010700, 920010800, 920010900, 920011000, 920011100, 920011300,
  ],
  entry: () => 920010000,
  exit: 920011200,
  minutes: 45,
  exclusive: [
    4001044, 4001045, 4001046, 4001047, 4001048, 4001049, 4001050, 4001051, 4001052, 4001053, 4001054,
    4001055, 4001056, 4001057, 4001058, 4001059, 4001060, 4001061, 4001062, 4001063, 4001074,
  ],
  prizes: [
    [2040602, 1],
    [2040802, 1],
    [2040002, 1],
    [2040402, 1],
    [2040505, 1],
    [2040502, 1],
    [2040601, 1],
    [2044501, 1],
    [2044701, 1],
    [2044601, 1],
    [2043301, 1],
    [2040301, 1],
    [2040801, 1],
    [2040001, 1],
    [2040504, 1],
    [2040501, 1],
    [2043101, 1],
    [2044201, 1],
    [2044401, 1],
    [2040701, 1],
    [2044301, 1],
    [2043801, 1],
    [2040401, 1],
    [2043701, 1],
    [2000003, 100],
    [2000002, 100],
    [2000004, 20],
    [2000006, 80],
    [2000005, 5],
    [2022000, 30],
    [2001001, 20],
    [2001002, 20],
    [2022003, 30],
    [2210000, 5],
    [2210001, 5],
    [2210002, 5],
    [2070006, 1],
    [2070005, 1],
    [2070004, 1],
    [2061003, 2000],
    [2060003, 2000],
    [2060004, 2000],
    [2061004, 2000],
    [2100000, 1],
    [2100001, 1],
    [2100002, 1],
    [2100003, 1],
    [2100004, 1],
    [2100005, 1],
    ...[1102015, 1102016, 1102017, 1102018, 1102019, 1102020, 1102021, 1102022, 1102023, 1102024].map(
      (id) => [id, 1] as [number, number],
    ),
    ...[1102084, 1102085, 1102086, 1032019, 1032020, 1032021, 1032014].map(
      (id) => [id, 1] as [number, number],
    ),
    [4010000, 15],
    [4010001, 15],
    [4010002, 15],
    [4010003, 15],
    [4010004, 15],
    [4010005, 15],
    [4010006, 10],
    [4020000, 15],
    [4020001, 15],
    [4020002, 15],
    [4020003, 15],
    [4020004, 15],
    [4020005, 15],
    [4020006, 15],
    [4020007, 6],
    [4020008, 6],
  ],
  stageExp: [3500, 3500, 3500, 3500, 3500, 3500, 3500, 5000, 6000],
  closed(pq, _from, to) {
    // The garden opens once the statue is whole; the jail and bonus once Minerva is free.
    if (to === 920010800) return pq.state.statue !== 1;
    if (to === 920010900 || to === 920011000) return !pq.cleared.has(9);
    if (to === 920010100) return !pq.cleared.has(1);
    return false;
  },
  scripted(pq, p, portal) {
    const name = portal.Script ?? '';
    const room = opqRooms[name];
    if (room) {
      if (!pq.cleared.has(1)) return (p.notice('Clear the entrance first.'), false);
      if (name === 'party3_room8' && !pq.cleared.has(9))
        return (p.notice('The storage stays sealed while the Pixies hold the tower.'), false);
      return pq.enter(p, room[0], room[1]);
    }
    if (name === 'party3_roomout') return pq.enter(p, 920010100, opqReturn[p.c.map] ?? 0);
    if (name === 'party3_gardenin') {
      if (pq.leader !== p || !held(p, 4001055)) {
        p.notice('Bring the leader here with the Grass of Life.');
        return false;
      }
      pq.warpAll(920010100);
      return true;
    }
    // The lounge's climb: one of three portals on each of two rows is right.
    if (name === 'party3_r4pt') {
      pq.state.r4a ??= 1 + Math.floor(pq.channel.random() * 3);
      pq.state.r4b ??= 1 + Math.floor(pq.channel.random() * 3);
      const col = Number(portal.Label.slice(5, 6)),
        second = (portal.Id ?? 0) >= 14;
      const right = col === (second ? pq.state.r4b : pq.state.r4a);
      return pq.enter(p, p.c.map, right ? (second ? 1 : (portal.Id ?? 0) + 3) : 2);
    }
    // The way up: sixteen rows of four portals, one right in each; a wrong one drops you to the last landing.
    if (name === 'party3_r6pt') {
      const id = Number(portal.Label.slice(2, 5)),
        row = Math.floor(id / 10),
        col = id % 10;
      const key = 'r6_' + row;
      pq.state[key] ??= 1 + Math.floor(pq.channel.random() * 4);
      if (col === pq.state[key]) return pq.enter(p, p.c.map, row % 4 ? (portal.Id ?? 0) + 4 : row / 4);
      const landing = Math.floor((row - 1) / 4);
      return pq.enter(p, p.c.map, landing >= 1 ? landing : 5);
    }
    return false;
  },
  dropped(pq, _p, field, item, at) {
    // The lobby's music player takes an LP; only today's opens the stone.
    if (field.id !== 920010400 || !lps.includes(item)) return false;
    const player = field.reactors.named('music');
    if (!player || Math.abs(at.x - player.spawn.x) > 120 || Math.abs(at.y - player.spawn.y) > 150)
      return false;
    if (pq.cleared.has(4)) return true;
    if (item !== todaysRecord()) {
      pq.wrong(field);
      for (const q of field.players.values()) q.notice("That record doesn't suit the day.");
      return true;
    }
    field.reactors.force(player, player.spawn.kind.states.length - 1);
    pq.clear(4, field);
    revealPiece(field, 'stone3', opqPieces[4]);
    for (const q of field.players.values()) q.notice('The music plays, and a stone opens nearby.');
    return true;
  },
  reactor(pq, _p, field, r) {
    const id = Number(/(\d+)\.img$/.exec(r.spawn.kind.path)?.[1]);
    const { x, y } = r.spawn;
    const now = pq.channel.now();
    switch (field.id) {
      case 920010000: // The entrance's clouds hold Cloud Pieces.
        if (id === 2002001) {
          field.drop(0, 0, { x, y }, 4001063, 1);
          r.resetAt = now + 10000;
        }
        return;
      case 920010100: {
        // The statue: six bases, each taking its own piece.
        if (!/^scar\d$/.test(r.spawn.name ?? '')) return;
        const done = [1, 2, 3, 4, 5, 6].every(
          (i) => (field.reactors.named('scar' + i)?.state ?? 0) >= 1,
        );
        if (done && pq.state.statue !== 1) {
          pq.state.statue = 1;
          pq.notice('The statue of Minerva is whole again! Talk to Eak to reach the garden.');
        }
        return;
      }
      case 920010300: {
        // The storage's boxes take what the Cellions carry; one in a run hides the second piece.
        if (id < 2001002 || id > 2001015 || pq.cleared.has(3)) return;
        pq.state.boxLimit ??= Math.max(4, Math.floor(pq.channel.random() * 14));
        pq.state.boxes = (pq.state.boxes ?? 0) + 1;
        if (pq.state.boxes > pq.state.boxLimit) {
          field.drop(0, 0, { x, y: y - 20 }, opqPieces[3], 1);
          pq.clear(3, field);
        } else pq.place(field, 9300040, x, y - 10);
        return;
      }
      case 920010400: // The lobby's boxes hold the LPs.
        if (r.spawn.name === 'lp')
          field.drop(0, 0, { x, y }, lps[Math.floor(pq.channel.random() * 7)]!, 1);
        return;
      case 920010800: {
        // The garden: seeds in pots grow Nependeaths; the Royal one's item calls Papa Pixie,
        // whose seed in the last pot grows the Grass of Life.
        if (id === 2001000 || id === 2001001) {
          const grown = (pq.state.grown = (pq.state.grown ?? 0) + 1);
          pq.place(field, grown <= 7 && pq.channel.random() < 0.6 ? 9300048 : 9300049, x, y - 10);
          pq.state['pot' + r.oid] = now + 3000;
        } else if (id === 2001016) {
          if (pq.state.pixie) return void (pq.state['pot' + r.oid] = now + 3000);
          pq.state.pixie = 1;
          for (const m of [...field.mobs.values()]) field.kill(m);
          pq.place(field, 9300039, x, y - 10);
          for (const q of field.players.values())
            q.notice('The air grows heavy around the tower, and Papa Pixie appears!');
        } else if (id === 2002003) {
          field.drop(0, 0, { x, y: y - 20 }, 4001055, 1);
          pq.clear(8, field);
        }
        return;
      }
      case 920011100: // The bonus room's boxes.
        if (pq.channel.random() < 0.5)
          field.drop(0, 0, { x, y }, 0, 100 + Math.floor(pq.channel.random() * 300));
        else
          field.drop(
            0,
            0,
            { x, y },
            [2000004, 2000005, 2001001, 2001002, 2022003][Math.floor(pq.channel.random() * 5)]!,
            1,
          );
        return;
    }
  },
  tick(pq, now) {
    // The garden's pots take another seed a moment after one grows.
    const garden = pq.existing(920010800);
    if (!garden) return;
    for (const r of garden.reactors.list.values()) {
      const due = pq.state['pot' + r.oid];
      if (due && now >= due) {
        delete pq.state['pot' + r.oid];
        r.resetAt = 0;
        garden.reactors.force(r, 0);
      }
    }
  },
  timeout(pq) {
    if (pq.finished && !pq.state.rewarded) {
      pq.state.rewarded = 1;
      pq.warpAll(920011300);
      pq.setTime(120);
    } else pq.end();
  },
};

// ---- The guild quest: the ruins of Sharenian ----
// A guild master registers at the excavation site; members of the guild join
// during three minutes of strategy time, then have ninety minutes. Past the
// first two maps the air kills anyone not wearing a Protector Rock, which the
// glowing rocks drop. Then: repeat the statues' pattern at the castle door;
// return the four Longinus Spears to the Hall of the Knight; offer the right
// four things to the Fountain's vassals; dress Sharen III's grave from shoes
// to crown so his soul opens the way; offer a Protector Rock at the King's
// Corridor; defeat Ergoth and bring the Rubian back.
export const gq = {
  wait: 990000000,
  valley: 990000100,
  entrance: 990000200,
  door: 990000300,
  road: 990000301,
  hall: 990000400,
  middle: 990000401,
  glory: 990000410,
  courage: 990000420,
  faith: 990000430,
  pledge: 990000431,
  justice: 990000440,
  fountain: 990000500,
  banquet: 990000501,
  cellar: 990000502,
  waterway: 990000600,
  mazeA: 990000610,
  endA: 990000611,
  mazeB: 990000620,
  mazeC: 990000630,
  endC: 990000631,
  mazeD: 990000640,
  endD: 990000641,
  grave: 990000700,
  corridor: 990000800,
  throne: 990000900,
  treasure: 990001000,
  returning: 990001100,
} as const;
export const protectorRock = 1032033;
export const rubian = 4001024;
/** The vassals' offerings, in the order their code counts them. */
export const offerings = [4001027, 4001028, 4001029, 4001030];
/** Sharen III's clothes, in the order his grave takes them: shoes to crown. */
export const sharenClothes = [4001032, 4001031, 4001033, 4001034];
/** Statue patterns at the castle door: the statues to repeat, and their progress. */
interface Pattern {
  combo: number[];
  guess: number[];
  shows: { at: number; oid: number }[];
}
const patterns = new WeakMap<PartyQuest, Pattern>();
export const gqPattern = (pq: PartyQuest) => patterns.get(pq);
/** The statues at the castle door: every reactor there but the gate, by its number. */
export const doorStatues = (field: Field) =>
  [...field.reactors.list.values()].filter((r) => /^\d+$/.test(r.spawn.name ?? ''));
/** Where each maze's end sends members on to the grave, and where the grave sends them back. */
const mazeEnds: Record<string, string> = {
  guild1F01: 'maze102',
  guild1F02: 'maze202',
  guild1F03: 'maze402',
  guild1F04: 'maze301',
};
/** A gate reactor in one of the quest's maps is open. */
const opened = (pq: PartyQuest, map: number, name: string) =>
  (pq.existing(map)?.reactors.named(name)?.state ?? 0) > 0;
/** Show the statues' pattern: the first lights in five seconds, then one every three and a half. */
export function showPattern(pq: PartyQuest, field: Field) {
  const statues = doorStatues(field);
  const length = Math.min(statues.length, (pq.state.phase ?? 1) + 3);
  const free = [...statues];
  const combo: number[] = [];
  while (combo.length < length)
    combo.push(free.splice(Math.floor(pq.channel.random() * free.length), 1)[0]!.oid);
  const now = pq.channel.now();
  patterns.set(pq, {
    combo,
    guess: [],
    shows: combo.map((oid, i) => ({ at: now + 5000 + 3500 * i, oid })),
  });
  pq.state.statues = 1;
}
/** The vassals' verdict on four offerings against the code: pleased, wrong and unknown counts. */
export function judgeOfferings(code: number[], guess: number[]) {
  let pleased = 0;
  const want = [0, 0, 0, 0],
    given = [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) {
    if (code[i] === guess[i]) pleased++;
    else {
      want[code[i]!]!++;
      given[guess[i]!]!++;
    }
  }
  // An offering the code does not call for at all is "unknown"; one that belongs elsewhere is "wrong".
  let unknown = 0;
  for (let i = 0; i < 4; i++) unknown += Math.max(0, given[i]! - want[i]!);
  return { pleased, wrong: 4 - pleased - unknown, unknown };
}
/** The four offerings on the ground before the vassals, one per vassal, as indexes into offerings. */
export function offeredAtFountain(field: Field) {
  const areas = field.info.Areas ?? [];
  const ground = [...field.drops.values()].filter((d) => offerings.includes(d.item));
  if (ground.length !== 4 || areas.length < 4) return undefined;
  const guess: number[] = [-1, -1, -1, -1];
  for (const d of ground) {
    const { x, y } = d.position;
    const at = areas.findIndex(
      (a) => x >= a.X1 - 10 && x <= a.X2 + 10 && y >= a.Y1 - 40 && y <= a.Y2 + 10,
    );
    if (at < 0 || at > 3 || guess[at] !== -1) return undefined;
    guess[at] = offerings.indexOf(d.item);
  }
  return { guess, drops: ground };
}
const treasure: [number, number][] = [
  [2000004, 5],
  [2000005, 3],
  [2020014, 5],
  [2020015, 5],
  [2001001, 5],
  [2001002, 5],
  [2000006, 10],
  [2040504, 1],
  [2040501, 1],
  [2040513, 1],
  [2040516, 1],
  [2041007, 1],
  [2041010, 1],
  [2041004, 1],
  [2041001, 1],
  [2040301, 1],
  [2040704, 1],
  [2040701, 1],
  [2040804, 1],
  [2040801, 1],
  [2040004, 1],
  [2040001, 1],
  [2100000, 1],
];
export const guildQuest: QuestSpec = {
  key: 'guild',
  title: 'the Sharenian guild quest',
  team: { kind: 'guild', strategy: 180 },
  recruit: 101030104,
  levels: [1, 200],
  size: [6, 30],
  maps: Object.values(gq),
  entry: () => gq.wait,
  exit: 101030104,
  minutes: 90,
  exclusive: [protectorRock, ...Array.from({ length: 14 }, (_, i) => 4001024 + i)],
  prizes: treasure,
  setup(pq) {
    // Nothing waits in the excavation site's camp.
    pq.field(gq.wait).mobs.clear();
  },
  entered(pq, p, map) {
    if (map === gq.wait && pq.joining)
      p.notice(
        `Strategy time: the way into Sharenian opens in ${pq.seconds} seconds. Plan with your guild.`,
      );
    else if (map === gq.valley)
      p.notice(
        'Past these hills the air of Sharenian kills at once. Strike the glowing rocks and wear the Protector Rock they drop before you go on.',
      );
    else if (map === gq.door && !pq.cleared.has(1))
      p.notice("The Gatekeeper tests your guild's memory. Your leader speaks with him to begin.");
  },
  closed(pq, from, to) {
    return from === gq.wait && to === gq.valley && pq.joining;
  },
  scripted(pq, p, portal) {
    const gate = (ok: boolean, map: number, label: string | undefined, why: string) => {
      if (!ok) {
        p.notice(why);
        return false;
      }
      return pq.enter(p, map, label);
    };
    const script = portal.Script ?? '';
    switch (script) {
      case 'statuegate_open':
        return gate(
          pq.cleared.has(1),
          gq.road,
          undefined,
          "The castle door is sealed. Pass the Gatekeeper's test first.",
        );
      case 'stonegate_open':
        return gate(
          opened(pq, gq.hall, 'stonegate'),
          gq.faith,
          'out00',
          'A stone door blocks the way. Drop a Key before it.',
        );
      case 'metalgate_open':
        return gate(
          opened(pq, gq.faith, 'metalgate'),
          gq.pledge,
          'out00',
          'A rusted iron door blocks the way. Drop a Rusty Key before it.',
        );
      case 'speargate_open':
        return gate(
          pq.cleared.has(2),
          gq.middle,
          undefined,
          'The gate stays shut until all four Longinus Spears are back on their towers.',
        );
      case 'watergate_open':
        return gate(pq.cleared.has(3), gq.waterway, undefined, 'The fountain still hides the passage.');
      case 'under30gate':
        return gate(
          p.c.level <= 30 || p.admin,
          gq.mazeD,
          'out00',
          'Only a member of level 30 or below fits through.',
        );
      case 'secretgate1_open':
        return gate(
          opened(pq, gq.mazeA, 'secretgate1'),
          gq.endA,
          'out00',
          'The seal needs 9 Marks of Evil.',
        );
      case 'secretgate2_open':
        return gate(
          opened(pq, gq.mazeC, 'secretgate2'),
          gq.endC,
          'out00',
          'The seal needs 8 Marks of Evil.',
        );
      case 'secretgate3_open':
        return gate(
          opened(pq, gq.mazeD, 'secretgate3'),
          gq.endD,
          'out00',
          'The seal needs 20 Marks of Evil.',
        );
      case 'guild1F01':
      case 'guild1F02':
      case 'guild1F03':
      case 'guild1F04':
        pq.state['from' + p.c.id] = Number(script.slice(-1));
        return pq.enter(p, gq.grave, 'st00');
      case 'guild1F00': {
        const from = pq.state['from' + p.c.id];
        return pq.enter(p, gq.waterway, from ? mazeEnds['guild1F0' + from] : 'st00');
      }
      case 'ghostgate_open':
        return gate(
          pq.cleared.has(4),
          gq.corridor,
          undefined,
          "Sharen III's gate will not open for you yet.",
        );
      case 'kinggate_open':
      case 'kinggate2_open':
        return gate(
          opened(pq, gq.corridor, 'kinggate'),
          gq.throne,
          undefined,
          "The king's door is sealed. Offer a Protector Rock before it.",
        );
    }
    return false;
  },
  hit(pq, _p, field, r) {
    const pattern = patterns.get(pq);
    if (!pattern || pq.state.statues !== 2) return;
    pattern.guess.push(r.oid);
    if (pattern.guess.length === pattern.combo.length)
      for (const q of field.players.values())
        q.notice('That is the whole pattern. Your leader may now speak with the Gatekeeper.');
  },
  reactor(pq, p, field, r) {
    const name = r.spawn.name ?? '';
    if (field.id === gq.justice && /^spear\d$/.test(name)) {
      const placed = [...field.reactors.list.values()].filter(
        (s) => /^spear\d$/.test(s.spawn.name ?? '') && s.state > 0,
      ).length;
      const hall = pq.field(gq.hall);
      const gate = hall.reactors.named('speargate');
      if (gate) hall.reactors.force(gate, Math.min(placed, gate.spawn.kind.states.length - 1));
      pq.notice(`A Longinus Spear is back on its tower: ${placed} of 4.`);
      if (placed >= 4 && !pq.cleared.has(2)) {
        pq.clear(2, hall);
        pq.clear(2, field);
        pq.guildPoints(20, "returning the knights' spears");
      }
      return;
    }
    if (field.id === gq.grave && r.spawn.kind.script === 'syarenNPC0') {
      for (const q of field.players.values())
        q.notice('A bright flash of light, and someone familiar appears before the sealed gate.');
      field.addNpc(9040003, r.spawn.x - 140, r.spawn.y, true);
      return;
    }
    if (r.spawn.kind.script === 'syarenItem12') {
      // Sharen III's treasure: a spray of potions and scrolls.
      for (let i = 0; i < 3; i++) {
        const [id, n] = treasure[Math.floor(pq.channel.random() * treasure.length)]!;
        if (p.data.items.has(id))
          field.drop(0, 0, { x: r.spawn.x + (i - 1) * 30, y: r.spawn.y - 10 }, id, n, undefined, {
            x: r.spawn.x,
            y: r.spawn.y,
          });
      }
      field.drop(
        0,
        0,
        { x: r.spawn.x + 45, y: r.spawn.y - 10 },
        0,
        500 + Math.floor(pq.channel.random() * 1500),
      );
    }
  },
  tick(pq, now) {
    // Light the statues one by one, then listen for the guild's answer.
    const pattern = patterns.get(pq);
    if (!pattern || pq.state.statues !== 1) return;
    const field = pq.existing(gq.door);
    if (!field) return;
    while (pattern.shows.length && now >= pattern.shows[0]!.at) {
      const r = field.reactors.list.get(pattern.shows.shift()!.oid);
      if (r) field.reactors.flash(r);
    }
    if (!pattern.shows.length) {
      pq.state.statues = 2;
      pattern.guess = [];
      for (const q of field.players.values())
        q.notice('Now strike the statues in the same order. Your leader then tells the Gatekeeper.');
    }
  },
  timeout(pq) {
    if (pq.joining) {
      if (pq.players.length < pq.spec.size[0] && !pq.leader.admin) {
        pq.notice(
          `At least ${pq.spec.size[0]} members of the guild must join. The quest is called off.`,
        );
        pq.end();
        return;
      }
      pq.setOut(pq.spec.minutes);
      pq.state.start = pq.channel.now();
      pq.notice('Strategy time is over. The way into Sharenian is open!');
      return;
    }
    if (pq.finished && !pq.state.home) {
      pq.state.home = 1;
      pq.warpAll(gq.returning);
      pq.setTime(120);
      return;
    }
    pq.end();
  },
};

export const partyQuests = { henesys, maze, ludibrium, orbis, guildQuest };
/** Which stage of the Ludibrium party quest a map belongs to. */
export { lpqStage, held };
