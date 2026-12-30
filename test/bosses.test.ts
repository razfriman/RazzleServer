import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CaveOfLife,
  Clocktower,
  clocktowerGate,
  horntailBattle,
  kerobensWatch,
  papulatusRoom,
} from '../src/game/bosses.ts';
import { damageMob, horntail, shielded } from '../src/game/combat.ts';
import { PartyQuest } from '../src/game/partyquest.ts';
import { Effect } from '../src/game/buffs.ts';
import { finishQuest } from '../src/game/questbook.ts';
import { reactorOutcomes } from '../src/game/reactorscripts.ts';
import type { ReactorSpawn } from '../src/game/reactors.ts';
import type { Player } from '../src/game/player.ts';
import { Trials, trialGrounds } from '../src/game/trialgrounds.ts';
import { exchange, held } from '../src/scripts/exchange.ts';
import { takeDrop, dropItem } from '../src/game/economy.ts';
import { converse, data, party, talk, world } from './world.ts';

async function hero(t: Parameters<typeof world>[0], name: string) {
  const clock = { now: 1_000_000 };
  const w = await world(
    t,
    ':memory:',
    () => clock.now,
    () => 0,
  );
  const p = await w.add(name);
  Object.assign(p.c, { level: 120, hp: 30000, maxHp: 30000, mp: 3000, maxMp: 3000 });
  return { ...w, p, clock };
}
// The two reactors as v55's data places them (the test world has no client art).
const crack: ReactorSpawn = {
  kind: {
    path: 'Reactor/2201004.img',
    states: [
      {
        end: false,
        hitFrames: true,
        item: { id: 4031179, count: 1, lt: { x: 53, y: -119 }, rb: { x: 61, y: -84 }, next: 1 },
      },
      { end: false, hitFrames: false },
    ],
    actions: reactorOutcomes[2201004]!.map((o) => ({ ...o, state: 1 })),
  },
  x: -181,
  y: -439,
  flip: false,
  layer: 0,
  name: 'boss',
} as ReactorSpawn;
const crystal: ReactorSpawn = {
  kind: {
    path: 'Reactor/2401000.img',
    states: [
      ...[1, 2, 3, 4, 5, 6].map((hit) => ({ end: false, hitFrames: hit === 1 || hit === 6, hit })),
      { end: false, hitFrames: false },
    ],
    actions: reactorOutcomes[2401000]!.map((o) => ({ ...o, state: 6 })),
  },
  x: 598,
  y: -91,
  flip: false,
  layer: 0,
  name: 'boss',
} as ReactorSpawn;
async function bossWorld(t: Parameters<typeof world>[0], name: string) {
  const w = await hero(t, name);
  w.channel.reactors = (map) =>
    map === Clocktower.origin ? [crack] : map === CaveOfLife.lair ? [crystal] : [];
  return w;
}
const mobs = (p: Player) => [...p.field.mobs.values()];
const find = (p: Player, id: number) => mobs(p).find((m) => m.spawn.MapleId === id);
/** Strike the monster down in one blow. */
const slay = (p: Player, id: number) => {
  const m = find(p, id);
  assert(m, `monster ${id} is here`);
  damageMob(p, m, m.hp);
};

