import assert from 'node:assert/strict';
import test from 'node:test';
import type { Ladder, Line, OwnWire } from '../src/browser/messages.ts';
import { Motion, TICKS } from '../src/client/physics.ts';
import { Predictor, type MoveKind } from '../src/client/predict.ts';

const lines: Line[] = [
  { x: -600, y: 0, x2: 0, y2: 0, id: 1 },
  { x: 0, y: 0, x2: 300, y2: 90, id: 2 },
  { x: 300, y: 90, x2: 900, y2: 90, id: 3 },
  { x: -200, y: -60, x2: 100, y2: -60, id: 4 },
  { x: 380, y: -160, x2: 600, y2: -160, id: 5 },
];
const ladders: Ladder[] = [{ id: 1, x: 450, y1: -160, y2: 80, rope: false }];
const step = 1000 / TICKS;

/**
 * A server and a page with a connection between them, on a clock of their own.
 * Each message takes `lag` plus up to `jitter`, but none overtakes another.
 */
function link(lag: number, jitter: number, offset = 11) {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const server = new Motion(lines, { x: 0, y: -10 }, ladders);
  const page = new Predictor(lines, ladders, []);
  const up: { at: number; n: number; kind: MoveKind; dir: number }[] = [];
  const down: { at: number; own: OwnWire }[] = [];
  let now = 0,
    next = 0,
    reached = 0,
    since = 0,
    last = '';
  const due = (queue: { at: number }[]) =>
    Math.max(queue.at(-1)?.at ?? 0, now + lag + random() * jitter);
  function report() {
    const s = server.save();
    const key = [reached, s.dir, s.vdir, s.speed].join();
    if (key === last && since % 15) return;
    last = key;
    down.push({
      at: due(down),
      own: [
        reached,
        since,
        s.x,
        s.y,
        s.vx,
        s.vy,
        s.floor,
        s.climb,
        s.dir,
        s.vdir,
        s.left ? 1 : 0,
        s.speed,
        s.jumpPower,
        0,
      ],
    });
  }
  report();
  return {
    server,
    page,
    press(kind: MoveKind, dir = 0) {
      up.push({ at: due(up), n: page.input(kind, dir, now + offset).n, kind, dir });
    },
    act: () => page.at(now + offset)?.act,
    /** Let this many milliseconds pass; returns where the page drew the character at each. */
    run(ms: number) {
      const drawn: { x: number; y: number }[] = [];
      for (const end = now + ms; now < end; now++) {
        while (up[0] && up[0].at <= now) {
          const { n, kind, dir } = up.shift()!;
          reached = n;
          since = 0;
          if (kind === 'walk') server.dir = dir;
          else if (kind === 'climb') {
            server.vdir = dir;
            server.grab();
          } else server.jump(kind === 'drop');
        }
        if (now >= next) {
          next += step;
          server.step(1 / TICKS);
          since++;
          report();
        }
        while (down[0] && down[0].at <= now) page.correct(down.shift()!.own, now + offset);
        const p = page.at(now + offset);
        if (p) drawn.push(p);
      }
      return drawn;
    },
  };
}

test('your own character moves at once and ends where the server puts it', () => {
  for (const [lag, jitter] of [
    [0, 0],
    [40, 10],
    [120, 60],
  ] as const) {
    const net = link(lag, jitter);
    const from = net.run(500).at(-1)!;
    net.press('walk', 1);
    // Well before the server can have answered, the page already shows it.
    assert(net.run(80).at(-1)!.x > from.x + 2, `moves at once at ${lag} ms`);
    let path = net.run(700);
    net.press('jump');
    path = path.concat(net.run(900));
    net.press('walk', 0);
    net.press('walk', -1);
    path = path.concat(net.run(600));
    net.press('drop');
    path = path.concat(net.run(300));
    net.press('walk', 0);
    path = path.concat(net.run(1500));
    const shown = path.at(-1)!;
    assert(Math.abs(shown.x - net.server.x) < 0.5, `x at ${lag} ms: ${shown.x} and ${net.server.x}`);
    assert(Math.abs(shown.y - net.server.y) < 0.5, `y at ${lag} ms: ${shown.y} and ${net.server.y}`);
    // Falling covers 0.7 a millisecond; no step on the way is a visible jump.
    for (let i = 1; i < path.length; i++)
      assert(Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.y - path[i - 1]!.y) < 4);
  }
});

test('on a steady connection the page rarely needs correcting', () => {
  const net = link(60, 0);
  net.run(500);
  const before = net.page.corrections;
  for (let i = 0; i < 6; i++) {
    net.press('walk', i % 2 ? -1 : 1);
    net.run(700);
    net.press('jump');
    net.run(700);
  }
  // A key can fall into the tick beside the server's, which is put right once.
  assert(net.page.corrections - before <= 12, String(net.page.corrections - before));
});

test('the page climbs, and takes the word of the server when it is thrown or sent elsewhere', () => {
  const net = link(80, 20);
  net.run(400);
  net.press('walk', 1);
  while (net.server.x < 440) net.run(10);
  net.press('walk', 0);
  net.press('climb', -1);
  net.run(400);
  assert.equal(net.act(), 'ladder');
  net.run(3000);
  assert.equal(net.server.floor, 5);
  net.press('climb', 0);
  net.run(500);
  net.server.knock(net.server.x + 10);
  const thrown = net.run(1500).at(-1)!;
  assert(Math.abs(thrown.x - net.server.x) < 0.5);
  net.server.restore({ ...net.server.save(), x: -500, y: 0, floor: 1, vx: 0, vy: 0 });
  assert(Math.abs(net.run(900).at(-1)!.x + 500) < 0.5);
});
