// Game master events: Ola Ola, the Maple Physical Fitness Test, the OX Quiz,
// Find the Jewel, Coconut Harvest and Snowball. A game master opens one on a channel, players gather in
// its first map through Paul, Jean, Martin or Tony, and the game master starts
// it. Winners reach the event's prize room, where Pietro hands out the Scroll
// of Secrets (Geanie in Ludibrium deciphers it, by v55's quest 9004).
//
// The maps, portals, O and X areas and boxes all come from v55's data. The
// rules follow the game of its day; the code, wording and quiz questions are
// our own (v55's quiz text is Korean, so the questions are built from the
// game's own data instead).
import { Writer } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';
import { award } from './combat.ts';
import { discard } from '../scripts/exchange.ts';
import type { Channel, Field } from './field.ts';
import type { Portal } from './data.ts';
import type { Reactor } from './reactors.ts';
import type { Player } from './player.ts';

/** Snowball's field, where the two lanes are. */
export const SnowballField = 109060000;
export type EventKind = 'ola' | 'fitness' | 'ox' | 'jewel' | 'coconut' | 'snowball';

/** Where every event's winners and losers go. */
export const EventGrounds = { prizes: 109050000, exit: 109050001 } as const;
export const ScrollOfSecrets = 4031019;
export const TreasureScroll = 4031018;

interface EventSpec {
  title: string;
  /** Where players gather before the start. */
  entry: number;
  maps: number[];
  minutes: number;
  /** What Paul tells players about it. */
  about: string;
}

export const eventSpecs: Record<EventKind, EventSpec> = {
  ola: {
    title: 'Ola Ola',
    entry: 109030001,
    maps: [109030001, 109030002, 109030003],
    minutes: 6,
    about:
      'Ola Ola is a race up three towers of ladders. At the top of each, only one of the portals leads on; the rest drop you back to the bottom. Clear all three before the 6 minutes are up.',
  },
  fitness: {
    title: 'the Maple Physical Fitness Test',
    entry: 109040000,
    maps: [109040000, 109040001, 109040002, 109040003, 109040004],
    minutes: 15,
    about:
      "The Maple Physical Fitness Test is an obstacle course in four stages: climbing, the monkeys' bananas, hidden traps and a last long climb. Everyone who finishes within 15 minutes wins. If you're knocked out, you're out of the race.",
  },
  ox: {
    title: 'the OX Quiz',
    entry: 109020001,
    maps: [109020001],
    minutes: 10,
    about:
      "The OX Quiz asks true-or-false questions about Maple World. Stand on the O side if it's true and the X side if it's false before time runs out. A wrong answer, or no answer, sends you home. Whoever is left after ten questions wins.",
  },
  jewel: {
    title: 'Find the Jewel',
    entry: 109010000,
    maps: [109010000, 109010100, 109010101, 109010102, 109010103, 109010200],
    minutes: 10,
    about:
      'Find the Jewel is a treasure hunt. Boxes are hidden all over the fields and in secret rooms; break them to find Treasure Scrolls. Whoever holds a Treasure Scroll when the 10 minutes are up wins.',
  },
  snowball: {
    title: 'Snowball',
    entry: 109060001,
    maps: [109060001, SnowballField],
    minutes: 10,
    about:
      "Snowball is a race between the Maple and Story teams, one giant snowball each. Hit your team's snowball to roll it down your lane. Behind you stands a snowman: knock it down and the other team's snowball freezes for a few seconds. The team whose snowball reaches the end first, or has rolled furthest in 10 minutes, wins.",
  },
  coconut: {
    title: 'Coconut Harvest',
    entry: 109080000,
    maps: [109080000],
    minutes: 5,
    about:
      "Coconut Harvest pits the Maple team against the Story team. Hit the coconuts in the palm trees: five hits knock one down for your team, but some burst and some won't budge. The team with more coconuts after 5 minutes wins, with 2 minutes more on a draw.",
  },
};

/** Hits that roll a snowball one step forward, and the time between a player's blows. */
const SNOWBALL_HITS = 3,
  SNOWBALL_COOLDOWN = 500;
