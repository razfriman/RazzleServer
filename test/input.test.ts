import assert from 'node:assert/strict';
import test from 'node:test';
import { Input, padButtons } from '../src/client/input.ts';
import { Keymap, type Binding } from '../src/client/keys.ts';
import { Predictor } from '../src/client/predict.ts';

function controls() {
  const ran: Binding[] = [];
  const waits: number[] = [];
  const state = { cooldown: 0, landing: 0, moved: 0 };
  const input = new Input({
    run: (b) => ran.push(b),
    move: () => state.moved++,
    waiting: (ms) => waits.push(ms),
    falling: (now) => now < state.landing,
    cooldown: (_, now) => Math.max(0, state.cooldown - now),
  });
  return { input, state, ran, waits };
}
const attack: Binding = { t: 'act', k: 'attack' };
const loot: Binding = { t: 'act', k: 'loot' };
const jump: Binding = { t: 'act', k: 'jump' };
const skill: Binding = { t: 'skill', id: 1001004 };

test('keyboard, controller and pointer share a repeat clock and release independently', () => {
  const { input, ran } = controls();
  const map = new Keymap();
  map.set('KeyX', loot);
  input.press('KeyX', map.get('KeyX')!, 0);
  input.press('pointer:1', attack, 10);
  input.press('Pad2', map.get('Pad2')!, 15);
  input.release('pointer:1');
  assert.deepEqual(ran, [loot, attack]);
  assert.equal(input.next, 95);
  input.tick(95);
  input.release('KeyX');
  assert.equal(input.next, 385);
  input.tick(1000);
  assert.deepEqual(ran, [loot, attack, loot, attack]);
  assert.equal(input.next, 1375);
  input.release('Pad2');
  assert.equal(input.next, Infinity);
});

test('different movement sources survive portals, release, down+jump and reset', () => {
  const { input, state, ran } = controls();
  input.press('KeyS', { t: 'act', k: 'down' }, 0);
  input.press('Pad13', { t: 'act', k: 'down' }, 0);
  input.release('KeyS');
  input.press('Space', jump, 10);
  input.press('KeyX', attack, 25);
  assert.equal(state.moved, 1);
  assert.deepEqual(ran, [{ t: 'act', k: 'drop' }, attack]);
  input.clear(true);
  assert.equal(input.has('down'), true);
  assert.equal(input.has('attack'), false);
  assert.equal(input.next, Infinity);
  input.clear();
  assert.equal(input.has('down'), false);
});

test('a late attack tap fires once on the deadline, early or stale taps never replay', () => {
  const { input, ran } = controls();
  for (const now of [0, 80, 310, 320]) {
    input.press('KeyX', attack, now);
    input.release('KeyX');
  }
  input.tick(374);
  assert.equal(ran.length, 1);
  input.tick(375);
  assert.deepEqual(ran, [attack, attack]);
  assert.equal(input.next, Infinity);
  input.press('click', attack, 675);
  input.release('click');
  input.tick(1100);
  assert.equal(ran.length, 2);
});

test('server cooldowns defer held skills, report early taps and honor the last 110 ms', () => {
  const { input, ran, state, waits } = controls();
  state.cooldown = 750;
  input.press('KeyV', skill, 0);
  input.release('KeyV');
  assert.equal(input.next, Infinity);
  assert.deepEqual(waits, [750]);
  input.press('click', skill, 650);
  input.release('click');
  input.tick(750);
  assert.deepEqual(ran, [skill]);
  input.press('KeyV', skill, 1250);
  state.cooldown = 2500;
  input.tick(1625);
  assert.equal(input.next, 2500);
  input.clear();
  input.tick(2500);
  assert.deepEqual(ran, [skill, skill]);
});

test('a jump just before landing survives release, expires mid-fall and clears on a field change', () => {
  const { input, state, ran } = controls();
  state.landing = 100;
  input.press('Pad0', jump, 0);
  input.release('Pad0');
  input.tick(72);
  assert.equal(ran.length, 0);
  input.tick(104);
  assert.deepEqual(ran, [jump]);
  state.landing = 500;
  input.press('Pad0', jump, 250);
  input.tick(370);
  assert.equal(input.next, Infinity);
  input.release('Pad0');
  input.press('Pad0', jump, 490);
  input.clear(true);
  input.tick(500);
  assert.equal(ran.length, 1);
});

test('a predicted landing can be sampled without issuing numbered inputs', () => {
  const p = new Predictor([{ id: 1, x: 0, x2: 200, y: 0, y2: 0 }], [], []);
  p.correct([0, 0, 50, -5, 0, 100, 0, 0, 0, 0, 0, 100, 100, 0], 0);
  assert.equal(p.falling(0), true);
  assert.equal(p.falling(100), false);
  assert.equal(p.last, 0);
  assert.equal(p.input('jump', 0, 100).jumped, true);
});

test('controller stick combines with buttons and uses hysteresis at the threshold', () => {
  const buttons = [{ pressed: true, touched: true, value: 1 }];
  const down = (1 << 13) | 1;
  assert.equal(padButtons({ buttons, axes: [0, 0.6] }, 0), down);
  assert.equal(padButtons({ buttons, axes: [0, 0.42] }, down), down);
  assert.equal(padButtons({ buttons, axes: [0, 0.29] }, down), 1);
  assert.equal(padButtons({ buttons, axes: [-1, 0] }, 0), 1 | (1 << 14));
});

test('layout import validates each binding before replacing anything, including reserved keys', () => {
  const map = new Keymap();
  map.set('KeyA', attack);
  map.bufferJumps = false;
  map.set('Pad0', undefined);
  map.set('ArrowUp', skill);
  const next = new Keymap();
  assert.ok(next.restore(map.serialize(), false));
  assert.deepEqual(next.get('KeyA'), attack);
  assert.equal(next.get('Pad0'), undefined);
  assert.equal(next.bufferJumps, false);
  assert.equal(next.get('ArrowUp'), undefined);
  for (const bindings of [
    { ArrowUp: attack },
    { Pad17: skill },
    { KeyX: { t: 'act', k: 'constructor' } },
    { KeyX: { t: 'face', n: -1 } },
    { KeyD: { t: 'skill', id: 0 } },
    null,
  ]) {
    assert.equal(next.restore(JSON.stringify({ version: 2, bindings }), false), false);
    assert.equal(next.serialize(), map.serialize());
  }
  next.reset();
  assert.equal(next.bufferJumps, true);
  assert.deepEqual(next.get('Pad0'), jump);
});

test('legacy key settings migrate per character and cleared defaults stay cleared', (t) => {
  const storage = new Map<string, string>();
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, value: string) => storage.set(k, value),
    },
  });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  storage.set('razzle.keys.v1.1', JSON.stringify({ KeyX: skill }));
  const map = new Keymap();
  map.load('1');
  assert.deepEqual(map.get('KeyX'), skill);
  assert.deepEqual(map.get('KeyA'), { t: 'act', k: 'left' });
  assert.deepEqual(map.get('Pad0'), jump);
  map.set('Pad0', undefined);
  map.load('2');
  assert.deepEqual(map.get('KeyX'), attack);
  map.load('1');
  assert.equal(map.get('Pad0'), undefined);
});
