// Compare revisions under the same Node version and machine load.
// Timings are diagnostics, not CI thresholds.
import assert from 'node:assert/strict';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Out } from '../src/protocol/opcodes.ts';
import { Reader, Writer } from '../src/protocol/packet.ts';
import { Runtime } from '../src/server/runtime.ts';
import { player } from './web.ts';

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
  // Count distinct backing stores held by 20k small serialized packets, including
  // slab slack. This excludes JS object overhead and temporary allocations.
  const stores = new Set<ArrayBufferLike>();
  for (let i = 0; i < 20000; i++) stores.add(packet().buffer);
  results.retainedBytesPerPacket = Math.round([...stores].reduce((n, b) => n + b.byteLength, 0) / 20000);
}
// Sixteen browser players on one map, one walking. Measures how evenly the
// 30 Hz frames arrive and how many bytes each player receives a second.
async function loopback() {
  const server = new Runtime(
    settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
  ).start();
  const web = await startBrowser(server, 0);
  const players: Awaited<ReturnType<typeof player>>[] = [];
  try {
    for (let i = 0; i < 16; i += 4)
      players.push(
        ...(await Promise.all([0, 1, 2, 3].map((j) => player(web.port, 'Bench' + (i + j), true)))),
      );
    const watcher = players[1]!;
    const gaps: number[] = [];
    const bytes = server.metrics.outboundBytes;
    const started = performance.now();
    let last = 0;
    players[0]!.send({ type: 'walk', dir: 1 });
    for (let i = 0; i < 150; i++) {
      await watcher.read('frame');
      const now = performance.now();
      if (last) gaps.push(now - last);
      last = now;
      if (i === 75) players[0]!.send({ type: 'walk', dir: -1 });
    }
    const seconds = (performance.now() - started) / 1000;
    results.frameGapP50Us = Math.round(percentile(gaps, 0.5) * 1000);
    results.frameGapP95Us = Math.round(percentile(gaps, 0.95) * 1000);
    results.bytesPerPlayerSecond = Math.round(
      (server.metrics.outboundBytes - bytes) / players.length / seconds,
    );
  } finally {
    for (const p of players) p.ws.close();
    await web.close();
    server.close();
  }
}
codec();
await loopback();
console.log(JSON.stringify(results));
