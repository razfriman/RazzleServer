import assert from 'node:assert/strict';
import test from 'node:test';
import type { Mob } from '../src/game/field.ts';
import type { MobInfo } from '../src/game/data.ts';
import { Herd, act, gait } from '../src/browser/mobs.ts';
import type { Point } from '../src/browser/messages.ts';

const floor = { x: 0, y: 0, x2: 400, y2: 0, id: 1 };
function mob(x = 200, oid = 1): Mob {
  return {
    oid,
    spawn: { MapleId: 100100, Position: { X: x, Y: 0 } },
    info: { Level: 1, MaxHealth: 8 } as MobInfo,
    hp: 8,
    damage: new Map(),
    position: { x, y: 0 },
    stance: 4,
    foothold: 1,
  };
}
function run(herd: Herd, mobs: Mob[], from: number, ms: number, each?: (now: number) => void) {
  let now = from;
  for (let i = 0; i < ms / (1000 / 30); i++) {
    now += 1000 / 30;
    each?.(now);
    herd.step(mobs, now, 1 / 30);
  }
  return now;
}

test('monster speed follows the client speed stat', () => {
  assert.equal(Math.round(gait(-65).speed), 27);
  assert.equal(Math.round(gait(0).speed), 78);
  assert.equal(gait(0, 0, ['stand']).move, false);
});

test('monsters alternate standing and walking at their own speed', () => {
  const m = mob();
  const herd = new Herd(
    [floor],
    [],
    () => gait(-65),
    () => undefined,
  );
  const seen = new Set<string>();
  let fastest = 0,
    last = m.position.x;
  run(herd, [m], 0, 30000, () => {
    seen.add(act(m.stance));
    fastest = Math.max(fastest, Math.abs(m.position.x - last));
    last = m.position.x;
  });
  assert.ok(seen.has('stand') && seen.has('move'));
  // About 27 pixels a second is under one pixel per 30 Hz tick, plus rounding.
  assert.ok(fastest <= 2, `moved ${fastest} in one tick`);
  assert.ok(m.position.x >= 0 && m.position.x <= 400 && m.position.y === 0);
});

test('monsters turn at the ends of their platform and at walls', () => {
  const m = mob(380);
  const herd = new Herd(
    [floor],
    [{ x: 100, y1: -100, y2: 0 }],
    () => gait(100),
    () => undefined,
  );
  let low = Infinity,
    high = -Infinity;
  run(herd, [m], 0, 60000, () => {
    low = Math.min(low, m.position.x);
    high = Math.max(high, m.position.x);
  });
  assert.ok(high <= 400, `walked off the end at ${high}`);
  assert.ok(low >= 100, `walked through the wall at ${low}`);
});

test('a hit monster flinches, then follows its attacker', () => {
  const m = mob(100);
  const attacker: Point = { x: 300, y: 0 };
  const herd = new Herd(
    [floor],
    [],
    () => gait(0),
    (id) => (id === 7 ? attacker : undefined),
  );
  let now = run(herd, [m], 0, 500);
  // A blow hard enough to knock it back.
  m.hitAt = m.knockAt = now;
  m.hitBy = 7;
  now = run(herd, [m], now, 100);
  assert.equal(act(m.stance), 'hit');
  run(herd, [m], now, 5000);
  assert.ok(Math.abs(m.position.x - attacker.x) < 20, `stopped at ${m.position.x}`);
  assert.equal(!!(m.stance & 1), false, 'faces the attacker on its right');
});

test('a monster spawned above its platform settles onto it and walks', () => {
  const m = mob(200);
  m.position = { x: 200, y: -40 };
  const herd = new Herd(
    [floor],
    [],
    () => gait(0),
    () => undefined,
  );
  let travel = 0,
    last = 200;
  run(herd, [m], 0, 20000, () => {
    travel += Math.abs(m.position.x - last);
    last = m.position.x;
  });
  assert.equal(m.position.y, 0);
  assert.ok(travel > 100, `only moved ${travel}`);
});