/** One team's lane in Snowball: its ball's steps and hits toward the next, and its snowman. */
interface Lane {
  step: number;
  hits: number;
  man: number;
  /** When a fallen snowman stands up again. */
  upAt: number;
}

/** Snowball's teams, by lane: the map's signposts put Story on the lower lane and Maple on the upper. */
export const snowTeams = ['Story', 'Maple'] as const;
/** The two Coconut Harvest teams. */
export const coconutTeams = ['Maple', 'Story'] as const;
/** One coconut: its hits so far, its fate once knocked down, and how it looks (0 idle, 1 shaken, 2 fallen, 3 burst). */
interface Nut {
  name: string;
  x: number;
  y: number;
  hits: number;
  fate: 'fall' | 'burst' | 'stuck';
  state: 0 | 1 | 2 | 3;
}

export type QuizView = NonNullable<ReturnType<EventHost['quizView']>>;
export type CoconutView = NonNullable<ReturnType<EventHost['coconutView']>>;
export type SnowballView = NonNullable<ReturnType<EventHost['snowballView']>>;

export const eventKinds = Object.keys(eventSpecs) as EventKind[];

/** The game master's `!event` command: open, start or stop an event, or see how it stands. */
export function eventCommand(host: EventHost, arg = '') {
  if (eventKinds.includes(arg as EventKind)) return host.open(arg as EventKind);
  if (arg === 'start') return host.start();
  if (arg === 'stop') return host.stop('A game master ended the event.');
  const now = host.spec ? `${capital(host.spec.title)} is ${host.phase}. ` : 'No event is open. ';
  return (
    now +
    'Use !event ola, fitness, ox, jewel, coconut or snowball to open one, then !event start and !event stop.'
  );
}

/** One quiz question: its statement and whether it's true. */
export interface Question {
  text: string;
  answer: boolean;
}

const QUESTIONS = 10;
const ANSWER_SECONDS = 20;
/** One box in this many holds a Treasure Scroll. */
const SCROLL_CHANCE = 6;

