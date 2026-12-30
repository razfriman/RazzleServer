// The Monster Carnival, as v55 had it: two parties of level 30 to 50 meet in
// one of six battle fields and race to earn carnival points (CP) for ten
// minutes. Points come from monsters and from the points items they drop, and
// buy monsters to send against the other party, curses to lay on it, and
// guardians that strengthen a party's monsters until broken. Each field's own
// data sets its monsters, curses, guardians, costs and times. Rules follow the
// game of the v55 client's day; the code is our own.
import { Field } from './field.ts';
import { sentBy } from './guardian.ts';
import { ail } from './mobai.ts';
import type { CarnivalField, Portal, Spawn } from './data.ts';
import type { Instance } from './instance.ts';
import type { Player } from './player.ts';
import type { Reactor } from './reactors.ts';

export const office = 980000000;
export const carnivalExit = 980000010;
export const mapleCoin = 4001129;
export const lobbyMap = (room: number) => 980000000 + room * 100;
export const battleMap = (room: number) => lobbyMap(room) + 1;
const reviveMap = (room: number) => lobbyMap(room) + 2;
export const carnivalLevels: [number, number] = [30, 50];
/** The fewest players a party needs in each room, from room 1. */
export const roomMinimum = [2, 2, 2, 2, 3, 3];
export const roomMaximum = 6;
const teamNames = ['Red', 'Blue'] as const;
const online = (q: Player) => q.channel.online.get(q.c.name.toLowerCase()) === q;

/** A party waiting in a room's lobby for another to take it on. */
export interface Lobby {
  room: number;
  players: Player[];
  party: number;
  leader: Player;
  challenge?: { leader: Player; players: Player[]; expires: number };
}
interface Score {
  cp: number;
  total: number;
}
interface Guardian {
  team: number;
  /** Its place in the guardian table. */
  kind: number;
  spot: number;
}

/** Every room's lobby or match, by room, per channel. */
const registry = new WeakMap<object, Map<number, Lobby | Carnival>>();
export function rooms(channel: object) {
  let map = registry.get(channel);
  if (!map) registry.set(channel, (map = new Map()));
  return map;
}
/** A room's state: free, a party waiting, or a match on. Waiting parties that left are forgotten. */
export function room(p: Player, n: number) {
  const all = rooms(p.channel);
  const at = all.get(n);
  if (at && !(at instanceof Carnival) && (!online(at.leader) || at.leader.c.map !== lobbyMap(n))) {
    all.delete(n);
    return undefined;
  }
  if (
    at &&
    !(at instanceof Carnival) &&
    at.challenge &&
    (at.challenge.expires <= p.channel.now() ||
      !online(at.challenge.leader) ||
      at.challenge.leader.c.map !== office)
  )
    delete at.challenge;
  return at;
}

/** The party standing here with the leader, or why it can't enter. */
function team(p: Player, n: number): Player[] | string {
  const party = p.social.party(p);
  if (!party) return p.admin ? [p] : 'You need a party to enter the Monster Carnival.';
  if (party.leader !== p.c.id) return 'Your party leader must speak with me.';
  const group = p.social.nearby(p);
  const [low, high] = carnivalLevels;
  if (!p.admin) {
    if (group.length < roomMinimum[n - 1]! || group.length > roomMaximum)
      return `Room ${n} needs a party of ${roomMinimum[n - 1]} to ${roomMaximum} here.`;
    const off = group.find((q) => q.c.level < low || q.c.level > high);
    if (off) return `Every member must be level ${low} to ${high}; ${off.c.name} is not.`;
  }
  if (group.some((q) => q.instance || q.inTransit || !q.c.hp || (q !== p && q.occupied)))
    return 'Every member must be here, alive and free.';
  return group;
}

/**
 * Enter a room: an empty one takes the party to its lobby to wait; one with a
 * party waiting sends its leader a challenge. Undefined when it worked, else why not.
 */
