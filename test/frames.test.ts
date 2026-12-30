import assert from 'node:assert/strict';
import test from 'node:test';
import { lookKey, Viewer, type FieldFrame } from '../src/browser/frames.ts';
import { ByteReader, ByteWriter } from '../src/client/bytes.ts';
import { Expander } from '../src/client/wire.ts';

const entry = (id: number, x: number, row: number[] | undefined, info: string) => ({
  id,
  x,
  y: 0,
  ...(row && { row }),
  info,
});
function field(stamp: number, snailX: number, heroLook = 'a', far = false): FieldFrame {
  return {
    stamp,
    players: [entry(1, 0, [0, 0, 0, 0, 0], `["Hero",0,"${heroLook}"]`)],
    mobs: [entry(9, far ? 5000 : snailX, [far ? 5000 : snailX, 0, 8, 1, 1], '[100100,"Snail",8,0]')],
    drops: [entry(4, 30, undefined, '[30,0,0,25]')],
    companions: [entry(5, 20, [20, 0, 1, 1], '[0,5000000,"Kitty"]')],
  };
}

test('frames carry static information once and skip repeats', () => {
  const viewer = new Viewer();
  const wire = new Expander();
  const at = { x: 0, y: 0 };
  let size = 0;
  const parse = (bytes: Uint8Array | undefined) => {
    size = bytes?.length ?? 0;
    return bytes && wire.read(bytes);
  };
  const first = parse(viewer.frame(field(1, 50), at, 1000))!;
  assert.deepEqual(first.pi, { 1: ['Hero', 0, 'a'] });
  assert.deepEqual(first.mi, { 9: [100100, 'Snail', 8, 0] });
  assert.deepEqual(first.di, { 4: [30, 0, 0, 25] });
  const shown = wire.expand(first);
  assert.equal(shown.players[0]!.name, 'Hero');
  assert.deepEqual(first.ci, { 5: [0, 5000000, 'Kitty'] });
  assert.deepEqual(
    { kind: shown.companions[0]!.kind, act: shown.companions[0]!.act, name: shown.companions[0]!.name },
    { kind: 'pet', act: 'move', name: 'Kitty' },
  );
  assert.deepEqual(
    { name: shown.mobs[0]!.name, act: shown.mobs[0]!.act, left: shown.mobs[0]!.left },
    { name: 'Snail', act: 'move', left: true },
  );
  assert.equal(shown.drops[0]!.meso, 25);

  // Movement sends only the rows that moved; the browser keeps the rest.
  const moved = parse(viewer.frame(field(2, 52), at, 1033))!;
  assert.deepEqual(moved, { type: 'frame', t: 1033, p: [], m: [[9, 52, 0, 8, 1, 1]], c: [] });
  assert.equal(size, 8, 'the time, three bytes for the snail and an end to each kind');
  const after = wire.expand(moved);
  assert.equal(after.mobs[0]!.x, 52);
  assert.equal(after.players[0], shown.players[0]);
  assert.equal(after.drops.length + after.companions.length, 2);

  // Once nothing changes, one empty frame says so, then nothing goes out at all.
  const settled = parse(viewer.frame(field(3, 52), at, 1066))!;
  assert.deepEqual(settled, { type: 'frame', t: 1066, p: [], m: [], c: [] });
  assert.equal(wire.expand(settled).mobs[0], after.mobs[0]);
  assert.equal(viewer.frame(field(4, 52), at, 1100), undefined);
  // The viewer's own movement still goes out by itself.
  assert.deepEqual(parse(viewer.frame(field(4, 52), at, 1100, '[7]'))!.y, [7]);

  // A new look is resent; a monster that leaves view and returns is introduced again.
  const dressed = parse(viewer.frame(field(5, 52, 'b'), at, 1133))!;
  assert.deepEqual(dressed.pi, { 1: ['Hero', 0, 'b'] });
  assert.deepEqual(dressed.p, []);
  assert.equal(wire.expand(dressed).players[0]!.look, 'b');
  const left = parse(viewer.frame(field(6, 52, 'b', true), at, 1166))!;
  assert.deepEqual(left.mx, [9]);
  assert.deepEqual(wire.expand(left).mobs, []);
  const back = parse(viewer.frame(field(7, 60, 'b'), at, 1200))!;
  assert.deepEqual(back.mi, { 9: [100100, 'Snail', 8, 0] });
  assert.equal(wire.expand(back).mobs[0]!.x, 60);
});

