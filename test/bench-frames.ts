// Isolate encoding and browser-side expansion from sockets, rendering and AI.
// Run the same workload on both revisions. The byte counts should agree.
import { fieldFrame, Viewer } from '../src/browser/frames.ts';
import { Expander } from '../src/client/wire.ts';
import { Channel } from '../src/game/field.ts';
import { Player } from '../src/game/player.ts';
import { Store } from '../src/server/store.ts';
import { character, config, data, loot } from './world.ts';

let clock = 0;
const channel = new Channel(config.Worlds[0]!, 0, data, loot, undefined, () => clock);
const store = new Store(':memory:');
const field = channel.field(config.DefaultMapId)!;
const viewers = Array.from({ length: 64 }, (_, i) => {
  const c = character('Bench' + i);
  c.id = i + 1;
  const player = new Player({
    character: c,
    store,
    channel,
    config,
    admin: false,
    send: () => {},
    lookup: () => undefined,
  });
  field.join(player);
  player.body.position = { x: i * 6, y: 0 };
  return new Viewer();
});
for (let i = 0; i < 60; i++) field.summon(100100, { x: i * 4, y: 0 }, 0);
for (let i = 0; i < 150; i++) field.drop(0, 0, { x: i * 3, y: 0 }, 0, 100);
const at = { x: 0, y: 0 };
const samples: Uint8Array[] = [];
let bytes = 0;
function run(start: number, end: number) {
  for (let tick = start; tick < end; tick++) {
    clock = tick * 33;
    for (const p of field.players.values())
      if (p.c.id % 8 === 0) p.body.position.x = (tick + p.c.id) % 400;
    for (const m of field.mobs.values()) if (m.oid % 4 === 0) m.position.x = (tick + m.oid) % 400;
    const snapshot = fieldFrame(field, data, tick);
    for (const viewer of viewers) {
      const packet = viewer.frame(snapshot, at, clock)!;
      if (viewer === viewers[0]) samples.push(packet);
      bytes += packet.length;
    }
  }
}
run(0, 200);
const start = performance.now();
run(200, 2200);
const encodeMs = (performance.now() - start) / 2000;
function playback() {
  const wire = new Expander();
  for (const sample of samples) wire.expand(wire.read(sample));
}
playback();
const decoding = performance.now();
for (let i = 0; i < 10; i++) playback();
const decodeUs = ((performance.now() - decoding) * 1000) / (samples.length * 10);
console.log({
  players: field.players.size,
  mobs: field.mobs.size,
  drops: field.drops.size,
  bytes,
  encodeMs,
  decodeUs,
});
store.close();
