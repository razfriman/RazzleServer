// Omok and Match Cards: two-player rooms a player opens with a game set, as
// the client's minigames are played. The owner opens the room, a visitor sits
// down and says they are ready, and the owner starts. Each finished game counts
// toward both players' win, tie and loss records.
import type { Player } from './player.ts';

export type GameKind = 'omok' | 'cards';
/** Omok sets, with the two pieces each one plays with: the owner's first. */
export const omokSets: Record<number, [number, number]> = {
  4080000: [4030000, 4030001],
  4080001: [4030000, 4030010],
  4080002: [4030000, 4030011],
  4080003: [4030010, 4030001],
  4080004: [4030011, 4030010],
  4080005: [4030011, 4030001],
};
export const matchCards = 4080100;
export const gameSets = [...Object.keys(omokSets).map(Number), matchCards];
/** Omok is played on a 15 by 15 board. */
export const omokSize = 15;
/** Match Cards are dealt as 12, 20 or 30 cards. */
export const cardCounts = [12, 20, 30] as const;
/** A missed pair stays face up this long before it turns back. */
const peek = 1200;
const spacing = 130;

type Seat = 0 | 1;
interface Result {
  /** The seat that won, or none for a tie. */
  winner?: Seat;
  why: 'five' | 'pairs' | 'gave up' | 'left' | 'tie';
}

export const kindOf = (set: number): GameKind | undefined =>
  set === matchCards ? 'cards' : set in omokSets ? 'omok' : undefined;

/** Why a player may not open a game room here, or nothing when they may. */
export function roomRefusal(p: Player, set: number) {
  const info = p.field.info;
  if (!kindOf(set)) return 'That is not a game set.';
  if (!p.c.items.some((i) => i.id === set && i.slot > 0)) return 'You need that game set.';
  if (!info.IsTown && !info.IsPersonalShop)
    return 'Game rooms can only be opened in towns and the Free Market.';
  if (p.busy) return 'Finish what you are doing first.';
  const at = p.body.position;
  const near = (x: number, y: number) => Math.abs(x - at.x) < spacing && Math.abs(y - at.y) < 100;
  for (const other of [...p.field.stalls.values(), ...p.field.games.values()]) {
    const o = other.owner.body.position;
    if (near(o.x, o.y)) return 'Too close to another stall or game. Move a little further away.';
  }
  for (const portal of info.Portals)
    if (portal.Label !== 'sp' && portal.Type && near(portal.Position?.X ?? 0, portal.Position?.Y ?? 0))
      return 'Too close to a portal. Move a little further away.';
}

/** A player's record in one game: wins, ties and losses. */
export function record(p: Player, kind: GameKind) {
  const f = p.c.flags;
  return {
    wins: f[kind + '.wins'] ?? 0,
    ties: f[kind + '.ties'] ?? 0,
    losses: f[kind + '.losses'] ?? 0,
  };
}

export class MiniGame {
  readonly kind: GameKind;
  readonly owner: Player;
  visitor?: Player;
  readonly title: string;
  readonly set: number;
  /** Cards in the next deal, for Match Cards. */
  count: (typeof cardCounts)[number] = 20;
  private ready = false;
  playing = false;
  /** Whose move it is. */
  private turn: Seat = 0;
  /** Who moves first next game: the owner at first, then the last loser. */
  private first: Seat = 0;
  /** Omok: 0 for empty, else 1 + the seat that placed there. */
  private board: number[] = [];
  private last?: number;
  /** Match Cards: each card's pair, who matched it (-1 if no one), the card turned this move, and a missed pair still showing. */
  private faces: number[] = [];
  private matched: number[] = [];
  private flipped?: number;
  private missed?: { cards: [number, number]; until: number };
  private scores: [number, number] = [0, 0];
  private tieOffer?: Seat;
  private result?: Result;
  private chat: string[] = [];

