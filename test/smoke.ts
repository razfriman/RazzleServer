import { strict as assert } from 'node:assert';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { settings } from '../src/config.ts';
import { Runtime } from '../src/server/runtime.ts';
import { Writer } from '../src/protocol/packet.ts';
import { In, Out } from '../src/protocol/opcodes.ts';
import { Client } from './client.ts';

const count = Number(process.argv[2] ?? 32);
if (!Number.isInteger(count) || count < 2 || count > 100)
  throw Error('Pass a player count from 2 through 100');
const server = await new Runtime(
  settings.parse({
    Database: ':memory:',
    Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }],
  }),
).start(true);
const clients: Client[] = [];
const delay = monitorEventLoopDelay({ resolution: 10 });
delay.enable();
const started = performance.now();
try {
  const enter = async (i: number) => {
    const login = await Client.open(server.endpoints[0]!.port);
    const name = 'Tester' + i;
    try {
      await login.register(name);
      const id = await login.create(name);
      const port = await login.select(id);
      const game = await Client.open(port);
      clients.push(game);
      await game.load(id);
    } finally {
      login.close();
    }
  };
  // Limit simultaneous password hashes independently of connected players.
  for (let i = 0; i < count; i += 8)
    await Promise.all(Array.from({ length: Math.min(8, count - i) }, (_, j) => enter(i + j)));
  assert.equal(server.channels[0]!.online.size, count);
  const joined = performance.now();
  for (const client of clients) client.send(new Writer(In.PlayerChat).string('ready'));
  await Promise.all(
    clients.map(async (client) => {
      const seen = new Set<number>();
      for (let i = 0; i < count; i++) seen.add((await client.read(Out.RemotePlayerChat, true)).i32());
      assert.equal(seen.size, count);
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
  for (const c of clients) c.close();
  await server.close();
}
