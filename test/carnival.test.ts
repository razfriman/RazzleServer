import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guardianFactor, cancels } from '../src/game/guardian.ts';
import { mobDamage, carnivalMiss } from '../src/game/mobai.ts';
import { rollLoot } from '../src/game/loot.ts';
import { point } from '../src/game/data.ts';
import {
  Carnival,
  answerChallenge,
  battleMap,
  room,
  carnivalExit,
  enterRoom,
  lobbyMap,
  mapleCoin,
  office,
  rooms,
} from '../src/game/carnival.ts';
import { carnivalExp, grade } from '../src/scripts/carnival.ts';
import { takeDrop } from '../src/game/economy.ts';
import { held } from '../src/scripts/exchange.ts';
import type { Player } from '../src/game/player.ts';
import type { ReactorKind } from '../src/game/reactors.ts';
import { converse, data, party, talk, world } from './world.ts';

/** A guardian that breaks on its second hit. */
const artifact: ReactorKind = {
  path: 'Reactor/9980000.img',
  states: [
    { hit: 1, end: false, hitFrames: true },
    { hit: 2, end: false, hitFrames: true },
    { end: true, hitFrames: true },
  ],
  actions: [],
};

/** Two parties of two, level 35, in Spiegelmann's office, on a clock the test moves. */
async function teams(t: Parameters<typeof world>[0], random = () => 0) {
  let now = 1_000_000;
  const w = await world(t, ':memory:', () => now, random);
  w.channel.reactorKind = () => artifact;
  const make = async (name: string) => {
    const p = await w.add(name);
    Object.assign(p.c, { level: 35, hp: 3000, maxHp: 3000, mp: 300, maxMp: 300 });
    p.warp(office);
    return p;
  };
  const red = [await make('Reddy'), await make('Rosa')];
  const blue = [await make('Bluey'), await make('Bart')];
  party(red[0]!, red[1]!);
  party(blue[0]!, blue[1]!);
  const advance = (ms: number) => w.channel.tick((now += ms));
  return { ...w, red, blue, advance, now: () => now };
}
/** Both parties into room 1: red waits, blue takes it on. */
function match(red: Player[], blue: Player[]) {
  assert.equal(enterRoom(red[0]!, 1), undefined);
  for (const q of red) assert.equal(q.c.map, lobbyMap(1));
  assert.equal(enterRoom(blue[0]!, 1), undefined);
  assert.equal(blue[0]!.c.map, office);
  talk(red[0]!, 2042001);
  converse(red[0]!);
  const run = red[0]!.instance;
  assert(run instanceof Carnival);
  return run;
}

test('The Carnival reads each battle field, its curses and its guardians from the client', () => {
  const rules = data.maps.get(980000101)!.Carnival!;
  assert.equal(rules.Mobs.length, 10);
  assert.deepEqual(rules.Mobs[0], { Id: 9300127, Cost: 7, Respawn: 1 });
  assert.equal(rules.MobSpots.length, 15);
  assert.equal(rules.Seconds, 610);
  assert.equal(rules.DeathCost, 10);
  assert.equal(rules.WinMap, 980000103);
  assert.equal(data.carnival.Curses[3]!.Skill, 123);
  assert.equal(data.carnival.Curses[3]!.Target, 1);
  assert.equal(data.carnival.Guardians[0]!.Skill, 150);
  assert.equal(data.mobs.get(9300136)!.CarnivalPoints, 6);
  assert.equal(data.items.get(2022158)!.CarnivalPoints, 2);
});

test('A party waits in its room, and the next party takes it on', async (t) => {
  const { red, blue } = await teams(t);
  assert.equal(enterRoom(red[0]!, 1), undefined);
  assert.equal(red[1]!.c.map, lobbyMap(1));
  // Only a party's leader can choose a room.
  assert.match(enterRoom(blue[1]!, 1) ?? '', /leader/);
  // Too few levels or members are turned away.
  blue[1]!.c.level = 60;
  assert.match(enterRoom(blue[0]!, 1) ?? '', /level 30 to 50/);
  blue[1]!.c.level = 35;
  assert.equal(enterRoom(blue[0]!, 1), undefined);
  assert.equal(blue[0]!.c.map, office);
  talk(red[0]!, 2042001);
  converse(red[0]!);
  assert(red[0]!.instance instanceof Carnival);
  // A room with a match on takes no one else.
  assert.match(enterRoom(red[0]!, 1) ?? '', /match is on|free/);
});