export function enterRoom(p: Player, n: number): string | undefined {
  if (n < 1 || n > 6) return 'There is no such room.';
  const at = room(p, n);
  if (at instanceof Carnival) return 'A match is on in that room. Please choose another.';
  if (p.c.map !== office) return 'Visit the Carnival office first.';
  const group = team(p, n);
  if (typeof group === 'string') return group;
  const party = p.social.party(p)?.id ?? -p.c.id;
  if (!at) {
    rooms(p.channel).set(n, { room: n, players: group, party, leader: p });
    for (const q of group) q.warp(lobbyMap(n));
    return undefined;
  }
  if (at.challenge) return 'The party is answering a challenge. Try again in a moment.';
  const waiting = at.players.filter((q) => online(q) && q.c.map === lobbyMap(n));
  if (!p.admin && waiting.length !== group.length)
    return `The party waiting in room ${n} has ${waiting.length}. Bring a party of the same size.`;
  at.challenge = { leader: p, players: group, expires: p.channel.now() + 60000 };
  for (const q of waiting)
    q.notice(`${p.c.name}'s party challenges you! Your leader has a minute to answer at Spiegelmann.`);
  for (const q of group) q.notice('Challenge sent. Stay together in the office for up to one minute.');
  return undefined;
}

export function answerChallenge(
  p: Player,
  n: number,
  request: NonNullable<Lobby['challenge']>,
  accept: boolean,
) {
  const at = room(p, n);
  if (!at || at instanceof Carnival || at.leader !== p || at.challenge !== request)
    return 'This challenge is no longer open.';
  delete at.challenge;
  const rival = request.leader;
  if (!accept) {
    for (const q of request.players) q.notice('The other party declined your challenge.');
    return undefined;
  }
  const waiting = team(p, n),
    challengers = team(rival, n);
  if (
    typeof waiting === 'string' ||
    typeof challengers === 'string' ||
    waiting.length !== challengers.length ||
    waiting.length !== request.players.length ||
    challengers.some((q) => !request.players.includes(q) || !online(q)) ||
    waiting.some((q) => !at.players.includes(q) || !online(q)) ||
    rival.occupied
  ) {
    rival.notice('The parties changed or a member is busy. Please challenge again.');
    return 'Both parties must still be together, free and the same size.';
  }
  new Carnival(p, n, waiting, challengers).start();
  return undefined;
}
/** The waiting party gives up its room and goes back to the office. */
export function leaveLobby(p: Player) {
  const n = Math.floor((p.c.map - 980000000) / 100);
  const at = rooms(p.channel).get(n);
  if (at && !(at instanceof Carnival) && at.players.includes(p)) {
    if (p === at.leader) {
      rooms(p.channel).delete(n);
      for (const q of at.players) if (q !== p && online(q) && q.c.map === lobbyMap(n)) q.warp(office);
    }
    at.players.splice(at.players.indexOf(p), 1);
    if (!at.players.length) rooms(p.channel).delete(n);
  }
  p.warp(office);
}

export class Carnival implements Instance {
  readonly room: number;
  readonly teams: [Player[], Player[]];
  readonly rules: CarnivalField;
  readonly scores: [Score, Score] = [
    { cp: 0, total: 0 },
    { cp: 0, total: 0 },
  ];
  /** Each player's own points, by character id. */
  readonly personal = new Map<number, Score>();
  /** The monsters each team sent, as the battle field's spawns. */
  readonly sent: [Set<Spawn>, Set<Spawn>] = [new Set(), new Set()];
  private readonly effects = [new Map<number, number>(), new Map<number, number>()];
  /** Guardians standing, by reactor object id. */
  readonly guardians = new Map<number, Guardian>();
  private readonly fields = new Map<number, Field>();
  private readonly leader: Player;
  deadline: number;
  /** When the result shows; after it, when everyone leaves. */
  winner?: number;
  leaveAt = 0;
  active = true;
  /** Deaths already charged for, by character id. */
  private readonly fallen = new Set<number>();
  /** One side empty from the start, as an administrator trying the Carnival alone. */
  readonly solo: boolean;

