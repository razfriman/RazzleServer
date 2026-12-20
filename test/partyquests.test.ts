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