test('Match: kills and points items earn CP, and CP sends monsters, curses and guardians', async (t) => {
  const { red, blue, advance } = await teams(t);
  const run = match(red, blue);
  const [r0, r1] = red as [Player, Player];
  const [b0] = blue as [Player];
  assert.equal(r0.c.map, battleMap(1));
  assert.equal(b0.c.map, battleMap(1));
  assert.equal(r0.field, b0.field, 'both parties share the room’s field');
  const field = r0.field;
  assert(!field.players.has(-1));
  // A kill earns its monster's CP for the killer and their party.
  run.kill(r0, 9300136);
  assert.equal(run.score(r0).cp, 6);
  assert.equal(run.scores[0].total, 6);
  // A points item is used as it's picked up.
  const drop = field.drop(0, 0, r0.body.position, 2022159, 1)!;
  assert(drop);
  assert(takeDrop(r0, field.drops.get([...field.drops.keys()].at(-1)!)!));
  assert.equal(run.score(r0).cp, 9);
  assert.equal(held(r0, 2022159), 0);
  // Short of points, nothing is bought.
  assert.match(run.buy(r1, 0, 0) ?? '', /7 CP/);
  // Sending a Brown Teddy costs 7 and adds a spawn of red's on the field.
  const before = field.mobs.size;
  assert.equal(run.buy(r0, 0, 0), undefined);
  assert.equal(run.score(r0).cp, 2);
  assert.equal(run.sent[0].size, 1);
  assert.equal(field.mobs.size, before + 1);
  // A stun lands on one of blue, for certain.
  run.earn(r0, 40);
  const stun = run.rules.Curses.indexOf(3);
  assert.equal(run.buy(r0, 1, stun), undefined);
  assert(blue.some((q) => q.ailing(123)));
  delete r0.channel.reactorKind; // Older extracts have no guardian templates.
  // A guardian stands until the other party breaks it; red can't strike its own.
  run.earn(r0, 40);
  assert.equal(run.buy(r0, 2, 0), undefined);
  assert.equal(run.guardians.size, 1);
  const [oid] = [...run.guardians.keys()];
  const guardian = field.reactors.list.get(oid!)!;
  const red00 = run.score(r0).cp;
  r0.body.position = { x: guardian.spawn.x, y: guardian.spawn.y };
  assert.equal(field.reactors.strike(r0, false, 200), false);
  // Red's monsters are stronger while it stands.
  advance(100);
  const teddy = [...field.mobs.values()].find((m) => run.sent[0].has(m.spawn))!;
  const strengthened = mobDamage(b0, teddy, 100, false);
  b0.body.position = { x: guardian.spawn.x, y: guardian.spawn.y };
  for (let i = 0; i < 2; i++) {
    advance(500);
    const g = field.reactors.list.get(oid!);
    assert(
      field.reactors.strike(b0, false, 200),
      `strike ${i} ${JSON.stringify({ state: g?.state, ready: g?.readyAt, reset: g?.resetAt, at: b0.body.position, g: g && [g.spawn.x, g.spawn.y] })}`,
    );
  }
  assert.equal(run.guardians.size, 0);
  assert.equal(field.reactors.list.has(oid!), false);
  assert.equal(strengthened - mobDamage(b0, teddy, 100, false), 34);
  assert.equal(run.score(r0).cp, red00);
});

