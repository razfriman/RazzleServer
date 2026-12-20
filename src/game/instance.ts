import { guildRules } from './guilds.ts';
import { Field } from './field.ts';
import { Writer } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';
import type { Player } from './player.ts';
import type { Point } from '../protocol/packet.ts';
import type { Portal } from './data.ts';
import type { Reactor } from './reactors.ts';
import { award } from './combat.ts';

const first = 103000800;
export const privateMap = (map: number) => map >= first && map <= first + 5;
// Rope x positions, cat platforms and barrel centers from the supplied Kerning
// script. Test the nearest occupied region, never a client-supplied stage result.
const puzzles = [
  [[-753], [-719], [-584], [-481]],
  [
    [675, -135],
    [855, -75],
    [1030, -135],
    [942, -195],
    [764, -195],
  ],
  [
    [930, -234],
    [895, -182],
    [965, -182],
    [860, -130],
    [928, -130],
    [997, -130],
  ],
] as const;
function position(stage: number, point: Point) {
  return puzzles[stage - 1]!.findIndex((zone) =>
    zone.length === 1
      ? Math.abs(zone[0] - point.x) < 9 && point.y < 80
      : Math.abs(zone[0] - point.x) < (stage === 2 ? 66 : 18) && Math.abs(zone[1] - point.y) < 20,
  );
}
export interface Instance {
  tick(now: number): void;
  cancel(): void;
  kill(p: Player, mob: number): void;
  /** Take a portal inside the instance; true when it moved the player. */
  portal?(p: Player, portal: Portal): boolean;
  /** Move a member to one of the instance's own maps, as an administrator's warp; false when it has no such map. */
  enter?(p: Player, map: number, portal?: number | string): boolean;
  /** One member leaves, by dying, quitting or logging off; the whole run ends when absent. */
  leave?(p: Player): void;
  /** A player dropped an item in one of the instance's maps; true when the instance took it. */
  dropped?(p: Player, field: Field, item: number, at: Point): boolean;
  /** A reactor in one of the instance's maps reached its last state. */
  reactor?(p: Player, field: Field, r: Reactor): void;
  /** Whether players may strike a reactor that has no hit of its own, such as a puzzle statue. */
  hittable?(field: Field, r: Reactor): boolean;
  /** A player struck a reactor in one of the instance's maps. */
  hit?(p: Player, field: Field, r: Reactor): void;
  /** Whether this player may not strike this reactor, as a team's own guardian. */
  shielded?(p: Player, field: Field, r: Reactor): boolean;
  /** A dead member asks to come back; true when the instance placed them. */
  revive?(p: Player): boolean;
  /** A member picked up an item used as it's picked up; true when the instance used it. */
  picked?(p: Player, item: number): boolean;
}

