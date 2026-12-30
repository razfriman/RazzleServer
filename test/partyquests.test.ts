import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newUid } from '../src/game/character.ts';
import { point } from '../src/game/data.ts';
import {
  PartyQuest,
  gq,
  gqPattern,
  offerings,
  protectorRock,
  rubian,
  sharenClothes,
} from '../src/game/partyquest.ts';
import { apq, apqItems, apqMobs, gates } from '../src/game/amoria.ts';
import { MARKS, doors, ppq, ppqItems, ppqMobs } from '../src/game/pirate.ts';
import { damageMob } from '../src/game/combat.ts';
import { held } from '../src/scripts/exchange.ts';
import type { Player } from '../src/game/player.ts';
import type { ReactorSpawn } from '../src/game/reactors.ts';
import { party, talk, world, yes, answer } from './world.ts';

/** Primrose Hill's reactors as the client places them: six footings and the moon. */
function primroseHill(): ReactorSpawn[] {
  const at = [
    [4, -690],
    [182, -452],
    [0, -210],
    [-358, -210],
    [-535, -449],
    [-359, -692],
  ];
  const footings = at.map(([x, y], i) => ({
    kind: {
      path: `Reactor/910800${i}.img`,
      states: [
        {
          end: false,
          hitFrames: true,
          item: { id: 4001095 + i, count: 1, lt: { x: -19, y: -42 }, rb: { x: 20, y: 16 }, next: 1 },
        },
        { end: false, hitFrames: false },
      ],
      actions: [],
    },
    x: x!,
    y: y!,
    flip: false,
    layer: 0,
    name: `moonflower${i + 1}`,
  }));
  const moon = {
    kind: {
      path: 'Reactor/9101000.img',
      states: Array.from({ length: 7 }, () => ({ end: false, hitFrames: false })),
      actions: [],
    },
    x: -183,
    y: -433,
    flip: false,
    layer: 0,
    name: 'fullmoon',
  };
  return [...footings, moon];
}
/** Talk to an NPC from where the player stands. */
function select(p: Player, id: number) {
  const [oid] = [...p.field.npcs].find(([, n]) => n.MapleId === id)!;
  p.act(() => p.selectNpc(oid));
}

const pick = (p: Player, i: number) => answer(p, i);
/** Walk to a portal and step through it. */
function portal(p: Player, label: string) {
  const at = p.field.info.Portals.find((x) => x.Label === label)!;
  p.body.position = point(at.Position);
  p.act(() => p.enterPortal(label), 'nothing');
}
async function team(t: Parameters<typeof world>[0], n: number, level: number, map: number) {
  let now = 1000;
  const w = await world(
    t,
    ':memory:',
    () => now,
    () => 0,
  );
  const players: Player[] = [];
  for (let i = 0; i < n; i++) {
    const p = await w.add('Member' + i);
    p.c.level = level;
    p.warp(map);
    players.push(p);
  }
  party(players[0]!, ...players.slice(1));
  w.channel.reactors = (map) => (map === 910010000 ? primroseHill() : []);
  return { ...w, players, advance: (ms: number) => w.channel.tick((now += ms)) };
}

test('Henesys party quest: plant the seeds, protect the Moon Bunny, feed Growlie', async (t) => {
  const { players, channel, advance } = await team(t, 3, 12, 100000200);
  const [a, b] = players as [Player, Player];
  // Only the leader starts, and only with enough members.
  talk(b, 1012112);
  pick(b, 0);
  assert.equal(b.c.map, 100000200);
  talk(a, 1012112);
  pick(a, 0);
  assert(players.every((p) => p.c.map === 910010000 && p.instance instanceof PartyQuest));
  assert.notEqual(a.field, channel.field(910010000));
  const field = a.field;
  // Each footing takes its own seed; the sixth calls the Moon Bunny.
  const footings = [...field.reactors.list.values()].filter((r) =>
    /^moonflower/.test(r.spawn.name ?? ''),
  );
  assert.equal(footings.length, 6);
  for (const r of footings) {
    const seed = r.spawn.kind.states[0]!.item!.id;
    assert(a.give(seed, 1));
    assert(field.reactors.dropped(a, seed, 1, { x: r.spawn.x, y: r.spawn.y }));
  }
  const bunny = [...field.mobs.values()].find((m) => m.spawn.MapleId === 9300061);
  assert(bunny?.friendly);
  assert.equal(field.reactors.named('fullmoon')!.state, 6);
  // The bunny makes rice cakes as time passes.
  for (const m of [...field.mobs.values()]) if (m !== bunny) field.kill(m);
  advance(6500);
  assert([...field.drops.values()].some((d) => d.item === 4001101));
  // The leader hands Growlie ten rice cakes.
  assert(a.give(4001101, 10));
  talk(a, 1012114);
  pick(a, 1);
  assert(players.every((p) => p.c.map === 910010100 && p.c.flags.pq_henesys === 1));
  assert(players.every((p) => p.c.flags.best_pq_henesys === 6500));
  assert.equal(held(a, 4001101), 0);
  // Tommy takes the party to Pig Town; time running out there sends them to the shortcut.
  talk(a, 1012113);
  yes(a);
  assert(players.every((p) => p.c.map === 910010200));
  advance(301000);
  assert(players.every((p) => p.c.map === 910010400 && !p.instance));
  assert.equal(channel.instances.size, 0);
});