test('Falling costs 10 CP, and the resurrection room leads back to the team’s side', async (t) => {
  const { red, blue, advance } = await teams(t);
  const run = match(red, blue);
  const [r0] = red as [Player];
  run.earn(r0, 25);
  r0.c.hp = 0;
  advance(100);
  assert.equal(run.score(r0).cp, 15);
  // Asking to revive takes them to the resurrection room, in the match.
  r0.act(() => r0.revive(), 'nothing');
  assert.equal(r0.c.map, battleMap(1) + 1);
  assert.equal(r0.instance, run);
  const portal = r0.field.info.Portals.find((p) => p.Script === 'MCrevive1')!;
  r0.body.position = point(portal.Position);
  r0.act(() => r0.enterPortal(portal.Label), 'nothing');
  assert.equal(r0.c.map, battleMap(1));
  const side = r0.field.info.Portals.find((p) => p.Label === 'red_revive')!;
  assert.deepEqual(r0.body.position, point(side.Position));
});

test('At the end the party with more CP wins, and Spiegelmann grades each member', async (t) => {
  const { red, blue, advance } = await teams(t);
  const run = match(red, blue);
  const [r0] = red as [Player];
  run.earn(r0, 120);
  run.earn(blue[0]!, 30);
  advance(611_000);
  assert.equal(run.winner, 0);
  assert.equal(r0.field.mobs.size, 0);
  advance(13_000);
  assert.equal(r0.instance, undefined);
  assert.equal(r0.c.map, 980000103);
  assert.equal(blue[0]!.c.map, 980000104);
  assert.equal(rooms(r0.channel).has(1), false);
  // A grade of B: 120 CP.
  assert.equal(grade(120), 1);
  const exp = r0.c.exp,
    level = r0.c.level;
  talk(r0, 2042002);
  converse(r0);
  assert(r0.c.exp !== exp || r0.c.level > level);
  assert.equal(r0.c.map, carnivalExit);
  assert.equal(r0.c.flags.mcResult, undefined);
  assert.equal(carnivalExp.win[1], 25500);
});

test('A draw plays on; a party that leaves ends the match for everyone', async (t) => {
  const { red, blue, advance } = await teams(t);
  const run = match(red, blue);
  advance(611_000);
  assert.equal(run.winner, undefined);
  assert(run.seconds > 100);
  for (const q of blue) q.leaveInstance();
  assert.equal(run.active, false);
  for (const q of [...red, ...blue]) {
    assert.equal(q.instance, undefined);
    assert.equal(q.c.map, carnivalExit);
  }
});

test('Spiegelmann trades Maple Coins for prizes, and sends players back where they came from', async (t) => {
  const { red } = await teams(t);
  const [p] = red as [Player];
  p.warp(103000000);
  talk(p, 2042002);
  converse(p, /^Go to/);
  assert.equal(p.c.map, office);
  assert(p.give(mapleCoin, 10));
  p.warp(103000000);
  talk(p, 2042002);
  converse(p, /^Trade|^Warrior/);
  // The first warrior prize, for 7 coins.
  assert.equal(held(p, 1302004), 1);
  assert.equal(held(p, mapleCoin), 3);
  // From the exit hall, back to town.
  p.warp(carnivalExit);
  talk(p, 2042002);
  converse(p);
  assert.equal(p.c.map, 103000000);
});

test('Only the waiting leader can accept a current challenge from an intact party', async (t) => {
  const { red, blue, advance } = await teams(t);
  const a = red[0]!,
    b = blue[0]!;
  enterRoom(a, 1);
  function challenge() {
    assert.equal(enterRoom(b, 1), undefined);
    const pending = room(a, 1);
    assert(pending && !(pending instanceof Carnival) && pending.challenge);
    return pending.challenge;
  }
  const first = challenge();
  assert.match(answerChallenge(red[1]!, 1, first, true)!, /no longer/);
  assert.equal(answerChallenge(a, 1, first, false), undefined);
  const second = challenge();
  advance(60001);
  assert.match(answerChallenge(a, 1, second, true)!, /no longer/);
  const third = challenge();
  blue[1]!.warp(carnivalExit);
  assert.match(answerChallenge(a, 1, third, true)!, /together/);
  assert.equal(a.c.map, lobbyMap(1));
  assert.equal(b.c.map, office);
});

