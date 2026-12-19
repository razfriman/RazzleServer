// Keep a crowd of browser players walking and chatting for a while and check
// nothing fails or falls behind. Usage: node test/soak.ts [players] [seconds]
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Runtime } from '../src/server/runtime.ts';
import { player } from './web.ts';

const count = Number(process.argv[2] ?? 16),
  seconds = Number(process.argv[3] ?? 60);
if (
  !Number.isInteger(count) ||
  count < 2 ||
  count > 100 ||
  !Number.isInteger(seconds) ||
  seconds < 1 ||
  seconds > 86400
)
  throw Error('Expected 2–100 players and 1–86400 seconds');
const server = new Runtime(
  settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
).start();
const web = await startBrowser(server, 0);
const players: Awaited<ReturnType<typeof player>>[] = [];
try {
  for (let i = 0; i < count; i++)
    players.push(await player(web.port, 'Soak' + i, true, (seconds + 120) * 1000));
  const start = performance.now(),
    sample: number[] = [];
  let round = 0,
    next = 10000;
  while (performance.now() - start < seconds * 1000) {
    const time = performance.now(),
      text = 'round ' + round;
    for (const p of players) {
      p.send({ type: 'walk', dir: round % 4 < 2 ? 1 : -1 });
      p.send({ type: 'chat', text });
    }
    await Promise.all(
      players.map(async (p) => {
        const seen = new Set<string>();
        while (seen.size < count) seen.add((await p.read('chat', (c) => c.text === text)).name);
      }),
    );
    const duration = performance.now() - time;
    sample.push(duration);
    round++;
    if (performance.now() - start >= next) {
      console.log(JSON.stringify({ round, ...server.snapshot() }));
      next += 10000;
    }
    // Chat allows one line every 250 ms per player.
    await sleep(Math.max(1, 300 - duration));
  }
  assert.equal(server.channels[0]!.online.size, count);
  assert.equal(server.metrics.failures + server.metrics.protocolErrors + server.metrics.slowReaders, 0);
  sample.sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      count,
      seconds,
      deliveries: round * count * count,
      roundP95Ms: sample[Math.ceil(round * 0.95) - 1],
      ...server.snapshot(),
    }),
  );
} finally {
  for (const p of players) p.ws.close();
  await web.close();
  server.close();
}
