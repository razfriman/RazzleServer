// Compare revisions under the same Node version and machine load.
// Timings are diagnostics, not CI thresholds.
import { performance } from 'node:perf_hooks';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Runtime } from '../src/server/runtime.ts';
import { player } from './web.ts';

const results: Record<string, number> = {};
function percentile(samples: number[], p: number) {
  return samples.sort((a, b) => a - b)[Math.ceil(samples.length * p) - 1]!;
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
// Twenty-four browser players hunting on Henesys Hunting Ground I (about 40
// monsters), walking, jumping and attacking. Measures how busy the server
// is and how many bytes each player receives a second.
async function hunt() {
  const server = new Runtime(
    settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
  ).start();
  const web = await startBrowser(server, 0);
  const players: Awaited<ReturnType<typeof player>>[] = [];
  try {
    for (let i = 0; i < 24; i += 6)
      players.push(
        ...(await Promise.all(
          [0, 1, 2, 3, 4, 5].map((j) => player(web.port, 'Hunter' + (i + j), true, 120000)),
        )),
      );
    for (const p of server.channels[0]!.online.values()) p.warp(104040000);
    await new Promise((r) => setTimeout(r, 1500));
    const bytes = server.metrics.outboundBytes;
    const busy = performance.eventLoopUtilization();
    const started = performance.now();
    let tick = 0;
    const driver = setInterval(() => {
      tick++;
      players.forEach((p, i) => {
        if ((tick + i) % 20 === 0)
          p.send({ type: 'walk', dir: (((tick / 20 + i) % 3) - 1) as -1 | 0 | 1 });
        if ((tick + i) % 7 === 0) p.send({ type: 'action', key: 'attack' });
        if ((tick + i) % 45 === 0) p.send({ type: 'action', key: 'jump' });
      });
    }, 100);
    await new Promise((r) => setTimeout(r, 10000));
    clearInterval(driver);
    const seconds = (performance.now() - started) / 1000;
    // The players' own sockets share this process, so this overstates the server alone.
    results.huntEventLoopPercent =
      Math.round(performance.eventLoopUtilization(busy).utilization * 1000) / 10;
    results.huntBytesPerPlayerSecond = Math.round(
      (server.metrics.outboundBytes - bytes) / players.length / seconds,
    );
  } finally {
    for (const p of players) p.ws.terminate();
    await web.close();
    server.close();
  }
}
await loopback();
await hunt();
console.log(JSON.stringify(results));
