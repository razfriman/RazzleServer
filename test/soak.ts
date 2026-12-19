import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { settings } from '../src/config.ts';
import { Runtime } from '../src/server/runtime.ts';
import { Client } from './client.ts';
import { In, Out } from '../src/protocol/opcodes.ts';
import { Writer } from '../src/protocol/packet.ts';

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
const server = await new Runtime(
  settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
).start(true);
const clients: Client[] = [],
  ids: number[] = [];
try {
  for (let i = 0; i < count; i++) {
    const login = await Client.open(server.endpoints[0]!.port);
    try {
      const name = 'Soak' + i;
      await login.register(name);
      const id = await login.create(name),
        client = await Client.open(await login.select(id));
      clients.push(client);
      ids.push(id);
      await client.load(id);
    } finally {
      login.close();
    }
  }
  const start = performance.now(),
    sample: number[] = [];
  let round = 0,
    next = 10000;
  while (performance.now() - start < seconds * 1000) {
    const time = performance.now(),
      x = round % 200;
    for (const c of clients) c.send(new Writer(In.PlayerMovement).u8(1).i16(x).i16(10).zeros(2));
    await Promise.all(
      clients.map(async (c, index) => {
        const seen = new Set<number>();
        while (seen.size < count - 1) {
          const r = await c.read(Out.RemotePlayerMove, true);
          const id = r.i32();
          assert(id !== ids[index] && ids.includes(id) && !seen.has(id));
          assert.equal(r.i16(), x);
          seen.add(id);
        }
      }),
    );
    const duration = performance.now() - time;
    sample.push(duration);
    round++;
    if (performance.now() - start >= next) {
      console.log(JSON.stringify({ round, ...server.snapshot() }));
      next += 10000;
    }
    await sleep(Math.max(1, 100 - duration));
  }
  assert.equal(server.channels[0]!.online.size, count);
  assert.equal(server.metrics.failures + server.metrics.protocolErrors + server.metrics.slowReaders, 0);
  sample.sort((a, b) => a - b);
  console.log(
    JSON.stringify({
      count,
      seconds,
      deliveries: round * count * (count - 1),
      roundP95Ms: sample[Math.ceil(round * 0.95) - 1],
      ...server.snapshot(),
    }),
  );
} finally {
  for (const c of clients) c.close();
  await server.close();
}