export class EventHost {
  kind?: EventKind;
  phase: 'closed' | 'open' | 'running' = 'closed';
  /** Counts events, so a prize is claimed once per win. */
  serial = 0;
  private endsAt = 0;
  private readonly winners = new Set<number>();
  /** Ola Ola: the portal that leads on, by map. */
  private readonly ways = new Map<number, string>();
  /** OX Quiz: the questions, the one being asked, and when its time is up. */
  private questions: Question[] = [];
  private asked = -1;
  private answerAt = 0;
  /** Whether the question being asked has been answered: then a short pause before the next. */
  private judged = false;
  /** Coconut Harvest: the coconuts by name, each player's team, the score, and the extra time. */
  private readonly nuts = new Map<string, Nut>();
  private readonly teams = new Map<number, 0 | 1>();
  private scores: [number, number] = [0, 0];
  private extended = false;
  /** When the round's result is shown, and everyone moves on a little later. */
  private wrapAt = 0;
  /** Snowball: each team's lane. */
  private lanes: [Lane, Lane] = [
    { step: 0, hits: 0, man: 0, upAt: 0 },
    { step: 0, hits: 0, man: 0, upAt: 0 },
  ];
  private readonly channel: Channel;
  constructor(channel: Channel) {
    this.channel = channel;
  }
  get spec() {
    return this.kind ? eventSpecs[this.kind] : undefined;
  }
  /** A game master opens an event for players to gather. */
  open(kind: EventKind) {
    if (this.phase !== 'closed') return `${this.spec!.title} is already ${this.phase}. Stop it first.`;
    this.kind = kind;
    this.phase = 'open';
    this.serial++;
    this.winners.clear();
    this.announce(
      `[Event] ${capital(eventSpecs[kind].title)} is open on channel ${this.channel.index + 1}! Talk to Paul, Jean, Martin or Tony in town to join.`,
    );
    return `Opened ${eventSpecs[kind].title}. Start it with !event start once players have gathered.`;
  }
  /** The game master gives the signal: the race, quiz or hunt begins. */
  start() {
    const spec = this.spec;
    if (!spec || this.phase !== 'open')
      return 'Open an event first, with !event ola, fitness, ox, jewel, coconut or snowball.';
    this.phase = 'running';
    const now = this.channel.now();
    this.endsAt = now + spec.minutes * 60000;
    if (this.kind === 'ola')
      for (const map of spec.maps) {
        const choices = this.channel.data.maps
          .get(map)!
          .Portals.filter((x) => x.Script === 'rand_ola')
          .map((x) => x.Label);
        this.ways.set(map, choices[Math.floor(this.channel.random() * choices.length)]!);
      }
    this.tell(
      this.kind === 'ox'
        ? 'The OX Quiz begins! Stand on O for true and X for false.'
        : this.kind === 'jewel'
          ? 'The hunt is on! Break the boxes and find the Treasure Scrolls.'
          : this.kind === 'coconut'
            ? 'Coconut Harvest begins! Knock the coconuts down for your team.'
            : this.kind === 'snowball'
              ? 'Snowball begins! Roll your snowball to the end of your lane.'
              : 'The event has begun! The way is open: press up at the portal to go.',
    );
    if (this.kind === 'coconut') this.deal(now);
    if (this.kind === 'snowball') this.lineUp();
    if (this.kind === 'ox') {
      this.questions = quiz(this.channel, QUESTIONS);
      this.asked = -1;
      this.next(now);
      this.endsAt = now + (QUESTIONS * (ANSWER_SECONDS + 3) + 30) * 1000;
    } else for (const p of this.players()) p.send(new Writer(Out.MapClock).u8(2).i32(spec.minutes * 60));
    return `Started ${spec.title}.`;
  }
  /** End the event: time ran out, the quiz finished, or a game master stopped it. */
  stop(reason = 'The event is over. Thank you for joining!') {
    if (this.phase === 'closed') return 'No event is open.';
    const title = this.spec!.title;
    for (const p of this.players()) {
      if (this.kind === 'jewel' && heldItem(p, TreasureScroll)) this.win(p);
      else {
        p.notice(reason);
        p.warp(EventGrounds.exit);
      }
      p.send(new Writer(Out.MapClock).u8(2).i32(0));
      p.flush();
    }
    this.phase = 'closed';
    this.kind = undefined;
    this.ways.clear();
    this.nuts.clear();
    this.teams.clear();
    for (const lane of this.lanes) Object.assign(lane, { step: 0, hits: 0, man: 0, upAt: 0 });
    this.scores = [0, 0];
    this.extended = false;
    this.wrapAt = 0;
    this.questions = [];
    this.asked = -1;
    return `Ended ${title}.`;
  }
  tick(now: number) {
    if (this.phase !== 'running') return;
    if (this.kind === 'ox' && this.asked >= 0 && now >= this.answerAt) {
      if (this.judged) this.next(now);
      else this.judge(now);
    }
    if (this.kind === 'coconut' && this.phase === 'running') return this.harvestTick(now);
    if (this.kind === 'snowball' && this.phase === 'running') return this.snowTick(now);
    if (this.phase === 'running' && now >= this.endsAt) this.stop("Time's up! Better luck next time.");
  }
  /** Everyone in the event's maps, the prize room aside. */
  players() {
    const out: Player[] = [];
    for (const map of this.spec?.maps ?? []) {
      const f = this.channel.fields.get(map);
      if (f) out.push(...f.players.values());
    }
    return out;
  }
  /** A player made it: off to the prize room. */
  win(p: Player) {
    this.winners.add(p.c.id);
    discard(p, [TreasureScroll]);
    p.notice('Congratulations, you won! Talk to Pietro for your prize.');
    p.warp(EventGrounds.prizes);
    p.send(new Writer(Out.MapClock).u8(2).i32(0));
  }
  /** Pietro's check: did this player win, and not yet claim the prize? */
  claim(p: Player) {
    return this.winners.delete(p.c.id);
  }
  /** Give a claim back, when the prize didn't fit. */
  unclaim(p: Player) {
    this.winners.add(p.c.id);
  }
  /** Paul and his brothers take a player to the open event. */
  join(p: Player) {
    if (this.phase === 'running')
      return `${capital(this.spec!.title)} has already begun. Catch the next one!`;
    if (this.phase !== 'open')
      return "There is no event right now. Watch for a game master's announcement!";
    p.warp(this.spec!.entry);
    p.notice(`Welcome to ${this.spec!.title}! Wait here for the game master's signal.`);
    return undefined;
  }
  /**
   * A portal in an event map, before the usual rules: true when the event moved
   * the player, false to keep them where they are, undefined to carry on.
   */
  portal(p: Player, portal: Portal): boolean | undefined {
    const map = p.c.map;
    const kind = (Object.keys(eventSpecs) as EventKind[]).find((k) => eventSpecs[k].maps.includes(map));
    if (!kind) return undefined;
    const running = this.phase === 'running' && this.kind === kind;
    // The gates out of each event's waiting room stay shut until the start.
    const gate =
      (map === eventSpecs[kind].entry && /^(join|in)\d\d$/.test(portal.Label)) ||
      portal.Script === 'rand_ola';
    if (kind === 'ox' && portal.Label === 'join00' && !p.admin)
      return refuse(p, 'The quiz decides who goes on!');
    if (gate && !running && !p.admin)
      return refuse(p, "The event hasn't started yet. Wait for the game master's signal.");
    if (portal.Script === 'rand_ola') {
      const maps = eventSpecs.ola.maps;
      if ((this.ways.get(map) ?? portal.Label) !== portal.Label) {
        p.notice('Wrong way! Back to the bottom.');
        p.warp(map, 'start00');
        return true;
      }
      const next = maps[maps.indexOf(map) + 1];
      if (next) {
        p.notice('Right way! On to the next tower.');
        p.warp(next, 'start00');
      } else this.win(p);
      return true;
    }
    // The fitness test's last stage, and every Ola tower, end in the prize room.
    if (portal.DestinationMapId === EventGrounds.prizes) {
      if (running) this.win(p);
      else if (!p.admin) return refuse(p, 'The event is over.');
      return true;
    }
    return undefined;
  }
  /** Coconut Harvest: split the players into teams and decide every coconut's fate. */
  private deal(now: number) {
    const rules = this.channel.data.maps.get(eventSpecs.coconut.entry)?.Coconut;
    if (!rules) return;
    const fates: Nut['fate'][] = [
      ...Array<Nut['fate']>(rules.Falling).fill('fall'),
      ...Array<Nut['fate']>(rules.Bombing).fill('burst'),
    ];
    while (fates.length < rules.Nuts.length) fates.push('stuck');
    for (let i = fates.length - 1; i > 0; i--) {
      const j = Math.floor(this.channel.random() * (i + 1));
      [fates[i], fates[j]] = [fates[j]!, fates[i]!];
    }
    rules.Nuts.forEach((n, i) =>
      this.nuts.set(n.Name, { name: n.Name, x: n.X, y: n.Y, hits: 0, fate: fates[i]!, state: 0 }),
    );
    const players = this.players().filter((p) => !p.admin);
    players.forEach((p, i) => {
      const team = (i % 2) as 0 | 1;
      this.teams.set(p.c.id, team);
      p.notice(`You're on the ${coconutTeams[team]} team!`);
    });
    this.endsAt = now + rules.Seconds * 1000;
    for (const p of this.players()) p.send(new Writer(Out.MapClock).u8(2).i32(rules.Seconds));
  }
  /** Snowball's rules, from its field. */
  private get snow() {
    return this.channel.data.maps.get(SnowballField)?.Snowball;
  }
  /** Snowball: split the waiting room into two teams, each to the start of its lane. */
  private lineUp() {
    const rules = this.snow;
    if (!rules) return;
    for (const lane of this.lanes) Object.assign(lane, { step: 0, hits: 0, man: rules.ManHp, upAt: 0 });
    const players = this.players().filter((p) => !p.admin);
    players.forEach((p, i) => {
      const team = (i % 2) as 0 | 1;
      this.teams.set(p.c.id, team);
      p.warp(SnowballField, rules.Lanes[team]!.Portal);
      p.notice(
        `You're on the ${snowTeams[team]} team! Roll your snowball down the ${team ? 'upper' : 'lower'} lane.`,
      );
    });
  }
  /** Where a team's snowball stands. */
  private ballX(team: 0 | 1) {
    const rules = this.snow!;
    return rules.X0 + rules.Dx * this.lanes[team].step;
  }
  /** Snowball: a blow at the team's snowball ahead or the snowman behind. */
  private snowStrike(p: Player, left: boolean, reach: number) {
    const rules = this.snow;
    const team = this.teams.get(p.c.id);
    if (!rules || team === undefined || p.c.map !== SnowballField) return false;
    const at = p.body.position;
    if (Math.abs(at.y - rules.Lanes[team]!.Y) > 70) return false;
    const ahead = (x: number, size: number) => {
      const dx = (x - at.x) * (left ? -1 : 1);
      return dx > -size && dx <= reach + size;
    };
    const lane = this.lanes[team];
    const other = this.lanes[(1 - team) as 0 | 1];
    if (ahead(this.ballX(team), 81)) {
      if (!p.ready('snowball', SNOWBALL_COOLDOWN)) return false;
      // A fallen snowman in the other lane freezes their snowball, and theirs freezes ours.
      if (other.man <= 0) {
        p.notice('Your snowball is frozen until the snowman stands again!');
        return true;
      }
      if (++lane.hits < SNOWBALL_HITS) return true;
      lane.hits = 0;
      lane.step = Math.min(rules.XMax, lane.step + 1);
      const marker = rules.Sections.indexOf(lane.step);
      if (marker >= 0)
        this.tellTeam(
          (1 - team) as 0 | 1,
          `The ${snowTeams[team]} team's snowball has passed the ${['first', 'second', 'third'][marker]} marker!`,
        );
      if (lane.step >= rules.XMax) this.snowEnd(team);
      return true;
    }
    if (ahead(rules.X, 65) && lane.man > 0) {
      if (!p.ready('snowball', SNOWBALL_COOLDOWN)) return false;
      lane.man -= this.channel.random() < 0.03 ? rules.DamageManCritical : rules.DamageMan;
      if (lane.man <= 0) {
        lane.man = 0;
        lane.upAt = this.channel.now() + rules.ManWait;
        this.tellTeam(
          team,
          `Your snowman is down! The ${snowTeams[1 - team]} team's snowball is frozen.`,
        );
        this.tellTeam(
          (1 - team) as 0 | 1,
          'The other team knocked their snowman down: your snowball is frozen!',
        );
      }
      return true;
    }
    return false;
  }
  private tellTeam(team: 0 | 1, text: string) {
    for (const p of this.players()) if (this.teams.get(p.c.id) === team) p.notice(text);
  }
  /** Snowball: snowmen stand again after their wait, and time decides the race. */
  private snowTick(now: number) {
    const rules = this.snow;
    if (!rules) return;
    this.lanes.forEach((lane, team) => {
      if (lane.man > 0 || now < lane.upAt) return;
      lane.man = rules.ManHp;
      this.tellTeam(team as 0 | 1, 'Your snowman stands again.');
      this.tellTeam((1 - team) as 0 | 1, 'Your snowball can roll again!');
    });
    if (now < this.endsAt) return;
    const [a, b] = this.lanes.map((l) => l.step) as [number, number];
    this.snowEnd(a === b ? undefined : a > b ? 0 : 1);
  }
  /** Snowball's end: the winning team goes to the prizes, everyone else home. */
  private snowEnd(winner: 0 | 1 | undefined) {
    for (const p of this.players()) {
      const won = winner !== undefined && this.teams.get(p.c.id) === winner;
      if (this.teams.has(p.c.id))
        p.send(
          new Writer(Out.MapEffect).u8(3).string(won ? 'event/coconut/victory' : 'event/coconut/lose'),
        );
      if (won) this.win(p);
    }
    this.stop(
      winner === undefined
        ? 'The snowballs finished level: a draw!'
        : `The ${snowTeams[winner]} team's snowball wins the race!`,
    );
  }
  /** Snowball's lanes for the browser: each ball's place and its snowman's health. */
  snowballView(p: Player) {
    const rules = this.snow;
    if (this.kind !== 'snowball' || this.phase !== 'running' || p.c.map !== SnowballField || !rules)
      return undefined;
    const team = this.teams.get(p.c.id);
    return {
      ...(team !== undefined ? { team } : {}),
      names: snowTeams,
      max: rules.XMax,
      lanes: this.lanes.map((l, i) => ({
        y: rules.Lanes[i]!.Y,
        x: this.ballX(i as 0 | 1),
        step: l.step,
        manX: rules.X,
        // Only a fallen snowman reads 0.
        man: Math.ceil((l.man / rules.ManHp) * 100),
      })),
    };
  }
  /** A player's blow in Coconut Harvest or Snowball. */
  strike(p: Player, left: boolean, reach: number) {
    if (this.phase !== 'running') return false;
    if (this.kind === 'snowball') return this.snowStrike(p, left, reach);
    return this.nutStrike(p, left, reach);
  }
  /** Coconut Harvest: a player's blow, aimed at the nearest coconut in front of them. */
  private nutStrike(p: Player, left: boolean, reach: number) {
    if (this.kind !== 'coconut' || this.wrapAt) return false;
    const team = this.teams.get(p.c.id);
    if (team === undefined || p.c.map !== eventSpecs.coconut.entry || !p.ready('coconut', 400))
      return false;
    const at = p.body.position;
    let best: Nut | undefined;
    for (const n of this.nuts.values()) {
      if (n.state >= 2) continue;
      const dx = n.x - at.x;
      if ((left ? -dx : dx) < -30 || Math.abs(dx) > reach || Math.abs(n.y - at.y) > 120) continue;
      if (!best || Math.abs(dx) < Math.abs(best.x - at.x)) best = n;
    }
    if (!best) return false;
    const rules = this.channel.data.maps.get(eventSpecs.coconut.entry)!.Coconut!;
    best.hits++;
    best.state = 1;
    if (best.hits >= rules.Hits && best.fate !== 'stuck') {
      best.state = best.fate === 'fall' ? 2 : 3;
      if (best.fate === 'fall') this.scores[team]++;
    }
    return true;
  }
  /** Coconut Harvest: time, extra time on a draw, then the result and the way out. */
  private harvestTick(now: number) {
    const field = this.channel.fields.get(eventSpecs.coconut.entry);
    if (this.wrapAt) {
      if (now < this.wrapAt) return;
      const [a, b] = this.scores;
      const winner = a === b ? undefined : a > b ? 0 : 1;
      for (const p of this.players())
        if (winner !== undefined && this.teams.get(p.c.id) === winner) this.win(p);
      this.stop('Thanks for playing Coconut Harvest!');
      return;
    }
    if (now < this.endsAt) return;
    const rules = this.channel.data.maps.get(eventSpecs.coconut.entry)?.Coconut;
    if (this.scores[0] === this.scores[1] && !this.extended && rules) {
      this.extended = true;
      this.endsAt = now + rules.Extra * 1000;
      for (const p of this.players()) {
        p.notice(`A draw! ${rules.Extra / 60} more minutes to break the tie.`);
        p.send(new Writer(Out.MapClock).u8(2).i32(rules.Extra));
      }
      return;
    }
    // Show each player the result before they go.
    const [a, b] = this.scores;
    const winner = a === b ? undefined : a > b ? 0 : 1;
    for (const p of field?.players.values() ?? []) {
      const team = this.teams.get(p.c.id);
      const won = team !== undefined && team === winner;
      p.send(
        new Writer(Out.MapEffect).u8(3).string(won ? 'event/coconut/victory' : 'event/coconut/lose'),
      );
      p.send(new Writer(Out.MapEffect).u8(4).string(won ? 'Coconut/Victory' : 'Coconut/Failed'));
      p.notice(
        winner === undefined
          ? `It's a draw, ${a} to ${b}!`
          : `The ${coconutTeams[winner]} team wins, ${Math.max(a, b)} to ${Math.min(a, b)}!`,
      );
      p.flush();
    }
    this.wrapAt = now + 4000;
  }
  /** Coconut Harvest's score bar and every touched coconut, for the browser. */
  coconutView(p: Player) {
    if (this.kind !== 'coconut' || this.phase !== 'running' || p.c.map !== eventSpecs.coconut.entry)
      return undefined;
    const team = this.teams.get(p.c.id);
    return {
      ...(team !== undefined ? { team } : {}),
      scores: [...this.scores] as [number, number],
      /** [name, state, hits] for each coconut touched so far. */
      nuts: [...this.nuts.values()]
        .filter((n) => n.state)
        .map((n) => [n.name, n.state, n.hits] as const),
    };
  }
  /** Find the Jewel: a box broke. */
  reactor(field: Field, r: Reactor) {
    if (this.kind !== 'jewel' || this.phase !== 'running' || !this.spec!.maps.includes(field.id)) return;
    if (!/2202002\.img$/.test(r.spawn.kind.path)) return;
    if (this.channel.random() * SCROLL_CHANCE < 1)
      field.drop(0, 0, { x: r.spawn.x, y: r.spawn.y - 20 }, TreasureScroll, 1);
  }
  /** The OX Quiz's question card, for the browser. */
  quizView(p: Player) {
    if (this.kind !== 'ox' || this.phase !== 'running' || p.c.map !== eventSpecs.ox.entry)
      return undefined;
    const q = this.questions[this.asked];
    if (!q) return undefined;
    return {
      number: this.asked + 1,
      total: this.questions.length,
      text: q.text,
      /** Once time is up, the answer, shown before the next question. */
      ...(this.judged ? { answer: q.answer } : {}),
    };
  }
  /** OX: ask the next question, or end the quiz. */
  private next(now: number) {
    this.asked++;
    this.judged = false;
    const q = this.questions[this.asked];
    const left = this.players().filter((p) => !p.admin);
    if (!q || (this.asked > 0 && left.length <= 1)) {
      for (const p of left) this.win(p);
      this.stop('The quiz is over.');
      return;
    }
    this.answerAt = now + ANSWER_SECONDS * 1000;
    for (const p of this.players()) {
      p.notice(`Question ${this.asked + 1} of ${this.questions.length}: ${q.text}`);
      p.send(new Writer(Out.MapClock).u8(2).i32(ANSWER_SECONDS));
    }
  }
  /** OX: time's up on a question. Wrong answers go home, right ones earn EXP. */
  private judge(now: number) {
    const q = this.questions[this.asked]!;
    const right = this.channel.data.maps.get(eventSpecs.ox.entry)?.Zones?.[q.answer ? 'o' : 'x'];
    for (const p of this.players()) {
      const { x, y } = p.body.position;
      const inside = !!right && x >= right.X1 && x <= right.X2 && y >= right.Y1 && y <= right.Y2;
      if (p.admin) continue;
      if (inside) {
        p.notice(`Correct! The answer was ${q.answer ? 'O' : 'X'}.`);
        award(p, Math.round(200 * this.channel.world.ExperienceRate));
      } else {
        p.notice(`Sorry, the answer was ${q.answer ? 'O' : 'X'}. Thanks for playing!`);
        p.warp(EventGrounds.exit);
      }
      p.flush();
    }
    this.judged = true;
    this.answerAt = now + 3000;
  }
  /** Tell everyone in the event. */
  private tell(text: string) {
    for (const p of this.players()) p.notice(text);
  }
  /** Tell everyone on the channel. */
  private announce(text: string) {
    for (const p of this.channel.online.values()) {
      p.notice(text);
      p.flush();
    }
  }
}