test('Papulatus: a Ludibrium Medal opens the gate, and the crack calls him through three forms', async (t) => {
  const { p, clock } = await bossWorld(t, 'Clockwork');
  assert(p.warp(Clocktower.deep));
  // No medal, no way in.
  assert.equal(clocktowerGate(p), false);
  assert.equal(p.instance, undefined);
  assert(p.give(Clocktower.medal, 1) && p.give(4031179, 1));
  assert.equal(clocktowerGate(p), true);
  const pq: unknown = p.instance;
  assert(pq instanceof PartyQuest && pq.spec === papulatusRoom);
  assert.equal(p.c.map, Clocktower.origin);
  // The Piece of Cracked Dimension, dropped in the crack, brings out the Time Sphere.
  const crack = p.field.reactors.named('boss')!;
  const want = crack.spawn.kind.states[0]!.item!;
  const at = {
    x: crack.spawn.x + (want.lt.x + want.rb.x) / 2,
    y: crack.spawn.y + (want.lt.y + want.rb.y) / 2,
  };
  assert(p.field.reactors.dropped(p, 4031179, 1, at));
  assert(find(p, 8500000));
  // The sphere becomes the clock, and the clock becomes Papulatus.
  slay(p, 8500000);
  slay(p, 8500001);
  assert(find(p, Clocktower.papulatus));
  assert.equal(p.c.flags.boss_papulatus, undefined);
  clock.now += 12340;
  slay(p, Clocktower.papulatus);
  pq.finish('boss');
  assert.equal(p.c.flags.boss_papulatus, 1);
  assert.equal(p.c.flags.best_boss_papulatus, 12340);
  assert.equal(p.c.flags.pq_papulatus, undefined);
  assert.equal(find(p, Clocktower.papulatus), undefined);
  // The Machine Apparatus takes the party back out.
  clock.now += 1000;
  talk(p, 2041025);
  converse(p);
  assert.equal(p.instance, undefined);
  assert.equal(p.c.map, Clocktower.deep);
  assert(!p.channel.instances.has(pq));
});

test('Keroben lets in only the transformed and the Dragon Squad', async (t) => {
  const { p } = await hero(t, 'Outsider');
  assert(p.warp(CaveOfLife.keroben));
  talk(p, 2081005);
  converse(p);
  assert.equal(p.c.map, CaveOfLife.nest);
  // Moira's Secret Medicine for Transformation pays out the Dragon Elixir's spell.
  assert(p.warp(CaveOfLife.keroben));
  p.c.completed[7300] = 1;
  p.c.quests[7301] = 0;
  for (const [id, n] of [
    [4001077, 10],
    [4001078, 1],
    [4001075, 1],
    [4001076, 1],
    [4000267, 1],
  ] as const)
    assert(p.give(id, n));
  assert(finishQuest(p, data.quests.get(7301)!));
  assert.equal(p.buffs.source(Effect.morph), -CaveOfLife.elixir);
  assert.equal(kerobensWatch(p), false);
  talk(p, 2081005);
  converse(p, /Cave of Life/);
  assert.equal(p.c.map, CaveOfLife.entrance);
  // The Encrypted Slate wants a Certificate of the Dragon Squad.
  talk(p, 2083000);
  converse(p);
  assert.equal(p.c.map, CaveOfLife.entrance);
  assert(p.give(CaveOfLife.certificate, 1));
  talk(p, 2083000);
  converse(p);
  assert.equal(p.c.map, CaveOfLife.squad);
});