test('Score gaps rebalance consumable and coin drops without changing meso odds', async (t) => {
  const { red, blue, advance } = await teams(t);
  const run = match(red, blue);
  const a = red[0]!,
    b = blue[0]!;
  run.earn(a, 19);
  assert.equal(run.dropRate(a), undefined);
  run.earn(a, 1);
  assert(run.dropRate(a)!(mapleCoin) > 1);
  run.earn(a, 60);
  const leading = run.dropRate(a)!,
    trailing = run.dropRate(b)!;
  assert.equal(leading(0), 1);
  assert.equal(trailing(2022157), 2);
  assert(trailing(2022164) > 1 && leading(2022164) < 1);
  assert(trailing(2022174) > 1 && leading(2022174) < 1);
  const table = new Map([
    [9300127, [2022157, mapleCoin].map((item) => ({ item, denominator: 5, min: 1, max: 1 }))],
  ]);
  const roll = (rate: typeof leading) =>
    rollLoot(table, 9300127, 1, 1, () => 0.3, undefined, rate).map((r) => r.item);
  assert.deepEqual(roll(leading), [mapleCoin]);
  assert.deepEqual(roll(trailing), [2022157]);
  advance(551000);
  assert(run.dropRate(b)!(2022157) > 2);
});

test('Guardian effects follow sent spawns through respawn, stack independently and never leak to rivals', async (t) => {
  let dice = 0;
  const { red, blue, now } = await teams(t, () => dice);
  const run = match(red, blue);
  const a = red[0]!,
    b = blue[0]!,
    field = a.field;
  run.earn(a, 500);
  run.earn(b, 500);
  assert.equal(run.buy(a, 0, 0), undefined);
  assert.equal(run.buy(b, 0, 0), undefined);
  const teddy = [...field.mobs.values()].find((m) => run.sent[0].has(m.spawn))!;
  const rival = [...field.mobs.values()].find((m) => run.sent[1].has(m.spawn))!;
  Object.assign(b.c, { dex: 100, luk: 100 });
  dice = 0.55;
  assert(carnivalMiss(b, teddy));
  for (let kind = 1; kind <= 8; kind++) assert.equal(run.buy(a, 2, kind), undefined);
  assert(!carnivalMiss(b, teddy));
  assert(carnivalMiss(b, rival));
  assert.equal(guardianFactor(teddy, 155), 1.3);
  assert.equal(guardianFactor(teddy, 156), 1.5);
  assert.equal(guardianFactor(rival, 156), 1);
  assert.equal(guardianFactor(teddy, 151), 1.5);
  assert.equal(guardianFactor(teddy, 153), 1.5);
  assert(mobDamage(b, teddy, 100, true) > mobDamage(b, rival, 100, true));
  assert.equal(mobDamage(b, teddy, 100, false), mobDamage(b, rival, 100, false));
  field.kill(teddy);
  const replacement = field.spawn(teddy.spawn)!;
  assert(cancels(replacement, true, now()) && cancels(replacement, false, now()));
  const [oid] = [...run.guardians].find(([, g]) => g.kind === 7)!;
  run.reactor(b, field, field.reactors.list.get(oid)!);
  assert(cancels(replacement, true, now()) && !cancels(replacement, false, now()));
});

test('Personal potions act on pickup and party cures lift only the specified ailments', async (t) => {
  const { red, blue } = await teams(t);
  const run = match(red, blue);
  const a = red[0]!,
    b = blue[0]!;
  a.c.hp = 30;
  const drop = a.field.drop(0, 0, a.body.position, 2022174, 1)!;
  assert(drop);
  assert(takeDrop(a, [...a.field.drops.values()].at(-1)!));
  assert.equal(a.c.hp, 330);
  assert.equal(held(a, 2022174), 0);
  assert(run.picked(b, 2022165));
  assert(red.every((q) => q.ailing(120)));
  assert(run.picked(a, 2022178));
  assert(!a.ailing(120) && red[1]!.ailing(120));
  assert(run.picked(a, 2022163));
  assert(red.every((q) => !q.ailing(120)));
});