test('Henesys party quest fails when the Moon Bunny falls, and quest items are taken back', async (t) => {
  const { players, channel, advance } = await team(t, 3, 12, 100000200);
  const [a] = players as [Player];
  talk(a, 1012112);
  pick(a, 0);
  const field = a.field;
  for (const r of field.reactors.list.values()) {
    const item = r.spawn.kind.states[0]?.item;
    if (!item || !/^moonflower/.test(r.spawn.name ?? '')) continue;
    a.give(item.id, 1);
    field.reactors.dropped(a, item.id, 1, { x: r.spawn.x, y: r.spawn.y });
  }
  const bunny = [...field.mobs.values()].find((m) => m.friendly)!;
  a.give(4001101, 3);
  // Monsters crowd the bunny until it falls.
  for (let i = 0; i < 6; i++) field.summon(9300062, bunny.position, 0);
  bunny.hp = 30;
  advance(1500);
  advance(1500);
  assert(players.every((p) => p.c.map === 910010300 && !p.instance));
  assert.equal(held(a, 4001101), 0);
  assert.equal(channel.instances.size, 0);
});

test('Ludibrium Maze: rooms link inside the run, and coupons turn into EXP and a prize', async (t) => {
  const { players } = await team(t, 3, 55, 220000000);
  const [a, b] = players as [Player, Player];
  talk(a, 9103001);
  pick(a, 0);
  assert(players.every((p) => p.c.map === 809050000));
  const room = a.field;
  portal(a, 't001');
  assert.equal(a.c.map, 809050004);
  assert(a.instance && a.field !== room && a.field.quest === a.instance);
  const pq = a.instance as PartyQuest;
  for (const p of players) pq.enter(p, 809050015);
  assert(a.give(4001106, 20));
  talk(a, 9103000);
  assert.equal(a.c.map, 809050015);
  assert(a.give(4001106, 20));
  const exp = b.c.exp + b.c.level * 1e9;
  talk(a, 9103000);
  yes(a);
  assert(players.every((p) => p.c.map === 809050016));
  assert(b.c.exp + b.c.level * 1e9 > exp);
  talk(b, 9103002);
  yes(b);
  assert.equal(b.c.map, 809050017);
  assert(!b.instance);
});

test('Ludibrium party quest: passes open each stage, boxes, then Alishar and the prize', async (t) => {
  const { players, channel, advance } = await team(t, 5, 40, 221024500);
  const [a] = players as [Player];
  talk(a, 2040034);
  pick(a, 0);
  assert(players.every((p) => p.c.map === 922010100));
  const pq = a.instance as PartyQuest;
  // The way up stays shut until the stage is clear.
  const up = a.field.info.Portals.find((x) => x.DestinationMapId === 922010200);
  if (up) {
    portal(a, up.Label);
    assert.equal(a.c.map, 922010100);
  }
  assert(a.give(4001022, 25));
  talk(a, 2040036);
  assert(pq.cleared.has(1));
  assert.equal(held(a, 4001022), 0);
  if (up) {
    portal(a, up.Label);
    assert.equal(a.c.map, 922010200);
  }
  // Stage 8: the right five boxes, one member each.
  for (const p of players) pq.enter(p, 922010800);
  const areas = a.field.info.Areas!;
  assert.equal(areas.length, 9);
  players.forEach((p, i) => {
    const box = areas[i]!;
    p.body.position = { x: (box.X1 + box.X2) / 2, y: (box.Y1 + box.Y2) / 2 };
  });
  select(a, 2040043);
  assert(pq.cleared.has(8));
  // Stage 9: the key from Alishar closes the schism.
  for (const p of players) pq.enter(p, 922010900);
  assert(a.give(4001023, 1));
  talk(a, 2040044);
  assert(pq.finished && players.every((p) => p.c.map === 922011000));
  advance(61000);
  assert(players.every((p) => p.c.map === 922011100));
  for (const p of players) {
    talk(p, 2040035);
    yes(p);
  }
  assert(players.every((p) => p.c.map === 221024500 && !p.instance && p.c.flags.pq_ludibrium === 1));
  assert.equal(channel.instances.size, 0);
});

test('party quest start rules: party size, levels and one run per channel', async (t) => {
  const { players, add } = await team(t, 2, 40, 221024500);
  const [a] = players as [Player];
  talk(a, 2040034);
  pick(a, 0);
  assert.equal(a.c.map, 221024500);
  assert(!a.instance);
  // A member leaving mid-run ends it once too few remain.
  const more: Player[] = [];
  for (let i = 0; i < 3; i++) {
    const p = await add('Extra' + i);
    p.c.level = 40;
    p.warp(221024500);
    more.push(p);
  }
  for (const q of more) {
    a.act(() => a.social.inviteToParty(a, q));
    q.act(() => q.social.acceptParty(q, a.social.party(a)!.id));
  }
  talk(a, 2040034);
  pick(a, 0);
  assert.equal(a.c.map, 922010100);
  more[0]!.act(() => more[0]!.chat(more[0]!.config.CommandIndicator + 'leave'), 'nothing');
  assert(!more[0]!.instance && more[0]!.c.map === 922010000);
  assert(![a, ...more].some((p) => p.instance));
});