test('Horntail: two heads break the seals, and his parts share one health that falls with the last', async (t) => {
  const { p, clock } = await bossWorld(t, 'Squadlead');
  assert(p.warp(CaveOfLife.squad));
  talk(p, 2083004);
  converse(p);
  assert(p.instance instanceof PartyQuest && p.instance.spec === horntailBattle);
  const pq = p.instance;
  assert.equal(p.c.map, CaveOfLife.trial1);
  assert(find(p, CaveOfLife.leftHead));
  // The way on is sealed while the head lives.
  const door = p.field.info.Portals.find((x) => x.Label === 'next00')!;
  assert.equal(horntailBattle.route!(pq, p, door), false);
  assert.equal(p.c.map, CaveOfLife.trial1);
  slay(p, CaveOfLife.leftHead);
  assert.equal(horntailBattle.route!(pq, p, door), true);
  assert.equal(p.c.map, CaveOfLife.trial2);
  slay(p, CaveOfLife.rightHead);
  assert.equal(
    horntailBattle.route!(
      pq,
      p,
      p.field.info.Portals.find((x) => x.Label === 'next00')!,
    ),
    true,
  );
  assert.equal(p.c.map, CaveOfLife.lair);
  // The crystal, struck six times, wakes him: Summon Horntail hatches into his parts.
  const crystal = p.field.reactors.named('boss')!;
  p.body.position = { x: crystal.spawn.x + 40, y: crystal.spawn.y + 111 };
  for (let i = 0; i < 6; i++) {
    clock.now += 1000;
    assert(p.field.reactors.strike(p, true, 138));
  }
  const body = find(p, horntail)!;
  assert(body);
  assert.equal(find(p, 8810026), undefined);
  const parts = mobs(p).filter((m) => m.spawn.MapleId >= 8810002 && m.spawn.MapleId <= 8810009);
  assert.equal(parts.length, 8);
  assert.equal(
    body.info.MaxHealth,
    parts.reduce((n, m) => n + m.info.MaxHealth, 0),
  );
  // He is hurt only through his parts.
  assert(shielded(p.field, body));
  damageMob(p, body, 1_000_000);
  assert.equal(body.hp, body.info.MaxHealth);
  const tails = find(p, 8810009)!;
  damageMob(p, tails, 1_000_000);
  assert.equal(body.hp, body.info.MaxHealth - 1_000_000);
  for (const id of [8810009, 8810007, 8810008, 8810006, 8810005, 8810004, 8810002, 8810003]) slay(p, id);
  assert.equal(find(p, horntail), undefined);
  assert.equal(pq.state.won, 1);
  assert.equal(p.c.flags.boss_horntail, 1);
  assert(p.field.drops.size > 0);
});

