// Sign in a crowd of browser players on one map and check every chat line
// reaches everyone. Usage: node test/smoke.ts [players 2-100]
import { strict as assert } from 'node:assert';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Runtime } from '../src/server/runtime.ts';
import { player } from './web.ts';

const count = Number(process.argv[2] ?? 32);
if (!Number.isInteger(count) || count < 2 || count > 100)
  throw Error('Pass a player count from 2 through 100');
const server = new Runtime(
  settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
).start();
const web = await startBrowser(server, 0);
const players: Awaited<ReturnType<typeof player>>[] = [];
const delay = monitorEventLoopDelay({ resolution: 10 });
delay.enable();
const started = performance.now();
try {
  // Limit simultaneous password hashes independently of connected players.
  for (let i = 0; i < count; i += 8)
    players.push(
      ...(await Promise.all(
        Array.from({ length: Math.min(8, count - i) }, (_, j) =>
          player(web.port, 'Tester' + (i + j), true, 60000),
        ),
      )),
    );
  assert.equal(server.channels[0]!.online.size, count);
  const joined = performance.now();
  for (const p of players) p.send({ type: 'chat', text: 'ready' });
  await Promise.all(
    players.map(async (p) => {
      const seen = new Set<string>();
      while (seen.size < count) seen.add((await p.read('chat', (c) => c.text === 'ready')).name);
    }),
  );
  console.log(
    JSON.stringify({
      players: count,
      deliveries: count * count,
      loginMs: Math.round(joined - started),
      chatMs: Math.round(performance.now() - joined),
      eventLoopP99Ms: Math.round(delay.percentile(99) / 1e6),
    }),
  );
} finally {
  delay.disable();
  for (const p of players) p.ws.close();
  await web.close();
  server.close();
}
