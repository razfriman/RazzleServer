import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Sharpness } from '../src/client/sharpness.ts';

/** Play for a while on a device whose frames take as long as cost says. */
function play(s: Sharpness, density: number, cost: (drawn: number) => number, frames = 3000) {
  for (let i = 0; i < frames; i++) s.frame(cost(Math.min(density, s.cap)), density);
  return Math.min(density, s.cap);
}

test('a smooth screen keeps every pixel', () => {
  assert.equal(
    play(new Sharpness(), 2, () => 16.7),
    2,
  );
});
test('the densest screens and zoomed pages get every pixel too', () => {
  for (const density of [2.2, 3, 4])
    assert.equal(
      play(new Sharpness(), density, () => 16.7),
      density,
    );
});
test('a device that cannot fill its screen in time draws fewer pixels until it can', () => {
  assert.equal(
    play(new Sharpness(), 2, (d) => 10 * d * d),
    1.5,
  );
  assert.equal(
    play(new Sharpness(), 3, (d) => 25 * d * d),
    1,
  );
});
test('fewer pixels are given up when they do not help', () => {
  const s = new Sharpness();
  assert.equal(
    play(s, 2, () => 33.3),
    2,
  );
  // And it does not keep trying.
  let changed = false;
  play(s, 2, (d) => ((changed ||= d !== 2), 33.3));
  assert.ok(!changed);
});
test('a screen of ordinary density has nothing to give up', () => {
  assert.equal(
    play(new Sharpness(), 1, () => 50),
    1,
  );
});
test('one slow stretch, a hidden tab or a field loading changes nothing', () => {
  const s = new Sharpness();
  play(s, 2, () => 40, 130);
  play(s, 2, () => 16.7, 300);
  play(s, 2, () => 1000, 500);
  for (let i = 0; i < 20; i++) {
    s.rest();
    play(s, 2, () => 40, 150);
  }
  assert.equal(Math.min(2, s.cap), 2);
});