/** A reactor for tests, as the client would place it. */
function reactor(
  id: number,
  name: string,
  x: number,
  y: number,
  take?: number,
  states = 2,
): ReactorSpawn {
  return {
    kind: {
      path: `Reactor/${id}.img`,
      states: Array.from({ length: states }, (_, i) =>
        i === 0
          ? take
            ? {
                end: false,
                hitFrames: true,
                item: { id: take, count: 1, lt: { x: -30, y: -40 }, rb: { x: 30, y: 20 }, next: 1 },
              }
            : { end: false, hitFrames: true, hit: 1 }
          : { end: false, hitFrames: false },
      ),
      actions: [],
    },
    x,
    y,
    flip: false,
    layer: 0,
    name,
  };
}

test('Orbis party quest: clouds, six statue pieces, the garden and Minerva', async (t) => {
  const { players, channel, advance } = await team(t, 5, 55, 200080101);
  const [a] = players as [Player];
  const scars: Record<number, number> = {
    1: 4001046,
    2: 4001049,
    3: 4001047,
    4: 4001044,
    5: 4001048,
    6: 4001045,
  };
  channel.reactors = (map) =>
    map === 920010100
      ? [
          ...Object.entries(scars).map(([i, piece]) =>
            reactor(2008000, 'scar' + i, Number(i) * 60, 0, piece),
          ),
          reactor(2006001, 'minerva', 0, -50, undefined, 8),
        ]
      : map === 920010700
        ? [
            ...[1, 2, 3, 4, 5].map((i) => reactor(2008007, String(i), i * 80, -4980)),
            reactor(2002011, 'stone6', -43, -1710, undefined, 6),
          ]
        : map === 920010500
          ? [reactor(2002011, 'stone4', -39, -1922, undefined, 6)]
          : map === 920010800
            ? [reactor(2001016, '', 199, 29, 4001074), reactor(2002003, 'pot', -755, 19, 4001054, 6)]
            : [];
  talk(a, 2013000);
  pick(a, 0);
  assert(players.every((p) => p.c.map === 920010000));
  const pq = a.instance as PartyQuest;
  // The entrance: twenty Cloud Pieces.
  assert(a.give(4001063, 20));
  talk(a, 2013000);
  pick(a, 0);
  assert(pq.cleared.has(1) && players.every((p) => p.c.map === 920010100));
  // The walkway: thirty small pieces make the first statue piece.
  pq.enter(a, 920010200);
  assert(a.give(4001050, 30));
  talk(a, 2013001);
  assert(pq.cleared.has(2) && held(a, 4001044) === 1);
  // The sealed room: three members on the platforms, in the right numbers.
  for (const p of players) pq.enter(p, 920010500);
  talk(a, 2013001);
  const areas = a.field.info.Areas!;
  const want = [pq.state.seal0!, pq.state.seal1!, pq.state.seal2!];
  let next = 0;
  want.forEach((n, i) => {
    for (let k = 0; k < n; k++) {
      const box = areas[i]!;
      players[1 + next++]!.body.position = { x: (box.X1 + box.X2) / 2, y: (box.Y1 + box.Y2) / 2 };
    }
  });
  const eak = [...a.field.npcs.values()].find((n) => n.MapleId === 2013001)!;
  a.body.position = point(eak.Position);
  select(a, 2013001);
  assert(pq.cleared.has(5));
  assert([...a.field.drops.values()].some((d) => d.item === 4001047));
  // The way up: the right two levers, after one wrong guess resets them.
  for (const p of players) pq.enter(p, 920010700);
  const field = a.field;
  talk(a, 2013001);
  const wrong = [0, 1, 2, 3, 4].filter((i) => !(pq.state.levers! & (1 << i)));
  for (const i of wrong.slice(0, 2)) field.reactors.force(field.reactors.named(String(i + 1))!, 1);
  talk(a, 2013001);
  assert(!pq.cleared.has(7));
  assert([1, 2, 3, 4, 5].every((i) => field.reactors.named(String(i))!.state === 0));
  for (let i = 0; i < 5; i++)
    if (pq.state.levers! & (1 << i)) field.reactors.force(field.reactors.named(String(i + 1))!, 1);
  talk(a, 2013001);
  assert(pq.cleared.has(7));
  // The statue takes its six pieces.
  for (const p of players) pq.enter(p, 920010100);
  const centre = a.field;
  for (const [i, piece] of Object.entries(scars)) {
    const base = centre.reactors.named('scar' + i)!;
    assert(a.give(piece, 1));
    assert(centre.reactors.dropped(a, piece, 1, { x: base.spawn.x, y: base.spawn.y }));
  }
  assert.equal(pq.state.statue, 1);
  talk(a, 2013001);
  yes(a);
  assert(players.every((p) => p.c.map === 920010800));
  // The garden: the Royal Nependeath's item calls Papa Pixie; his seed grows the Grass of Life.
  const garden = a.field;
  const [call, pot] = [...garden.reactors.list.values()];
  assert(garden.reactors.dropped(a, 4001074, 1, { x: call!.spawn.x, y: call!.spawn.y }));
  assert([...garden.mobs.values()].some((m) => m.spawn.MapleId === 9300039));
  assert(garden.reactors.dropped(a, 4001054, 1, { x: pot!.spawn.x, y: pot!.spawn.y }));
  assert(pq.cleared.has(8) && [...garden.drops.values()].some((d) => d.item === 4001055));
  // The leader carries the Grass to the statue and Minerva wakes.
  assert(a.give(4001055, 1));
  portal(a, 'in00');
  assert(players.every((p) => p.c.map === 920010100));
  talk(a, 2013001);
  assert(pq.finished && players.every((p) => p.c.map === 920011100));
  advance(61000);
  assert(players.every((p) => p.c.map === 920011300));
  for (const p of players) {
    talk(p, 2013002);
    yes(p);
  }
  assert(players.every((p) => p.c.map === 200080101 && !p.instance && p.c.flags.pq_orbis === 1));
  assert.equal(held(a, 4001063) + held(a, 4001044), 0);
  assert.equal(channel.instances.size, 0);
});