export class Kerning implements Instance {
  private field!: Field;
  private stage = 0;
  private deadline: number;
  private coupons = new Map<number, number>();
  private passed = new Set<number>();
  private solution: number[] = [];
  private players: Player[];
  private leader: Player;
  private active = true;
  static start(p: Player) {
    const party = p.social.party(p);
    const group = p.social.nearby(p);
    if (
      !party ||
      party.leader !== p.c.id ||
      party.members.size !== 4 ||
      group.length !== 4 ||
      p.c.map !== 103000000 ||
      group.some(
        (q) => q.instance || q.inTransit || q.c.level < 21 || q.c.level > 30 || (q !== p && q.busy),
      )
    )
      return false;
    const run = new Kerning(p, group);
    p.channel.instances.add(run);
    run.next();
    return true;
  }
  private constructor(leader: Player, players: Player[]) {
    this.players = players;
    this.leader = leader;
    this.deadline = leader.channel.now() + 1800000;
  }
  private next() {
    const channel = this.leader.channel;
    const map = first + this.stage;
    this.field = new Field(channel, channel.data.maps.get(map)!, map);
    if (this.stage > 0 && this.stage < 4) {
      const positions = puzzles[this.stage - 1]!.map((_, i) => i);
      while (positions.length > 3) positions.splice(Math.floor(channel.random() * positions.length), 1);
      this.solution = positions;
    }
    if (this.stage === 5) this.deadline = channel.now() + 60000;
    for (const p of this.players) {
      p.instance = this;
      p.warp(map, undefined, false, this.field);
      p.send(
        new Writer(Out.MapClock)
          .u8(2)
          .i32(Math.max(0, Math.ceil((this.deadline - channel.now()) / 1000))),
      );
      p.notice(
        this.stage === 0
          ? 'Talk to Cloto. Each member except the leader needs three Ligator coupons.'
          : this.stage === 5
            ? 'Bonus minute! Nella can take you home.'
            : 'Talk to Cloto to check the stage.',
      );
      p.flush();
    }
  }
  kill(p: Player, mob: number) {
    if (!this.stage && mob === 9300001 && p !== this.leader && !this.passed.has(p.c.id)) {
      const n = Math.min(3, (this.coupons.get(p.c.id) ?? 0) + 1);
      this.coupons.set(p.c.id, n);
      p.notice('Ligator coupons ' + n + '/3');
    }
    if (this.stage === 4) this.field.waiting.clear();
  }
  check(p: Player) {
    if (!this.active || p.field !== this.field || this.stage === 5) return;
    if (p !== this.leader) {
      if (this.stage === 0 && (this.coupons.get(p.c.id) ?? 0) >= 3) {
        this.passed.add(p.c.id);
        return 'Your pass is with the leader.';
      }
      return this.stage === 0
        ? 'Defeat three Ligators, then return.'
        : 'Your leader checks the solution. Stand on a different spot from each teammate.';
    }
    if (this.stage === 0 && this.passed.size < 3)
      return 'Collect three passes. Have each teammate bring three coupons to Cloto.';
    if (this.stage === 4 && this.field.mobs.size) return 'Defeat King Slime and the remaining monsters.';
    if (this.stage > 0 && this.stage < 4) {
      const slots = this.players
        .filter((q) => q !== p)
        .map((q) => position(this.stage, q.body.position));
      if (!this.solution.every((i) => slots.includes(i))) {
        this.field.broadcast(new Writer(Out.MapEffect).u8(3).string('quest/party/wrong_kor'));
        return (
          'Have your three teammates try another combination on the ' +
          ['', 'ropes', 'cat platforms', 'barrels'][this.stage] +
          '.'
        );
      }
    }
    this.field.broadcast(new Writer(Out.MapEffect).u8(3).string('quest/party/clear'));
    this.field.broadcast(new Writer(Out.MapEffect).u8(4).string('Party1/Clear'));
    for (const q of this.players) {
      award(q, [100, 200, 400, 800, 1500][this.stage]!);
      if (this.stage === 4) {
        q.c.flags.kerning = (q.c.flags.kerning ?? 0) + 1;
        if (!q.give(2000002, 10)) q.money(1500);
      }
    }
    // Each member who clears it earns their guild points.
    if (this.stage === 4)
      this.leader.social.guilds.credit(
        this.players,
        guildRules.partyQuestPoints,
        'the Kerning party quest',
      );
    this.stage++;
    this.next();
  }
  tick(now: number) {
    if (now >= this.deadline) return this.cancel();
    this.field.tick(now);
  }
  cancel() {
    if (!this.active) return;
    this.active = false;
    this.leader.channel.instances.delete(this);
    for (const p of this.players) {
      p.instance = undefined;
      p.warp(103000890);
      p.flush();
    }
  }
}

// Advancement trials use separate fields even when several players take the
// same test simultaneously. Only the instructor can credit completion.
export class Trial implements Instance {
  private player: Player;
  private field: Field;
  private deadline: number;
  private home: number;
  private count = 0;
  private target: number;
  private key: string;
  constructor(p: Player, third: boolean) {
    this.player = p;
    this.home = p.c.map;
    const family = Math.floor(p.c.job / 100);
    const map = (third ? 108010001 : 108000000) + [0, 300, 200, 100, 400][family]!;
    this.field = new Field(p.channel, p.data.maps.get(map)!, map);
    this.deadline = p.channel.now() + 900000;
    this.target = third ? 1 : 30;
    this.key = third ? 'thirdTrial' : 'secondTrial';
    p.instance = this;
    p.channel.instances.add(this);
    p.warp(map, undefined, false, this.field);
    p.send(new Writer(Out.MapClock).u8(2).i32(900));
    p.notice('Defeat ' + this.target + ' enemies and return to the instructor.');
  }
  kill(p: Player) {
    if (p !== this.player) return;
    this.count++;
    if (this.count <= this.target) p.notice('Trial progress ' + this.count + '/' + this.target);
  }
  finish() {
    if (this.count < this.target) return false;
    this.player.c.flags[this.key] = 1;
    this.cancel();
    return true;
  }
  tick(now: number) {
    if (now >= this.deadline) this.cancel();
    else this.field.tick(now);
  }
  cancel() {
    const p = this.player;
    if (p.instance !== this) return;
    p.channel.instances.delete(this);
    p.instance = undefined;
    p.warp(this.home);
    p.flush();
  }
}
