// Party quests: a party enters private copies of a set of maps for a limited
// time, clears stages together and shares the rewards. One engine runs them
// all; each quest adds its own rules for reactors, kills, portals and time.
// Rules follow the game of the v55 client's day; the code is our own.
import { Field, near, type Mob } from './field.ts';
import { Writer } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';
import { award } from './combat.ts';
import { discard, held } from '../scripts/exchange.ts';
import { guildRules } from './guilds.ts';
import type { Instance } from './instance.ts';
import type { Player } from './player.ts';
import type { Portal } from './data.ts';
import type { Reactor } from './reactors.ts';

export interface QuestSpec {
  key: string;
  title: string;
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
  /** Whether a portal between two quest maps is still closed. */
  closed?(pq: PartyQuest, from: number, to: number): boolean;
  /** What happens when time runs out; ending the run by default. */
  timeout?(pq: PartyQuest): void;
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
  private readonly size: number;
  private readonly fields = new Map<number, Field>();
  private active = true;

  /** Start a run for the leader's party, or say why it cannot start. */
  static start(p: Player, spec: QuestSpec): string | undefined {
    const party = p.social.party(p);
    // Administrators may enter alone, to try a quest out.
    const solo = p.admin && !party;
    if (!party && !solo) return 'You need a party to take on this quest.';
    if (party && party.leader !== p.c.id) return 'Your party leader must talk to me to start.';
    if (p.c.map !== spec.recruit) return 'Gather your party here first.';
    for (const run of p.channel.instances)
      if (run instanceof PartyQuest && run.spec === spec && run.active)
        return 'Another party is inside right now. Please wait, or try another channel.';
    const group = solo ? [p] : p.social.nearby(p);
    const [min, max] = spec.size,
      [low, high] = spec.levels;
    if (!p.admin && (group.length < min || group.length > max))
      return `This quest needs ${min === max ? min : `${min} to ${max}`} party members here.`;
    const off = group.find((q) => q.c.level < low || q.c.level > high);
    if (off && !p.admin) return `Every member must be level ${low} to ${high}; ${off.c.name} is not.`;
    // A member reading an NPC's words is free; trading or shopping is not.
    if (group.some((q) => q.instance || q.inTransit || !q.c.hp || (q !== p && q.occupied)))
      return 'Every member must be here, alive and free.';
    const run = new PartyQuest(spec, p, group);
    p.channel.instances.add(run);
    spec.setup?.(run);
    run.warpAll(spec.entry(run));
    return undefined;
  }

  private constructor(spec: QuestSpec, leader: Player, players: Player[]) {
    this.spec = spec;
    this.leader = leader;
    this.players = [...players];
    this.size = players.length;
    this.deadline = leader.channel.now() + spec.minutes * 60000;
    for (const q of players) q.instance = this;
  }

  /** The party's copy of a map. */
  field(map: number) {
    let f = this.fields.get(map);
    if (!f) {
      const channel = this.leader.channel;
      f = new Field(channel, channel.data.maps.get(map)!, map);
      f.quest = this;
      this.fields.set(map, f);
    }
    return f;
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
    p.send(new Writer(Out.MapClock).u8(2).i32(this.seconds));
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
    for (const q of this.players) q.send(new Writer(Out.MapClock).u8(2).i32(seconds));
  }
  notice(text: string) {
    for (const q of this.players) q.notice(text);
  }
  /** Whether every member stands in this map. */
  together(map: number) {
    return this.players.every((q) => q.c.map === map);
  }
  wrong(field: Field) {
    field.broadcast(new Writer(Out.MapEffect).u8(3).string('quest/party/wrong_kor'));
    field.broadcast(new Writer(Out.MapEffect).u8(4).string('Party1/Failed'));
  }
  /** Mark a stage clear: the clear effect, its EXP for everyone, and its portal opens. */
  clear(stage: number, field: Field) {
    if (this.cleared.has(stage)) return;
    this.cleared.add(stage);
    field.broadcast(new Writer(Out.MapEffect).u8(3).string('quest/party/clear'));
    field.broadcast(new Writer(Out.MapEffect).u8(4).string('Party1/Clear'));
    const exp = this.spec.stageExp?.[stage - 1];
    if (exp)
      for (const q of this.players) {
        award(q, Math.round(exp * this.channel.world.ExperienceRate));
        q.flush();
      }
  }
  /** The last stage is beaten: count the clear and credit guild points. */
  finish() {
    if (this.finished) return;
    this.finished = true;
    for (const q of this.players) {
      q.c.flags['pq_' + this.spec.key] = (q.c.flags['pq_' + this.spec.key] ?? 0) + 1;
      q.dirty = true;
    }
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
    if (!this.finished && this.players.length < Math.min(this.spec.size[0], this.size)) this.end();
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
  /** Take a portal inside the quest; true when the quest handled it. */
  portal(p: Player, portal: Portal) {
    const to = portal.DestinationMapId ?? 999999999;
    if (to === 999999999) return false;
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

export const partyQuests = { henesys, maze, ludibrium };
/** Which stage of the Ludibrium party quest a map belongs to. */
export { lpqStage, held };
