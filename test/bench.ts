// Compare revisions under the same Node version and machine load.
// Timings are diagnostics, not CI thresholds.
import assert from 'node:assert/strict';
import { settings } from '../src/config.ts';
import { In, Out } from '../src/protocol/opcodes.ts';
import { Reader, Writer } from '../src/protocol/packet.ts';
import { Stream } from '../src/protocol/transport.ts';
import { Runtime } from '../src/server/runtime.ts';
import { Client } from './client.ts';

const results: Record<string, number> = {};
function percentile(samples: number[], p: number) {
  return samples.sort((a, b) => a - b)[Math.ceil(samples.length * p) - 1]!;
}
function measure(name: string, iterations: number, work: () => number) {
  let check = 0;
  const samples = [];
  for (let round = 0; round < 9; round++) {
    const start = performance.now();
    for (let i = 0; i < iterations; i++) check += work();
    if (round >= 2) samples.push(((performance.now() - start) * 1e6) / iterations);
  }
  assert(check > 0);
  results[name + 'Ns'] = Math.round(percentile(samples, 0.5));
}

function packet() {
  return new Writer(Out.RemotePlayerChat)
    .i32(732)
    .bool(false)
    .string('Meet at the training grounds!')
    .bool(true)
    .build();
}
function codec() {
  const plain = packet();
  measure('read', 150000, () => {
    const r = new Reader(plain);
    return r.u8() + r.i32() + r.u8() + r.string().length + r.u8();
  });
  measure('write', 100000, () => packet().length);
  const output = new Stream(42, true);
  measure('encode', 50000, () => output.encode(plain)[4]!);
  const batch = 64;
  const stream = new Stream(42, true);
  const wire = Buffer.concat(Array.from({ length: batch }, () => stream.encode(plain)));
  measure('decodeBatch', 700, () => {
    let sum = 0;
    for (const payload of new Stream(42, true).receive(wire)) sum += payload[0]!;
    return sum;
  });
  results.decodeNs = Math.round(results.decodeBatchNs! / batch);
  delete results.decodeBatchNs;
  // Count distinct backing stores held by 20k small serialized packets, including
  // slab slack. This excludes JS object overhead and temporary allocations.
  const stores = new Set<ArrayBufferLike>();
  for (let i = 0; i < 20000; i++) stores.add(packet().buffer);
  results.retainedBytesPerPacket = Math.round([...stores].reduce((n, b) => n + b.byteLength, 0) / 20000);
}
async function loopback() {
  const server = await new Runtime(
    settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
  ).start(true);
  const clients: Client[] = [];
  const ids: number[] = [];
  try {
    for (let i = 0; i < 16; i++) {
      const login = await Client.open(server.endpoints[0]!.port);
      try {
        const name = 'Bench' + i;
        await login.register(name);
        const id = await login.create(name);
        const client = await Client.open(await login.select(id));
        clients.push(client);
        ids.push(id);
        await client.load(id);
      } finally {
        login.close();
      }
    }
    const sender = clients[0]!;
    const peers = clients.slice(1);
    const info = new Writer(In.PlayerInformation).i32(ids[0]!);
    // Drain initial field and controller messages before measuring.
    await Promise.all(
      clients.map(async (c) => {
        c.send(info);
        await c.read(Out.PlayerInformation, true);
      }),
    );
    const latency: number[] = [];
    for (let i = 0; i < 230; i++) {
      const start = performance.now();
      sender.send(info);
      assert.equal((await sender.read(Out.PlayerInformation)).i32(), ids[0]);
      if (i >= 30) latency.push(performance.now() - start);
    }
    const burst = Array.from({ length: 20 }, (_, i) =>
      new Writer(In.PlayerMovement)
        .u8(1)
        .i16(i)
        .i16(10)
        .u8(1)
        .u8(0)
        .i16(i)
        .i16(10)
        .zeros(4)
        .i16(1)
        .u8(2)
        .i16(200)
        .u8(0),
    );
    const durations: number[] = [];
    for (let i = 0; i < 26; i++) {
      const start = performance.now();
      sender.send(...burst);
      await Promise.all(
        peers.map(async (c) => {
          for (let j = 0; j < burst.length; j++) {
            const r = await c.read(Out.RemotePlayerMove);
            assert.equal(r.i32(), ids[0]);
            assert.equal(r.i16(), j);
          }
        }),
      );
      if (i >= 3) durations.push(performance.now() - start);
    }
    results.rttP50Us = Math.round(percentile(latency, 0.5) * 1000);
    results.rttP95Us = Math.round(percentile(latency, 0.95) * 1000);
    results.burstP50Us = Math.round(percentile(durations, 0.5) * 1000);
    results.burstP95Us = Math.round(percentile(durations, 0.95) * 1000);
  } finally {
    for (const client of clients) client.close();
    await server.close();
  }
}
codec();
await loopback();
console.log(JSON.stringify(results));