  constructor(owner: Player, set: number, title: string) {
    this.kind = kindOf(set)!;
    this.owner = owner;
    this.set = set;
    this.title = title;
    owner.game = this;
    owner.field.games.set(owner.c.id, this);
  }
  private seat(p: Player): Seat | undefined {
    return p === this.owner ? 0 : p === this.visitor ? 1 : undefined;
  }
  private player(seat: Seat) {
    return seat === 0 ? this.owner : this.visitor;
  }
  private note(line: string) {
    this.chat = [...this.chat, line].slice(-30);
  }
  say(p: Player, text: string) {
    if (this.seat(p) === undefined || !text.trim()) return;
    this.note(p.c.name + ' : ' + text.trim().slice(0, 100));
  }
  join(p: Player) {
    if (this.visitor) return 'That room is full.';
    if (p.busy) return 'Finish what you are doing first.';
    if (p.field !== this.owner.field) return 'That room has closed.';
    this.visitor = p;
    this.ready = false;
    p.game = this;
    this.note(p.c.name + ' sat down.');
  }
  leave(p: Player) {
    const seat = this.seat(p);
    if (seat === undefined) return;
    if (this.playing) this.finish({ winner: (1 - seat) as Seat, why: 'left' });
    if (seat === 0) {
      this.owner.field.games.delete(this.owner.c.id);
      this.owner.game = undefined;
      if (this.visitor) {
        this.visitor.game = undefined;
        this.visitor.notice(this.owner.c.name + ' closed the game room.');
        this.visitor = undefined;
      }
    } else {
      p.game = undefined;
      this.visitor = undefined;
      this.ready = false;
      this.note(p.c.name + ' left.');
    }
  }
  kick(p: Player) {
    if (p !== this.owner || !this.visitor || this.playing) return;
    const out = this.visitor;
    this.leave(out);
    out.notice('You were asked to leave the game room.');
  }
  setReady(p: Player, ready: boolean) {
    if (p === this.visitor && !this.playing) this.ready = ready;
  }
  setCount(p: Player, count: number) {
    if (p !== this.owner || this.playing || !cardCounts.includes(count as never)) return;
    this.count = count as (typeof cardCounts)[number];
  }
  start(p: Player) {
    if (p !== this.owner || this.playing || !this.visitor || !this.ready) return;
    this.playing = true;
    this.result = undefined;
    this.tieOffer = undefined;
    this.turn = this.first;
    this.last = undefined;
    if (this.kind === 'omok') this.board = Array<number>(omokSize * omokSize).fill(0);
    else {
      const pairs = this.count / 2;
      const deck = Array.from({ length: this.count }, (_, i) => i % pairs);
      for (let i = deck.length - 1; i > 0; i--) {
        const j = Math.floor(p.channel.random() * (i + 1));
        [deck[i], deck[j]] = [deck[j]!, deck[i]!];
      }
      this.faces = deck;
      this.matched = deck.map(() => -1);
      this.flipped = undefined;
      this.missed = undefined;
      this.scores = [0, 0];
    }
    this.note('The game began.');
  }
  /** Place a piece, or turn a card. */
  move(p: Player, index: number, now = p.channel.now()) {
    const seat = this.seat(p);
    if (!this.playing || seat !== this.turn || !Number.isInteger(index)) return;
    this.tieOffer = undefined;
    if (this.kind === 'omok') {
      if (index < 0 || index >= this.board.length || this.board[index]) return;
      this.board[index] = seat + 1;
      this.last = index;
      if (this.five(index)) return this.finish({ winner: seat, why: 'five' });
      if (this.board.every(Boolean)) return this.finish({ why: 'tie' });
      this.turn = (1 - seat) as Seat;
      return;
    }
    if (index < 0 || index >= this.faces.length || this.matched[index]! >= 0 || index === this.flipped)
      return;
    this.missed = undefined;
    if (this.flipped === undefined) {
      this.flipped = index;
      return;
    }
    const first = this.flipped;
    this.flipped = undefined;
    this.last = index;
    if (this.faces[first] === this.faces[index]) {
      this.matched[first] = this.matched[index] = seat;
      this.scores[seat]++;
      if (this.matched.every((m) => m >= 0)) {
        const [a, b] = this.scores;
        return this.finish(a === b ? { why: 'tie' } : { winner: a > b ? 0 : 1, why: 'pairs' });
      }
      // A match earns another turn.
      return;
    }
    this.missed = { cards: [first, index], until: now + peek };
    this.turn = (1 - seat) as Seat;
  }
  giveUp(p: Player) {
    const seat = this.seat(p);
    if (this.playing && seat !== undefined) this.finish({ winner: (1 - seat) as Seat, why: 'gave up' });
  }
  /** Offer a tie, or answer the other player's offer. */
  tie(p: Player, answer?: boolean) {
    const seat = this.seat(p);
    if (!this.playing || seat === undefined) return;
    if (answer === undefined) {
      if (this.tieOffer === undefined) this.tieOffer = seat;
      return;
    }
    if (this.tieOffer === undefined || this.tieOffer === seat) return;
    if (answer) this.finish({ why: 'tie' });
    else {
      this.tieOffer = undefined;
      this.note(p.c.name + ' would rather play on.');
    }
  }
  private five(index: number) {
    const n = omokSize,
      x0 = index % n,
      y0 = Math.floor(index / n),
      mine = this.board[index];
    for (const [dx, dy] of [
      [1, 0],
      [0, 1],
      [1, 1],
      [1, -1],
    ] as const) {
      let run = 1;
      for (const sign of [1, -1]) {
        let x = x0 + dx * sign,
          y = y0 + dy * sign;
        while (x >= 0 && y >= 0 && x < n && y < n && this.board[y * n + x] === mine) {
          run++;
          x += dx * sign;
          y += dy * sign;
        }
      }
      if (run >= 5) return true;
    }
    return false;
  }
  private finish(result: Result) {
    this.playing = false;
    this.ready = false;
    this.tieOffer = undefined;
    this.result = result;
    const players = [this.owner, this.visitor] as const;
    for (const [seat, q] of players.entries()) {
      if (!q) continue;
      const key =
        this.kind +
        (result.winner === undefined ? '.ties' : result.winner === seat ? '.wins' : '.losses');
      q.c.flags[key] = (q.c.flags[key] ?? 0) + 1;
      q.dirty = true;
    }
    if (result.winner !== undefined) this.first = (1 - result.winner) as Seat;
    const winner = result.winner === undefined ? undefined : this.player(result.winner);
    this.note(
      winner
        ? `${winner.c.name} won` +
            (result.why === 'gave up'
              ? ' when the other player gave up.'
              : result.why === 'left'
                ? ' when the other player left.'
                : '!')
        : 'The game was a tie.',
    );
  }
  /** What one of the two players sees. */
  view(p: Player, now = p.channel.now()) {
    const seat = this.seat(p) ?? 1;
    const side = (q?: Player, ready = false) => q && { name: q.c.name, ready, ...record(q, this.kind) };
    const missed: number[] = this.missed && this.missed.until > now ? this.missed.cards : [];
    return {
      kind: this.kind,
      title: this.title,
      set: this.set,
      mine: seat === 0,
      owner: side(this.owner, true)!,
      ...(this.visitor && { visitor: side(this.visitor, this.ready) }),
      playing: this.playing,
      yourTurn: this.playing && this.turn === seat,
      seat,
      ...(this.kind === 'omok'
        ? {
            omok: {
              board: this.board.length ? this.board : Array<number>(omokSize * omokSize).fill(0),
              pieces: omokSets[this.set]!,
              ...(this.last !== undefined && { last: this.last }),
            },
          }
        : {
            cards: {
              count: this.count,
              // Face down cards show as -1.
              faces: this.faces.map((face, i) =>
                this.matched[i]! >= 0 || i === this.flipped || missed.includes(i) ? face : -1,
              ),
              matched: this.matched,
              scores: this.scores,
            },
          }),
      ...(this.tieOffer !== undefined && {
        tieOffer: this.tieOffer === seat ? ('mine' as const) : ('theirs' as const),
      }),
      ...(this.result && {
        result:
          this.result.winner === undefined
            ? ('tie' as const)
            : this.result.winner === seat
              ? ('won' as const)
              : ('lost' as const),
      }),
      chat: this.chat,
    };
  }
  /** Whether a missed pair is still face up, so the view changes when it turns back. */
  get peeking() {
    return !!this.missed && this.missed.until > this.owner.channel.now();
  }
}
