import assert from 'node:assert/strict';
import test from 'node:test';
import { Viewer, type FieldFrame } from '../src/browser/frames.ts';
import type { FrameWire } from '../src/browser/messages.ts';
import { Expander } from '../src/client/wire.ts';

const entry = (id: number, x: number, row: string, info: string) => ({ id, x, y: 0, row, info });
function field(stamp: number, snailX: number, heroLook = 'a', far = false): FieldFrame {
  return {
    stamp,
    players: [entry(1, 0, '[1,0,0,0,0]', `["Hero",0,"${heroLook}"]`)],
    mobs: [entry(9, far ? 5000 : snailX, `[9,${far ? 5000 : snailX},0,8,1,1]`, '[100100,"Snail",8,0]')],
    drops: [entry(4, 30, '4', '[30,0,0,25]')],
    companions: [entry(5, 20, '[5,20,0,1,1]', '[0,5000000,"Kitty"]')],
  };
}
const parse = (s: string | undefined) => (s ? (JSON.parse(s) as FrameWire) : undefined);

test('frames carry static information once and skip repeats', () => {
  const viewer = new Viewer();
  const wire = new Expander();
  const at = { x: 0, y: 0 };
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

  // Movement sends only rows; the browser fills in the rest.
  const moved = parse(viewer.frame(field(2, 52), at, 1033))!;
  assert.equal(moved.pi ?? moved.mi ?? moved.di, undefined);
  assert.equal(wire.expand(moved).mobs[0]!.x, 52);

  // A frame that repeats the last goes out once more, then not at all.
  assert(viewer.frame(field(3, 52), at, 1066));
  assert.equal(viewer.frame(field(4, 52), at, 1100), undefined);

  // A new look is resent; a monster that leaves view and returns is introduced again.
  assert.deepEqual(parse(viewer.frame(field(5, 52, 'b'), at, 1133))!.pi, { 1: ['Hero', 0, 'b'] });
  assert.deepEqual(parse(viewer.frame(field(6, 52, 'b', true), at, 1166))!.m, []);
  const back = parse(viewer.frame(field(7, 60, 'b'), at, 1200))!;
  assert.deepEqual(back.mi, { 9: [100100, 'Snail', 8, 0] });
});