/** A reactor of the guild quest: a hit that loops (a statue), or item states in turn. */
function sharenian(
  name: string,
  x: number,
  y: number,
  opts: { loop?: boolean; take?: number[]; states?: number; script?: string },
): ReactorSpawn {
  const take = opts.take ?? [];
  const states = take.length
    ? [
        ...take.map((id, i) => ({
          end: false,
          hitFrames: true,
          item: { id, count: 1, lt: { x: -40, y: -30 }, rb: { x: 40, y: 30 }, next: i + 1 },
        })),
        { end: false, hitFrames: false },
      ]
    : opts.loop
      ? [{ end: false, hitFrames: true, hit: 0 }]
      : Array.from({ length: opts.states ?? 2 }, () => ({ end: false, hitFrames: false }));
  return {
    kind: { path: 'Reactor/9208000.img', states, actions: [], script: opts.script },
    x,
    y,
    flip: false,
    layer: 0,
    name,
  };
}

test('Guild quest: register, join in strategy time, then Sharenian stage by stage', async (t) => {
  const { players, channel, advance } = await team(t, 6, 40, 101030104);
  const [a, b, ...rest] = players as [Player, Player, ...Player[]];
  // A master founds the guild and the others join it; the last joiner arrives late.
  a.c.meso = 5_000_000;
  assert(a.social.guilds.create(a, 'Sharenites').ok);
  for (const p of [b, ...rest]) {
    assert(a.social.guilds.invite(a, p).ok);
    assert(p.social.guilds.accept(p).ok);
  }
  const statues = [1, 2, 3, 4, 5, 6].map((i) => sharenian(String(i), i * 200, 160, { loop: true }));
  channel.reactors = (map) =>
    map === gq.door
      ? [...statues, sharenian('statuegate', 563, 165, {})]
      : map === gq.hall
        ? [
            sharenian('speargate', 256, 96, { states: 5 }),
            sharenian('stonegate', -767, -532, { take: [4001026] }),
          ]
        : map === gq.justice
          ? [1, 2, 3, 4].map((i) => sharenian('spear' + i, i * 300, -1054, { take: [4001025] }))
          : map === gq.faith
            ? [sharenian('metalgate', 927, -352, { take: [4001037] })]
            : map === gq.fountain
              ? [sharenian('watergate', -557, 68, {})]
              : map === gq.grave
                ? [
                    sharenian('', 1438, 180, { take: sharenClothes, script: 'syarenNPC0' }),
                    sharenian('ghostgate', 1641, 180, {}),
                  ]
                : map === gq.corridor
                  ? [sharenian('kinggate', 261, 83, { take: [protectorRock] })]
                  : [];

  // Only the master or a junior master registers; a plain member cannot.
  talk(b, 9040000);
  pick(b, 0);
  assert(!b.instance);
  talk(a, 9040000);
  pick(a, 0);
  const pq = a.instance as PartyQuest;
  assert(pq && a.c.map === gq.wait && pq.joining);
  // Members join from the camp while strategy time lasts; the way on stays shut until then.
  for (const p of [b, ...rest.slice(0, 3)]) {
    talk(p, 9040000);
    pick(p, 1);
  }
  assert.equal(pq.players.length, 5);
  portal(a, 'join00');
  assert.equal(a.c.map, gq.wait);
  const late = rest[3]!;
  talk(late, 9040000);
  pick(late, 1);
  assert.equal(pq.players.length, 6);
  advance(181000);
  assert(!pq.joining);
  // Strategy time is over: no one else may join, and the valley opens.
  portal(a, 'join00');
  assert.equal(a.c.map, gq.valley);

  // Past the valley the air kills at once, unless one wears a Protector Rock.
  const bare = rest[0]!;
  for (const p of players)
    if (p !== bare)
      p.c.items.push({ id: protectorRock, uid: newUid(), quantity: 1, slot: -4, slots: 0 });
  for (const p of players) pq.enter(p, gq.door);
  advance(10000);
  assert.equal(bare.c.hp, 0, 'the air kills a member without the rock');
  assert(a.c.hp > 0);
  for (const p of players) p.c.hp = p.c.maxHp;
  bare.c.items.push({ id: protectorRock, uid: newUid(), quantity: 1, slot: -4, slots: 0 });
  // The castle door: three parts of the statues' pattern, each a statue longer.
  const door = a.field;
  for (let part = 1; part <= 3; part++) {
    talk(a, 9040009);
    yes(a);
    advance(5000 + 3500 * (part + 3));
    assert.equal(pq.state.statues, 2);
    for (const oid of gqPattern(pq)!.combo) {
      const r = door.reactors.list.get(oid)!;
      a.body.position = { x: r.spawn.x - 10, y: r.spawn.y };
      assert(door.reactors.strike(a, false, 60));
      advance(500);
    }
    talk(a, 9040009);
  }
  assert(pq.cleared.has(1));
  assert.equal(door.reactors.named('statuegate')!.state, 1);
  portal(a, 'next00');
  assert.equal(a.c.map, gq.road);

  // The Hall of the Knight: the Key opens the stone door, and the four spears go back on their towers.
  for (const p of players) pq.enter(p, gq.hall);
  const hall = a.field;
  portal(a, 'in02');
  assert.equal(a.c.map, gq.hall, 'the stone door is shut');
  const stone = hall.reactors.named('stonegate')!;
  assert(hall.reactors.dropped(a, 4001026, 1, { x: stone.spawn.x, y: stone.spawn.y }));
  portal(a, 'in02');
  assert.equal(a.c.map, gq.faith);
  pq.enter(a, gq.justice);
  const justice = a.field;
  for (let i = 1; i <= 4; i++) {
    const spear = justice.reactors.named('spear' + i)!;
    assert(justice.reactors.dropped(a, 4001025, 1, { x: spear.spawn.x, y: spear.spawn.y }));
  }
  assert(pq.cleared.has(2));
  assert.equal(hall.reactors.named('speargate')!.state, 4);

  // The Fountain: the vassals answer each try, then accept the right four offerings.
  for (const p of players) pq.enter(p, gq.fountain);
  const fountain = a.field;
  talk(a, 9040006);
  assert(pq.state.code);
  const areas = fountain.info.Areas!;
  let n = pq.state.code! - 1;
  const code = [0, 0, 0, 0];
  for (let i = 3; i >= 0; i--) ((code[i] = n % 4), (n = Math.floor(n / 4)));
  const offer = (guess: number[]) =>
    guess.forEach((g, i) => {
      const box = areas[i]!;
      fountain.drop(0, 0, { x: (box.X1 + box.X2) / 2, y: box.Y2 - 5 }, offerings[g]!, 1);
    });
  const wrongGuess = code.map((c) => (c + 1) % 4);
  offer(wrongGuess);
  talk(a, 9040006);
  assert(!pq.cleared.has(3) && pq.state.tries === 2);
  assert(fountain.mobs.size >= 2, 'a wrong try wakes two knights');
  for (const d of [...fountain.drops.values()]) fountain.removeDrop(d.oid);
  offer(code);
  talk(a, 9040006);
  assert(pq.cleared.has(3));
  assert.equal([...fountain.drops.values()].filter((d) => offerings.includes(d.item)).length, 0);

  // The Underground Waterway: only a member of 30 or below fits the fourth way.
  for (const p of players) pq.enter(p, gq.waterway);
  portal(a, 'in03');
  assert.equal(a.c.map, gq.waterway);
  // Sharen III's grave takes his clothes from shoes to crown, then his soul opens the gate.
  for (const p of players) pq.enter(p, gq.grave);
  const grave = a.field;
  const tomb = [...grave.reactors.list.values()].find((r) => r.spawn.kind.script === 'syarenNPC0')!;
  for (const id of sharenClothes)
    assert(grave.reactors.dropped(a, id, 1, { x: tomb.spawn.x, y: tomb.spawn.y }));
  assert([...grave.npcs.values()].some((s) => s.MapleId === 9040003));
  talk(b, 9040003);
  assert(!pq.cleared.has(4), 'only the leader');
  talk(a, 9040003);
  assert(pq.cleared.has(4));
  portal(a, 'next00');
  assert.equal(a.c.map, gq.corridor);

  // The King's Corridor wants a Protector Rock; then Ergoth's throne.
  const corridor = a.field;
  portal(a, 'boss00');
  assert.equal(a.c.map, gq.corridor);
  const king = corridor.reactors.named('kinggate')!;
  assert(corridor.reactors.dropped(a, protectorRock, 1, { x: king.spawn.x, y: king.spawn.y }));
  portal(a, 'boss00');
  assert.equal(a.c.map, gq.throne);
  for (const p of players) pq.enter(p, gq.throne);
  const points = a.social.guilds.of(a)!.points;
  assert(a.give(rubian, 1));
  talk(a, 9040010);
  assert(pq.finished && players.every((p) => p.c.map === gq.treasure));
  assert(a.social.guilds.of(a)!.points >= points + 100, 'the Rubian earns the guild points');
  advance(61000);
  assert(players.every((p) => p.c.map === gq.returning));
  for (const p of players) {
    talk(p, 9040001);
    yes(p);
  }
  assert(players.every((p) => p.c.map === 101030104 && !p.instance && p.c.flags.pq_guild === 1));
  assert.equal(held(a, rubian) + held(a, 4001025), 0);
  assert.equal(channel.instances.size, 0);
});