  constructor(leader: Player, room: number, red: Player[], blue: Player[]) {
    this.leader = leader;
    this.room = room;
    this.teams = [[...red], [...blue]];
    this.solo = !red.length || !blue.length;
    this.rules = leader.data.maps.get(battleMap(room))!.Carnival!;
    this.deadline = leader.channel.now() + (this.rules.Seconds ?? 600) * 1000;
  }
  get channel() {
    return this.leader.channel;
  }
  get players() {
    return [...this.teams[0], ...this.teams[1]];
  }
  teamOf(p: Player): number {
    return this.teams[0].includes(p) ? 0 : this.teams[1].includes(p) ? 1 : -1;
  }
  score(p: Player) {
    let s = this.personal.get(p.c.id);
    if (!s) this.personal.set(p.c.id, (s = { cp: 0, total: 0 }));
    return s;
  }
  get seconds() {
    return Math.max(0, Math.ceil((this.deadline - this.channel.now()) / 1000));
  }
  /** The room's own copy of a map, with spawns of its own for the monsters sent. */
  field(map: number) {
    let f = this.fields.get(map);
    if (!f) {
      const info = this.channel.data.maps.get(map)!;
      f = new Field(this.channel, { ...info, SpawnPoints: [...info.SpawnPoints] }, map);
      f.quest = this;
      this.fields.set(map, f);
    }
    return f;
  }
  start() {
    rooms(this.channel).set(this.room, this);
    this.channel.instances.add(this);
    this.teams.forEach((members, t) => {
      for (const q of members) {
        q.instance = this;
        this.score(q);
        this.place(q, battleMap(this.room), t ? 'blue00' : 'red00');
      }
    });
    this.notice(
      'The Monster Carnival has begun! Earn CP by defeating monsters, and spend it with the Carnival window.',
    );
  }
  private place(q: Player, map: number, portal: string) {
    q.warp(map, portal, false, this.field(map));
    q.send({ type: 'clock', seconds: this.seconds });
  }
  notice(text: string) {
    for (const q of this.players) q.notice(text);
  }
  /** Points for a player and their team; spent points go from the cp left, never below 0. */
  earn(p: Player, cp: number) {
    const t = this.teamOf(p);
    if (t < 0 || this.winner !== undefined) return;
    const mine = this.score(p),
      ours = this.scores[t]!;
    mine.cp = Math.max(0, mine.cp + cp);
    ours.cp = Math.max(0, ours.cp + cp);
    if (cp > 0) {
      mine.total += cp;
      ours.total += cp;
    }
  }
  /** Spend the team's points as this player; false when short. */
  private spend(p: Player, cost: number) {
    const t = this.teamOf(p);
    const mine = this.score(p);
    if (t < 0 || mine.cp < cost) return false;
    mine.cp -= cost;
    this.scores[t]!.cp = Math.max(0, this.scores[t]!.cp - cost);
    return true;
  }

