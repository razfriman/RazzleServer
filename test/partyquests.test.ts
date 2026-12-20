import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Writer } from '../src/protocol/packet.ts';
import { In } from '../src/protocol/opcodes.ts';
import { point } from '../src/game/data.ts';
import { PartyQuest } from '../src/game/partyquest.ts';
import { held } from '../src/scripts/exchange.ts';
import type { Player } from '../src/game/player.ts';
import type { ReactorSpawn } from '../src/game/reactors.ts';
import { handle, party, talk, world, yes } from './world.ts';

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
  handle(p, new Writer(In.NpcSelect).i32(oid));
}

const pick = (p: Player, i: number) => handle(p, new Writer(In.NpcChat).u8(4).u8(1).i32(i));
/** Walk to a portal and step through it. */
function portal(p: Player, label: string) {
  const at = p.field.info.Portals.find((x) => x.Label === label)!;
  p.body.position = point(at.Position);
  handle(p, new Writer(In.ChangeField).u8(p.sequence).i32(-1).string(label));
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
    handle(a, new Writer(In.PartyCreate).u8(4).i32(q.c.id));
    handle(q, new Writer(In.PartyCreate).u8(3).i32(a.social.party(a)!.id));
  }
  talk(a, 2040034);
  pick(a, 0);
  assert.equal(a.c.map, 922010100);
  handle(more[0]!, new Writer(In.PlayerChat).string(more[0]!.config.CommandIndicator + 'leave'));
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