test('Guild quest is called off when too few of the guild join in strategy time', async (t) => {
  const { players, advance, channel } = await team(t, 3, 40, 101030104);
  const [a, b] = players as [Player, Player];
  a.c.meso = 5_000_000;
  assert(a.social.guilds.create(a, 'Fewfolk').ok);
  assert(a.social.guilds.invite(a, b).ok);
  assert(b.social.guilds.accept(b).ok);
  talk(a, 9040000);
  pick(a, 0);
  talk(b, 9040000);
  pick(b, 1);
  // A third player outside the guild cannot join.
  talk(players[2]!, 9040000);
  pick(players[2]!, 1);
  assert.equal((a.instance as PartyQuest).players.length, 2);
  advance(181000);
  assert(!a.instance && !b.instance && a.c.map === 101030104);
  assert.equal(channel.instances.size, 0);
});

test('Amorian Challenge: both genders, the mirror, ropes, switches, gates and the Geist Balrog', async (t) => {
  const { players, channel, advance } = await team(t, 6, 45, apq.entrance);
  const [a, b] = players as [Player, Player];
  const time = Date.now();
  assert(a.store.engage(a.c.id, b.c.id));
  const engagement = a.store.couple(a.c.id)!;
  assert(a.store.reserveWedding(a.c.id, engagement.id, 680000110, time));
  assert(a.store.marry(engagement.id, a.c, b.c, 680000110, time));
  // The fifth stage's seven gates, four hits each, as the client places them.
  const gateAt = [-8189, -6387, -4590, -901, 3596, 6300, 7198];
  channel.reactors = (map) =>
    map !== apq.hearts
      ? []
      : gateAt.map((x, i) => ({
          kind: {
            path: 'Reactor/6702001.img',
            states: [
              ...[1, 2, 3, 4].map((hit) => ({ end: false, hitFrames: hit === 1 || hit === 4, hit })),
              { end: false, hitFrames: false },
            ],
            actions: [],
          },
          x,
          y: 435,
          flip: false,
          layer: 0,
          name: `gate0${i}`,
        }));
  // Amos wants at least one lady and one gentleman.
  for (const p of players) p.c.gender = 0;
  talk(a, 9201048);
  pick(a, 0);
  assert.equal(a.c.map, apq.entrance);
  b.c.gender = 1;
  talk(a, 9201048);
  pick(a, 0);
  assert(players.every((p) => p.c.map === apq.mirror && p.instance instanceof PartyQuest));
  const pq = a.instance as PartyQuest;
  const mirror = a.field;
  assert(mirror.mobs.size > 50, `the mirror stage has its monsters (${mirror.mobs.size})`);
  assert(!mirror.loot, 'the first stages drop nothing, so Cupid Code Pieces wait for the fourth');
  // Each gender has its own side.
  portal(a, 'female00');
  assert.notEqual(
    a.body.position.y,
    mirror.info.Portals.find((x) => x.Label === 'female01')!.Position!.Y,
  );
  portal(b, 'female00');
  assert.equal(b.c.map, apq.mirror);
  // Monsters stay dead; with the stage empty, the Glimmer Man calls the Magik Fierry.
  for (const m of [...mirror.mobs.values()]) mirror.kill(m);
  advance(60000);
  assert.equal(mirror.mobs.size, 0);
  talk(a, 9201047);
  const fierry = [...mirror.mobs.values()].find((m) => m.spawn.MapleId === apqMobs.fierry);
  assert(fierry);
  assert(mirror.loot, 'the Fierry drops its hammer');
  // Its Wing Hammer breaks the mirror into a shard.
  assert(a.give(apqItems.hammer, 1));
  const glass = [...mirror.reactors.list.values()][0];
  if (glass)
    assert(mirror.reactors.dropped(a, apqItems.hammer, 1, { x: glass.spawn.x, y: glass.spawn.y }));
  assert(a.give(apqItems.shard, 1));
  talk(a, 9201047);
  assert.equal(held(a, apqItems.shard), 0);
  talk(a, 9201044);
  assert(pq.cleared.has(1));
  // Only the chosen gate leads on.
  const gate = pq.state.gate!;
  portal(a, `go0${(gate + 1) % 3}`);
  assert.equal(a.c.map, apq.mirror);
  for (const p of players) portal(p, `go0${gate}`);
  const ropesMap = apq.strings[gate]!;
  assert(players.every((p) => p.c.map === ropesMap));
  // The ropes: five members hanging in the right numbers.
  const ropes = a.field;
  const stand = (p: Player, area: number) => {
    const r = p.field.info.Areas![area]!;
    p.body.position = { x: Math.round((r.X1 + r.X2) / 2), y: Math.round((r.Y1 + r.Y2) / 2) };
  };
  const away = (p: Player) => (p.body.position = { x: 586, y: -843 });
  players.forEach(away);
  talk(a, 9201044);
  assert(!pq.cleared.has(2), 'an empty answer starts the stage');
  const place = (counts: number[], from = 1) => {
    let i = from;
    counts.forEach((n, area) => {
      for (let k = 0; k < n; k++) stand(players[i++]!, area);
    });
  };
  // The first try sets the answer; then guess wrong until the tries run out.
  place([4, 1, 0]);
  talk(a, 9201044);
  const ropeAnswer = [0, 1, 2].map((i) => pq.state[`rope${i}`]!).join();
  players.forEach(away);
  place(ropeAnswer === '5,0,0' ? [4, 1, 0] : [5, 0, 0]);
  for (let i = 1; i < 7; i++) {
    a.body.position = { x: 357, y: -847 };
    talk(a, 9201044);
  }
  assert(ropes.mobs.size > 0, 'seven wrong tries call monsters');
  for (const m of [...ropes.mobs.values()]) ropes.kill(m);
  players.forEach(away);
  talk(a, 9201044);
  place([0, 1, 2].map((i) => pq.state[`rope${i}`]!));
  a.body.position = { x: 357, y: -847 };
  talk(a, 9201044);
  assert(pq.cleared.has(2));
  for (const p of players) portal(p, 'next00');
  assert(players.every((p) => p.c.map === apq.switcher));
  // The switches: five members on five of the nine.
  const sw = a.field;
  place([1, 1, 1, 1, 1, 0, 0, 0, 0]);
  talk(a, 9201044);
  for (const m of [...sw.mobs.values()]) sw.kill(m);
  players.forEach(away);
  const answer = Array.from({ length: 9 }, (_, i) => pq.state[`switch${i}`]!);
  const wrong = answer.map((n) => 1 - n);
  wrong[answer.indexOf(1)] = 1;
  place(wrong);
  a.body.position = { x: 1042, y: 82 };
  talk(a, 9201044);
  assert.equal(sw.mobs.size, 1, 'one slime for the one member on a right switch');
  for (const m of [...sw.mobs.values()]) sw.kill(m);
  players.forEach(away);
  place(answer);
  talk(a, 9201044);
  assert(pq.cleared.has(3));
  for (const p of players) portal(p, 'next00');
  assert(players.every((p) => p.c.map === apq.standing));
  // Fifty Cupid Code Pieces; the gate run gets four minutes and the rest of the clock is kept.
  assert(a.give(apqItems.code, 50));
  const before = pq.seconds;
  talk(a, 9201045);
  assert(pq.cleared.has(4));
  assert.equal(pq.seconds, 240);
  for (const p of players) portal(p, 'next00');
  const hearts = a.field;
  assert.equal(hearts.id, apq.hearts);
  // A closed gate keeps members back; every gate must be broken, and everyone gathered.
  portal(a, 'gt00PCS');
  assert.notEqual(
    Math.round(a.body.position.x),
    hearts.info.Portals.find((x) => x.Label === 'gt00PIB')!.Position!.X,
  );
  for (const p of players) stand(p, 2);
  talk(a, 9201045);
  assert(!pq.cleared.has(5));
  for (const name of gates) hearts.reactors.force(hearts.reactors.named(name)!, 4);
  portal(a, 'gt00PCS');
  for (const p of players) stand(p, 2);
  a.body.position = { ...a.body.position };
  const [npc] = [...hearts.npcs].find(([, n]) => n.MapleId === 9201045)!;
  a.act(() => a.selectNpc(npc));
  assert(pq.cleared.has(5));
  assert(pq.seconds > before - 60, 'the kept time comes back');
  talk(a, 9201045);
  assert(players.every((p) => p.c.map === apq.love));
  // The Geist Balrog waits; its fang ends the challenge, then the vault opens for a minute.
  assert([...a.field.mobs.values()].some((m) => m.spawn.MapleId === apqMobs.balrog));
  assert(a.give(apqItems.fang, 1));
  a.body.position = { x: 224, y: -9 };
  const [amos] = [...a.field.npcs].find(([, n]) => n.MapleId === 9201045)!;
  a.act(() => a.selectNpc(amos));
  assert(pq.cleared.has(6) && pq.finished);
  a.act(() => a.selectNpc(amos));
  assert(players.slice(2).every((p) => p.c.map === apq.vault));
  assert.equal(a.c.map, apq.couples);
  assert.equal(b.c.map, apq.couples);
  assert(a.field.reactors.list.size > 0);
  assert.equal(pq.seconds, 60);
  advance(61000);
  assert(players.every((p) => p.c.map === apq.exit && !p.instance));
  assert.equal(held(a, apqItems.fang), 0);
  assert.equal(channel.instances.size, 0);
});