  // ---- What players buy with their points ----
  buy(p: Player, tab: number, index: number): string | undefined {
    if (this.winner !== undefined || !this.active) return 'The match is over.';
    if (this.teamOf(p) < 0 || !p.c.hp) return 'You must be an active player.';
    if (tab !== 0 && tab !== 1 && tab !== 2) return 'No such purchase.';
    if (p.c.map !== battleMap(this.room)) return 'Return to the battle field first.';
    const t = this.teamOf(p);
    const data = this.channel.data.carnival;
    const field = this.field(battleMap(this.room));
    const now = this.channel.now();
    if (tab === 0) {
      const entry = this.rules.Mobs[index];
      if (!entry) return 'No such monster.';
      if (this.sent[t]!.size >= (this.rules.MobMax ?? 10))
        return 'Your party cannot send any more monsters.';
      const used = new Set(
        [...this.sent[0], ...this.sent[1]].map((s) => `${s.Position?.X},${s.Position?.Y}`),
      );
      const free = this.rules.MobSpots.filter(
        (s) =>
          !used.has(`${s.X},${s.Y}`) && (!this.rules.Divided || s.Team === undefined || s.Team !== t),
      );
      if (!free.length) return 'There is no room left on the field for more monsters.';
      if (!this.spend(p, entry.Cost)) return `You need ${entry.Cost} CP.`;
      const at = free[Math.floor(this.channel.random() * free.length)]!;
      const spawn: Spawn = {
        MapleId: entry.Id,
        Position: { X: at.X, Y: at.Y },
        Foothold: at.Foothold,
        RespawnTime: entry.Respawn,
      };
      field.info.SpawnPoints.push(spawn);
      this.sent[t]!.add(spawn);
      sentBy(spawn, this.effects[t]!);
      field.spawn(spawn);
      this.notice(
        `${p.c.name} (${teamNames[t]}) sent ${this.channel.data.names.Mobs[entry.Id] ?? 'a monster'}.`,
      );
      return undefined;
    }
    if (tab === 1) {
      let kind = this.rules.Curses[index];
      let curse = kind === undefined ? undefined : data.Curses[kind];
      if (!curse) return 'No such curse.';
      const enemies = this.teams[1 - t]!.filter((q) => q.c.map === battleMap(this.room) && q.c.hp > 0);
      if (!enemies.length) return 'There is no one on the other side to curse.';
      if (!this.spend(p, curse.Cost)) return `You need ${curse.Cost} CP.`;
      const name = curse.Name;
      const party = curse.Target === 2;
      // A random curse picks one of the others.
      if (!curse.Skill) {
        kind = Math.floor(this.channel.random() * 8);
        curse = data.Curses[kind]!;
      }
      this.curse(curse.Skill!, curse.Level ?? 1, party, enemies, now);
      this.notice(`${p.c.name} (${teamNames[t]}) used ${name}.`);
      return undefined;
    }
    const kind = this.rules.Guardians[index];
    const guardian = kind === undefined ? undefined : data.Guardians[kind];
    if (!guardian) return 'No such guardian.';
    const mine = [...this.guardians.values()].filter((g) => g.team === t);
    if (mine.length >= (this.rules.GuardianMax ?? 8))
      return 'Your party cannot place any more guardians.';
    if (mine.some((g) => g.kind === kind)) return 'Your party already has that guardian.';
    const taken = new Set([...this.guardians.values()].map((g) => g.spot));
    const spots = this.rules.GuardianSpots.map((s, i) => ({ ...s, i })).filter(
      (s) => !taken.has(s.i) && (!this.rules.Divided || s.Team === undefined || s.Team === t),
    );
    const id = (t ? this.rules.ReactorBlue : this.rules.ReactorRed) ?? 9980000;
    // Older headless extracts have no templates for dynamically placed guardians.
    const reactor = this.channel.reactorKind?.(id) ?? {
      path: `Reactor/${id}.img`,
      states: [
        { hit: 1, end: false, hitFrames: true },
        { hit: 2, end: false, hitFrames: true },
        { end: true, hitFrames: true },
      ],
      actions: [],
    };
    if (!spots.length) return 'There is no room left for another guardian.';
    if (!this.spend(p, guardian.Cost)) return `You need ${guardian.Cost} CP.`;
    const spot = spots[Math.floor(this.channel.random() * spots.length)]!;
    const r = field.reactors.add(
      { kind: reactor, x: spot.X, y: spot.Y, flip: false, layer: 0 },
      field.oid(),
    );
    const skill = guardian.Skill!;
    const amount = this.channel.data.mobSkills.get(skill)?.[guardian.Level ?? 1]?.ParameterA ?? 0;
    this.effects[t]!.set(skill, amount);
    this.guardians.set(r.oid, { team: t, kind: kind!, spot: spot.i });
    this.notice(`${p.c.name} (${teamNames[t]}) placed ${guardian.Name}.`);
    return undefined;
  }
  /** Lay a curse on the other party: the whole party at 80% each, or one of them for sure. */
  private curse(skill: number, level: number, party: boolean, enemies: Player[], now: number) {
    const targets = party ? enemies : [enemies[Math.floor(this.channel.random() * enemies.length)]!];
    for (const q of targets) {
      if (party && this.channel.random() >= 0.8) continue;
      if (q.invulnerable) continue;
      if (skill === 127) {
        if (!q.buffs.active(2321005)) {
          q.buffs.clear();
          q.notice('Your buffs were cancelled.');
        }
      } else ail(q, skill, level, now);
    }
  }
  // ---- Instance ----
  tick(now: number) {
    if (!this.active) return;
    for (const f of this.fields.values()) f.tick(now);
    if (this.winner !== undefined) {
      if (now >= this.leaveAt) this.finish();
      return;
    }
    // A death costs points, once each time.
    for (const q of this.players) {
      if (q.c.hp > 0) this.fallen.delete(q.c.id);
      else if (!this.fallen.has(q.c.id)) {
        this.fallen.add(q.c.id);
        const cost = this.rules.DeathCost ?? 10;
        const mine = this.score(q);
        const lost = Math.min(cost, mine.cp);
        this.earn(q, -lost);
        q.notice(`You lost ${lost} CP for falling.`);
      }
    }
    if (now >= this.deadline) this.judge(now);
  }
  /** Time is up: the party with more points earned wins; a draw plays on a while longer. */
  private judge(now: number) {
    const [red, blue] = this.scores;
    if (red.total === blue.total && this.teams[0].length && this.teams[1].length) {
      const extra = this.rules.Extra ?? 120;
      this.deadline = now + extra * 1000;
      for (const q of this.players) q.send({ type: 'clock', seconds: extra });
      this.notice(`It's a draw! The match goes on for ${Math.round(extra / 60)} more minutes.`);
      return;
    }
    this.winner = red.total >= blue.total ? 0 : 1;
    this.leaveAt = now + (this.rules.Finish ?? 12) * 1000;
    const field = this.fields.get(battleMap(this.room));
    field?.remove();
    for (const [t, members] of this.teams.entries()) {
      const won = t === this.winner;
      for (const q of members) {
        q.ailments.clear();
        q.send({
          type: 'stage',
          ok: won,
          text: won ? 'Victory! Your team wins.' : 'Your team lost this round.',
        });
        q.send({ type: 'sound', name: won ? 'Field/MobCarnival/Win' : 'Field/MobCarnival/Lose' });
      }
    }
    this.notice(`${teamNames[this.winner]} wins, ${red.total} CP to ${blue.total}!`);
  }
  /** Everyone leaves for the room's victory or defeat hall, their points noted for Spiegelmann. */
  private finish() {
    for (const [t, members] of this.teams.entries())
      for (const q of [...members]) {
        const won = t === this.winner;
        q.c.flags.mcResult = won ? 2 : 1;
        q.c.flags.mcPoints = this.score(q).total;
        q.dirty = true;
        q.instance = undefined;
        q.warp((won ? this.rules.WinMap : this.rules.LoseMap) ?? carnivalExit);
        q.flush();
      }
    this.close();
  }
  private close() {
    this.active = false;
    this.channel.instances.delete(this);
    if (rooms(this.channel).get(this.room) === this) rooms(this.channel).delete(this.room);
  }
  /** The match ends with no result: everyone to the exit. */
  cancel() {
    if (!this.active) return;
    for (const q of this.players) {
      q.instance = undefined;
      q.ailments.clear();
      q.warp(carnivalExit);
      q.flush();
    }
    this.teams[0].length = this.teams[1].length = 0;
    this.close();
  }
  /** Apply the field's odds for the current points gap to Carnival items only. */
  dropRate(p: Player) {
    const t = this.teamOf(p);
    if (t < 0 || this.solo) return;
    const lead = this.scores[t]!.total - this.scores[1 - t]!.total;
    const band = this.rules.Gaps.findLastIndex((gap) => Math.abs(lead) >= gap);
    const odds = this.rules.Odds[band];
    const side = lead > 0 ? 'win' : 'lose';
    // Treat the last minute, including overtime, as the climax.
    const climax = this.seconds <= 60 ? (this.rules.Climax ?? 1) : 1;
    if (!odds && climax === 1) return;
    return (item: number) => {
      const info = this.channel.data.items.get(item);
      const key =
        item === mapleCoin
          ? 'Coin'
          : info?.CarnivalPoints
            ? 'CP'
            : info?.CarnivalCurse !== undefined
              ? 'Nuff'
              : item >= 2022157 && item <= 2022178
                ? 'Recovery'
                : undefined;
      return key ? (odds?.[side + key] ?? 1) * climax : 1;
    };
  }
  kill(p: Player, mob: number) {
    if (p.c.map !== battleMap(this.room)) return;
    const cp = this.channel.data.mobs.get(mob)?.CarnivalPoints ?? 0;
    if (cp) this.earn(p, cp);
  }
  /** A member leaves or drops out: a party left with no one ends the match. */
  leave(p: Player) {
    const t = this.teamOf(p);
    if (t < 0) return;
    this.teams[t]!.splice(this.teams[t]!.indexOf(p), 1);
    p.instance = undefined;
    p.ailments.clear();
    if (online(p)) {
      if (!p.c.hp) p.c.hp = 1;
      p.warp(carnivalExit);
      p.flush();
    }
    if (this.winner !== undefined) {
      if (!this.players.length) this.close();
      return;
    }
    // An administrator's match against no one runs until they leave.
    if (!this.players.length || (!this.solo && !this.teams[t]!.length)) this.endEarly(p);
  }
  private endEarly(p: Player) {
    if (this.players.length) this.notice(`${p.c.name}'s party has left. The match is over.`);
    this.cancel();
  }
  revive(p: Player) {
    if (this.teamOf(p) < 0) return false;
    p.warp(reviveMap(this.room), 'sp', false, this.field(reviveMap(this.room)));
    return true;
  }
  portal(p: Player, portal: Portal) {
    if (portal.Script === 'MCrevive1' || p.c.map === reviveMap(this.room)) {
      if (portal.Script !== 'MCrevive1') return false;
      const t = this.teamOf(p);
      this.place(p, battleMap(this.room), t ? 'blue_revive' : 'red_revive');
      return true;
    }
    return false;
  }
  picked(p: Player, item: number) {
    const info = this.channel.data.items.get(item);
    const t = this.teamOf(p);
    if (!info || t < 0) return false;
    if (info.CarnivalPoints) {
      this.earn(p, info.CarnivalPoints);
      return true;
    }
    if (info.CarnivalCurse !== undefined) {
      const curse = this.channel.data.carnival.Curses[info.CarnivalCurse];
      const enemies = this.teams[1 - t]!.filter((q) => q.c.map === battleMap(this.room) && q.c.hp > 0);
      if (curse && enemies.length) {
        let use = curse;
        if (!use.Skill) use = this.channel.data.carnival.Curses[Math.floor(this.channel.random() * 8)]!;
        this.curse(use.Skill!, use.Level ?? 1, curse.Target === 2, enemies, this.channel.now());
        this.notice(
          `${p.c.name} (${teamNames[t]}) used ${this.channel.data.names.Items[item] ?? curse.Name}: ${use.Name}.`,
        );
      }
      return true;
    }
    if (info.OnPickup && (info.Party || (item >= 2022174 && item <= 2022178))) {
      // Both all-cure items clear the five ailments flagged in the item table.
      for (const q of info.Party ? this.teams[t]! : [p]) {
        if (!q.c.hp || q.c.map !== p.c.map) continue;
        if (item === 2022163 || item === 2022178) {
          q.cure([125, 122, 120, 121, 124]);
          continue;
        }
        const hp =
          (info.CHealth ?? 0) + Math.floor((q.buffs.maxHp * (info.CHealthPercentage ?? 0)) / 100);
        const mp = (info.CMana ?? 0) + Math.floor((q.buffs.maxMp * (info.CManaPercentage ?? 0)) / 100);
        q.c.hp = Math.min(q.buffs.maxHp, q.c.hp + hp);
        q.c.mp = Math.min(q.buffs.maxMp, q.c.mp + mp);
        q.stats('hp', 'mp');
      }
      return true;
    }
    return false;
  }
  shielded(p: Player, _field: Field, r: Reactor) {
    const g = this.guardians.get(r.oid);
    return !!g && g.team === this.teamOf(p);
  }
  reactor(p: Player, field: Field, r: Reactor) {
    const g = this.guardians.get(r.oid);
    if (!g) return;
    const skill = this.channel.data.carnival.Guardians[g.kind]?.Skill;
    if (skill !== undefined) this.effects[g.team]!.delete(skill);
    this.guardians.delete(r.oid);
    field.reactors.remove(r.oid);
    const name = this.channel.data.carnival.Guardians[g.kind]?.Name ?? 'a guardian';
    this.notice(`${p.c.name} broke ${teamNames[g.team]}'s ${name}.`);
  }
  /** What a member's Carnival window shows. */
  view(p: Player) {
    const t = this.teamOf(p);
    const data = this.channel.data;
    const mine = this.score(p);
    return {
      room: this.room,
      team: t,
      cp: mine.cp,
      total: mine.total,
      seconds: this.seconds,
      over: this.winner !== undefined,
      winner: this.winner,
      sides: this.scores.map((s, i) => ({ ...s, players: this.teams[i]!.length })),
      sent: this.sent.map((s) => s.size),
      mobMax: this.rules.MobMax ?? 10,
      guardianMax: this.rules.GuardianMax ?? 8,
      mobs: this.rules.Mobs.map((m) => ({
        id: m.Id,
        name: data.names.Mobs[m.Id] ?? 'Monster ' + m.Id,
        cost: m.Cost,
      })),
      curses: this.rules.Curses.map((k) => {
        const c = data.carnival.Curses[k];
        return { name: c?.Name ?? '?', cost: c?.Cost ?? 0, about: c?.Description ?? '' };
      }),
      guardians: this.rules.Guardians.map((k) => {
        const g = data.carnival.Guardians[k];
        const placed = [...this.guardians.values()].some((x) => x.team === t && x.kind === k);
        return { name: g?.Name ?? '?', cost: g?.Cost ?? 0, about: g?.Description ?? '', placed };
      }),
    };
  }
}
export type CarnivalView = ReturnType<Carnival['view']>;