function refuse(p: Player, why: string) {
  p.notice(why);
  return false;
}
const capital = (s: string) => s[0]!.toUpperCase() + s.slice(1);
const heldItem = (p: Player, id: number) =>
  p.c.items.reduce((n, i) => n + (i.id === id && i.slot > 0 ? i.quantity : 0), 0);

// ---- The OX Quiz's questions, built from the game's own data ----

/** Monsters most players have met, by id. */
const familiar = [
  100100, 100101, 130101, 120100, 1210102, 210100, 1210100, 1210101, 130100, 1110100, 2110200, 1120100,
  2130103, 2230102, 3210100, 2230101, 3230100, 3210800, 1140100, 2220100, 4230100, 3230200, 5130101,
  4130100, 5140000, 6130101, 4230102, 5120000, 3110100, 2100100,
];
/** Towns and their names, for where an NPC stands. */
const towns = [100000000, 101000000, 102000000, 103000000, 104000000, 200000000, 211000000, 220000000];

/** NPCs who are people, not Gachapon machines, signs or Maple TVs. */
const person = /^(?!.*(gachapon|\btv\b|board|sign|mailbox|statue|box|machine|ranking|\()).+$/i;

/** `count` true-or-false questions, mixed, each different. */
export function quiz(channel: Channel, count: number): Question[] {
  const { data, loot, random } = channel;
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)]!;
  const mobs = familiar.filter((id) => data.mobs.has(id) && /^[^()]+$/.test(data.names.Mobs[id] ?? ''));
  const name = (id: number) => data.names.Mobs[id]!;
  /** "A Snail", or "an Orange Mushroom" mid-sentence. */
  const article = (s: string, lower = false) => {
    const a = /^[AEIOU]/i.test(s) ? 'an ' : 'a ';
    return (lower ? a : a[0]!.toUpperCase() + a.slice(1)) + s;
  };
  const etc = (mob: number) =>
    (loot.get(mob) ?? [])
      .filter((r) => !r.quest && Math.floor(r.item / 10000) === 400 && data.names.Items[r.item])
      .map((r) => r.item);
  const townNpcs = towns
    .filter((t) => data.maps.has(t))
    .map((t) => ({
      town: t,
      npcs: data.maps
        .get(t)!
        .Npcs.map((n) => n.MapleId)
        .filter(
          (id) =>
            person.test(data.names.Npcs[id] ?? '') &&
            towns.filter((o) => data.maps.get(o)?.Npcs.some((n) => n.MapleId === id)).length === 1,
        ),
    }))
    .filter((t) => t.npcs.length);
  const townName = (t: number) =>
    (data.names.Maps[t] ?? '').replace(/^.* - /, '').replace(/^[^:]*: /, '');
  const makers: (() => Question | undefined)[] = [
    () => {
      const a = pick(mobs),
        b = pick(mobs);
      const la = data.mobs.get(a)!.Level,
        lb = data.mobs.get(b)!.Level;
      if (a === b || la === lb) return undefined;
      return {
        text: `${article(name(a))} is a higher level than ${article(name(b), true)}.`,
        answer: la > lb,
      };
    },
    () => {
      const a = pick(mobs),
        b = pick(mobs);
      const ha = data.mobs.get(a)!.MaxHealth,
        hb = data.mobs.get(b)!.MaxHealth;
      if (a === b || ha === hb) return undefined;
      return {
        text: `${article(name(a))} has more HP than ${article(name(b), true)}.`,
        answer: ha > hb,
      };
    },
    () => {
      const mob = pick(mobs);
      const own = etc(mob);
      const truth = random() < 0.5;
      const others = mobs
        .filter((m) => m !== mob)
        .flatMap(etc)
        .filter((i) => !own.includes(i));
      const item = truth
        ? own.length
          ? pick(own)
          : undefined
        : others.length
          ? pick(others)
          : undefined;
      if (!item) return undefined;
      return { text: `${article(name(mob))} can drop ${data.names.Items[item]}.`, answer: truth };
    },
    () => {
      if (townNpcs.length < 2) return undefined;
      const home = pick(townNpcs);
      const npc = pick(home.npcs);
      const truth = random() < 0.5;
      const town = truth ? home.town : pick(townNpcs.filter((t) => t !== home)).town;
      return { text: `${data.names.Npcs[npc]} can be found in ${townName(town)}.`, answer: truth };
    },
  ];
  const out: Question[] = [];
  for (let tries = 0; out.length < count && tries < count * 40; tries++) {
    const q = makers[tries % makers.length]!();
    if (q && !out.some((o) => o.text === q.text)) out.push(q);
  }
  return out;
}