test('numbers of any size come back as they were written', () => {
  const writer = new ByteWriter();
  const numbers = [
    0,
    1,
    -1,
    63,
    -64,
    64,
    5000,
    -5000,
    2_100_000_000,
    -(2 ** 30) - 7,
    2 ** 40,
    -(2 ** 40),
  ];
  writer.start();
  for (const n of numbers) writer.number(n);
  writer.count(1_800_000_000_000);
  const reader = new ByteReader(writer.finish());
  for (const n of numbers) assert.equal(reader.number(), n);
  assert.equal(reader.count(), 1_800_000_000_000);
  assert.throws(() => reader.count(), /ends early/);
});

test('unchanged groups share arrays without mutating older snapshots across removal and reset', () => {
  const viewer = new Viewer(),
    wire = new Expander();
  const read = (f: FieldFrame) => wire.expand(wire.read(viewer.frame(f, { x: 0, y: 0 }, f.stamp)!));
  const a = read(field(1, 50));
  const b = read(field(2, 55));
  assert.equal(a.players, b.players);
  assert.equal(a.drops, b.drops);
  assert.notEqual(a.mobs, b.mobs);
  const empty = field(3, 60);
  empty.drops = [];
  empty.players = [];
  const c = read(empty);
  assert.equal(c.players.length + c.drops.length, 0);
  assert.equal(b.players.length + b.drops.length, 2);
  wire.reset();
  viewer.reset();
  const d = read(field(4, 80, 'new'));
  assert.equal(d.players[0]?.look, 'new');
  assert.equal(a.players[0]?.look, 'a');
  assert.equal(a.mobs[0]?.x, 50);
});

test('published rows stay immutable and drops age for newly arrived viewers', async (t) => {
  const { world } = await import('./world.ts');
  const { fieldFrame } = await import('../src/browser/frames.ts');
  let now = 10000;
  const { add } = await world(t, ':memory:', () => now);
  const p = await add('Walker');
  const f = p.field;
  f.drop(0, 0, { x: 1, y: 0 }, 0, 10, undefined, { x: 4, y: 5 });
  const m = f.summon(100100, { x: 10, y: 2 }, 0)!;
  const first = fieldFrame(f, p.data, 1),
    second = fieldFrame(f, p.data, 2);
  assert.equal(first.mobs[0], second.mobs[0]);
  assert.equal(first.drops[0], second.drops[0]);
  assert.equal(first.players[0], second.players[0]);
  const hp = m.hp;
  m.hp--;
  p.c.hair++;
  now += 1500;
  const third = fieldFrame(f, p.data, 3);
  assert.notEqual(third.players[0]?.info, first.players[0]?.info);
  assert.equal(first.mobs[0]?.row?.[2], hp);
  assert.equal(third.mobs[0]?.row?.[2], hp - 1);
  assert.equal(JSON.parse(first.drops[0]!.info).length, 6);
  assert.equal(JSON.parse(third.drops[0]!.info).length, 4);
});

test('cached appearances track in-place changes, cash overrides, and mount removal', () => {
  const regular = { slot: -5, id: 1040002 },
    cash = { slot: 1, id: 1040003 };
  const c = { skin: 0, face: 20000, hair: 30030, items: [regular, cash] };
  assert.equal(lookKey(c), '0.20000.30030.1040002');
  cash.slot = -105;
  assert.equal(lookKey(c), '0.20000.30030.1040003');
  cash.id = 1040004;
  assert.equal(lookKey(c), '0.20000.30030.1040004');
  c.items.pop();
  assert.equal(lookKey(c, { mount: 1902000, saddle: 1912000 }), '0.20000.30030.1040002.1902000.1912000');
  assert.equal(lookKey(c), '0.20000.30030.1040002');
});