test('Amorian Challenge tickets: ten Lip Lock Keys buy one, and it opens the entrance', async (t) => {
  const { players } = await team(t, 1, 45, apq.training);
  const [a] = players as [Player];
  talk(a, 9201043);
  pick(a, 1);
  assert.equal(held(a, apqItems.ticket), 0, 'no keys, no ticket');
  assert(a.give(apqItems.lipKey, 10));
  talk(a, 9201043);
  pick(a, 1);
  assert.equal(held(a, apqItems.ticket), 1);
  assert.equal(held(a, apqItems.lipKey), 0);
  talk(a, 9201043);
  pick(a, 0);
  yes(a);
  assert.equal(a.c.map, apq.entrance);
  assert.equal(held(a, apqItems.ticket), 0);
});

/** Defeat every monster on a player's map, as that player. */
function slay(p: Player) {
  for (const m of [...p.field.mobs.values()]) damageMob(p, m, m.hp);
}
/** A Lord Pirate's chest: hidden, then waiting for a key, then open. */
function chest(name: string): ReactorSpawn {
  return {
    kind: {
      path: 'Reactor/2512001.img',
      states: [
        { end: false, hitFrames: true },
        {
          end: false,
          hitFrames: true,
          item: { id: ppqItems.chestKey, count: 1, lt: { x: -69, y: -50 }, rb: { x: 7, y: 8 }, next: 2 },
        },
        { end: false, hitFrames: false },
      ],
      actions: [],
    },
    x: 832,
    y: 98,
    flip: false,
    layer: 0,
    name,
  };
}