test("Horntail's trial grounds: five Crystal Keys, the lamp's choice, and the Red and Blue Keys", async (t) => {
  let now = 1000;
  const w = await world(
    t,
    ':memory:',
    () => now,
    () => 0,
  );
  const players: Player[] = [];
  for (let i = 0; i < 6; i++) {
    const q = await w.add('Trial' + i);
    q.c.level = 125;
    assert(q.warp(Trials.recruit));
    players.push(q);
  }
  party(players[0]!, ...players.slice(1));
  const [lead, keeper, ...rest] = players as [Player, Player, ...Player[]];
  const spawn = (
    id: number,
    name: string,
    x: number,
    y: number,
    kind: ReactorSpawn['kind'],
  ): ReactorSpawn =>
    ({
      kind: { ...kind, path: `Reactor/${id}.img` },
      x,
      y,
      flip: false,
      layer: 0,
      name,
    }) as ReactorSpawn;
  const hole = (n: number) =>
    spawn(2408002, 'passKey' + n, 1714, -267, {
      path: '',
      states: [
        {
          end: false,
          hitFrames: true,
          item: { id: 4001091, count: 1, lt: { x: -30, y: -40 }, rb: { x: 30, y: 20 }, next: 1 },
        },
        { end: false, hitFrames: false },
      ],
      actions: [],
    });
  const hits = (n: number) => ({
    path: '',
    states: [
      ...Array.from({ length: n }, (_, i) => ({ end: false, hitFrames: true, hit: i + 1 })),
      { end: false, hitFrames: false },
    ],
    actions: [],
  });
  w.channel.reactors = (map) =>
    map === Trials.maze
      ? [spawn(2402002, 'keyDrop1', 874, -55, hits(0))]
      : map >= 240050101 && map <= 240050104
        ? [hole(map - 240050100)]
        : map === Trials.choice
          ? [spawn(2408001, 'light', 461, 128, hits(3))]
          : map === Trials.dark
            ? [0, 1, 2, 3, 4, 5].map((i) => spawn(2002002, '', i * 300, -57, hits(4)))
            : [];
  // Only a full party of level 120 or more is let in.
  talk(lead, Trials.schedule);
  converse(lead, /Lead my party/);
  const pq: unknown = lead.instance;
  assert(pq instanceof PartyQuest && pq.spec === trialGrounds);
  for (const q of players) assert.equal(q.c.map, Trials.maze);
  const door = (q: Player) => q.field.info.Portals.find((x) => x.Script)!;
  const pick = (q: Player, item: number) => {
    const d = [...q.field.drops.values()].find((x) => x.item === item)!;
    assert(d, `key ${item} lies here`);
    q.body.position = { ...d.position };
    now += 16000;
    assert(takeDrop(q, d));
  };
  // The keeper stays behind with the 1st Room's key; it can't leave the room.
  slay(keeper, 9300066);
  pick(keeper, Trials.crystalKeys[0]);
  assert.equal(trialGrounds.route!(pq, keeper, door(keeper)), false);
  // The others go on, each room's key breaking its seal and turning up in the Room of Maze.
  for (const q of [lead, ...rest]) assert.equal(trialGrounds.route!(pq, q, door(q)), true);
  for (let room = 1; room <= 4; room++) {
    assert.equal(lead.c.map, 240050100 + room);
    assert.equal(trialGrounds.route!(pq, lead, door(lead)), false);
    const key = Trials.crystalKeys[room]!;
    assert(lead.give(key, 1));
    const crystal = lead.c.items.find((i) => i.id === key)!;
    lead.body.position = { x: 1714, y: -267 };
    lead.act(() => dropItem(lead, crystal, 1));
    assert(pq.cleared.has(room));
    pick(keeper, key);
    for (const q of [lead, ...rest]) assert.equal(trialGrounds.route!(pq, q, door(q)), true);
  }
  // The fifth room's seal lifts only for the leader with the Red Key.
  assert.equal(lead.c.map, Trials.fifthRoom);
  assert.equal(trialGrounds.route!(pq, rest[0]!, door(rest[0]!)), false);
  assert(lead.give(Trials.redKey, 1));
  for (const q of [lead, ...rest]) assert.equal(trialGrounds.route!(pq, q, door(q)), true);
  assert.equal(lead.c.map, Trials.maze);
  // The keys go to the leader, who hands them to the Schedule.
  for (const id of Trials.crystalKeys) {
    const n = held(keeper, id);
    if (n) assert(exchange(keeper, [[id, n]], []) && lead.give(id, n));
  }
  talk(lead, Trials.schedule);
  converse(lead);
  for (const q of players) assert.equal(q.c.map, Trials.choice);
  // The lamp: unlit, the way stays shut; struck three times, it leads into the dark.
  assert.equal(trialGrounds.route!(pq, lead, door(lead)), false);
  const lamp = lead.field.reactors.named('light')!;
  lead.body.position = { x: lamp.spawn.x + 40, y: lamp.spawn.y };
  for (let i = 0; i < 3; i++) {
    now += 1000;
    assert(lead.field.reactors.strike(lead, true, 100));
  }
  assert.equal(trialGrounds.route!(pq, keeper, door(keeper)), false);
  assert.equal(trialGrounds.route!(pq, lead, door(lead)), true);
  for (const q of players) assert.equal(q.c.map, Trials.dark);
  // Each box in the dark holds a Blue Key.
  for (const box of [...lead.field.reactors.list.values()]) {
    lead.body.position = { x: box.spawn.x + 40, y: box.spawn.y };
    for (let i = 0; i < 4; i++) {
      now += 1000;
      lead.field.reactors.strike(lead, true, 100);
    }
  }
  for (let i = 0; i < 6; i++) pick(lead, Trials.blueKey);
  assert.equal(held(lead, Trials.blueKey), 6);
  talk(lead, Trials.schedule);
  converse(lead);
  for (const q of players) {
    assert.equal(q.instance, undefined);
    assert.equal(q.c.map, CaveOfLife.squad);
    for (const id of trialGrounds.exclusive) assert.equal(held(q, id), 0);
  }
});