test('Pirate party quest: the way, the marks, two decks, a chest, the engine doors and the Lord Pirate', async (t) => {
  const { players, channel, advance } = await team(t, 3, 60, ppq.recruit);
  const [a, b] = players as [Player, Player];
  const doorAt = [
    [132, 239],
    [17, 75],
    [521, 239],
    [441, 75],
  ] as const;
  channel.reactors = (map) =>
    map === ppq.gardens[0]
      ? [chest('treasure1')]
      : map === ppq.gardens[1]
        ? [chest('treasure2')]
        : map === ppq.engine
          ? doors.map((d, i) => reactor(2519000 + i, d, doorAt[i]![0], doorAt[i]![1], ppqItems.oldKey))
          : [];
  talk(a, 2094000);
  pick(a, 0);
  assert(players.every((p) => p.c.map === ppq.way && p.instance instanceof PartyQuest));
  const pq = a.instance as PartyQuest;
  assert.equal(pq.seconds, 240, 'four minutes for the way to the ship');
  // The way: every monster must fall before the portal opens, and none come back.
  const way = a.field;
  assert(way.mobs.size > 0);
  portal(a, 'next00');
  assert.equal(a.c.map, ppq.way);
  slay(a);
  assert(pq.cleared.has(1));
  advance(30000);
  assert.equal(way.mobs.size, 0);
  for (const p of players) portal(p, 'next00');
  assert(players.every((p) => p.c.map === ppq.head));
  assert.equal(pq.seconds, 360, 'each stage restarts the clock');
  // The ship's head: Guon wants 20 of each mark, and only their bearers appear.
  const head = a.field;
  const only = (id: number) =>
    head.mobs.size > 0 && [...head.mobs.values()].every((m) => m.spawn.MapleId === id);
  assert(only(ppqMobs.marks[0]!));
  portal(a, 'next00');
  assert.equal(a.c.map, ppq.head);
  for (const [i, mark] of ppqItems.marks.entries()) {
    assert(a.give(mark, MARKS - 1));
    talk(a, 2094002);
    assert.equal(held(a, mark), MARKS - 1, 'not enough marks yet');
    assert(a.give(mark, 1));
    talk(a, 2094002);
    assert.equal(held(a, mark), 0);
    if (i < 2) assert(only(ppqMobs.marks[i + 1]!), `the next pirates come (${i})`);
  }
  assert(pq.cleared.has(2));
  assert.equal(head.mobs.size, 0);
  for (const p of players) portal(p, 'next00');
  const deck = a.field;
  assert.equal(deck.id, ppq.decks[0]);
  assert.equal(deck.mobs.size, 20);
  // A side room: free the bellflowers and the Lord Pirate's chest appears; a key opens it.
  portal(b, 'in00');
  assert.equal(b.c.map, ppq.gardens[0]);
  const garden = b.field;
  const box = garden.reactors.named('treasure1')!;
  assert.equal(box.state, 0);
  slay(b);
  assert.equal(box.state, 1);
  assert(b.give(ppqItems.chestKey, 1));
  assert(garden.reactors.dropped(b, ppqItems.chestKey, 1, { x: box.spawn.x, y: box.spawn.y }));
  assert.equal(pq.state.chests, 1);
  // The other side room, through its scripted door.
  portal(b, 'out00');
  portal(b, 'in01');
  assert.equal(b.c.map, ppq.servants[0]);
  portal(b, 'out00');
  assert.equal(b.c.map, ppq.decks[0]);
  slay(a);
  assert(pq.cleared.has(3));
  for (const p of players) portal(p, 'next00');
  assert.equal(a.c.map, ppq.decks[1]);
  slay(a);
  assert(pq.cleared.has(4));
  for (const p of players) portal(p, 'next00');
  // The engine room: pirates keep coming until all four doors are sealed.
  const engine = a.field;
  assert.equal(engine.id, ppq.engine);
  slay(a);
  assert(!pq.cleared.has(5));
  advance(30000);
  assert(engine.mobs.size > 0, 'the engine room sends more pirates');
  portal(a, 'next00');
  assert.equal(a.c.map, ppq.engine);
  for (const d of doors) {
    const r = engine.reactors.named(d)!;
    assert(a.give(ppqItems.oldKey, 1));
    assert(engine.reactors.dropped(a, ppqItems.oldKey, 1, { x: r.spawn.x, y: r.spawn.y }));
  }
  assert(!engine.respawn);
  slay(a);
  assert(pq.cleared.has(5));
  advance(30000);
  assert.equal(engine.mobs.size, 0);
  for (const p of players) portal(p, 'next00');
  // The Lord Pirate, angrier for the chest opened.
  const captain = a.field;
  assert.equal(captain.id, ppq.captain);
  assert.equal(pq.seconds, 480);
  const lords = [...captain.mobs.values()].filter((m) => ppqMobs.lords.includes(m.spawn.MapleId));
  assert.deepEqual(
    lords.map((m) => m.spawn.MapleId),
    [ppqMobs.lords[1]],
  );
  slay(a);
  assert(
    [...captain.npcs.values()].some((n) => n.MapleId === 2094001),
    'Wu Yang is free',
  );
  talk(b, 2094001);
  assert.equal(b.c.map, ppq.captain, 'only the leader ends the run');
  const exp = a.c.exp + a.c.level * 1e9;
  talk(a, 2094001);
  assert(pq.finished);
  assert(players.every((p) => p.c.map === ppq.thanks));
  assert(a.c.exp + a.c.level * 1e9 > exp, 'the rescue is worth EXP');
  // Wu Yang's thanks: a prize and the way home.
  talk(a, 2094001);
  yes(a);
  assert.equal(a.c.map, ppq.recruit);
  assert(!a.instance);
  assert.equal(held(a, ppqItems.oldKey), 0);
  advance(121000);
  assert(players.every((p) => p.c.map === ppq.recruit && !p.instance));
});

test('Pirate party quest: too few left ends the run', async (t) => {
  const { players } = await team(t, 3, 60, ppq.recruit);
  const [a, b] = players as [Player, Player];
  talk(a, 2094000);
  pick(a, 0);
  assert(players.every((p) => p.instance));
  talk(b, 2094002);
  yes(b);
  assert(players.every((p) => p.c.map === ppq.exit && !p.instance));
  talk(a, 2094002);
  assert.equal(a.c.map, ppq.recruit);
});
