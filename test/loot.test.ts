import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Runtime } from '../src/server/runtime.ts';
import { player } from './web.ts';

test(
  'players drop items and mesos and sweep a floor of loot with the pickup key held',
  { timeout: 20000 },
  async (t) => {
    const runtime = await new Runtime(
      settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
    ).start();
    const host = await startBrowser(runtime, 0);
    const looter = await player(host.port, 'Looter', true);
    t.after(async () => {
      looter.ws.close();
      await host.close();
      await runtime.close();
    });
    const p = runtime.channels[0]!.online.get('looter')!;
    // Henesys Hunting Ground I has a long flat floor.
    p.warp(104040000);
    await looter.read('field');
    const field = p.field;
    // Its monsters would knock a level 1 player about: clear them away.
    field.respawn = false;
    for (const m of [...field.mobs.values()]) field.mobs.delete(m.oid);
    const held = (id: number) =>
      p.c.items.filter((i) => i.id === id && i.slot > 0).reduce((n, i) => n + i.quantity, 0);

    // Dropping mesos and part of a stack puts them on the field.
    p.money(5000 - p.c.meso);
    p.give(2000000, 10);
    looter.send({ type: 'dropMeso', amount: 1200 });
    const index = p.c.items.findIndex((i) => i.id === 2000000 && i.slot > 0);
    looter.send({ type: 'dropItem', index, quantity: 4 });
    await sleep(150);
    assert.equal(p.c.meso, 3800);
    assert.equal(held(2000000), 6);
    const mine = [...field.drops.values()];
    assert(mine.some((d) => !d.item && d.amount === 1200));
    assert(mine.some((d) => d.item === 2000000 && d.amount === 4));
    looter.send({ type: 'dropMeso', amount: 5 });
    await sleep(100);
    assert.equal(p.c.meso, 3800, 'fewer than 10 mesos cannot be dropped');

    // A row of loot ahead, 20 px apart, including one owned by someone else.
    const start = p.body.position;
    for (let i = 1; i <= 12; i++) field.drop(0, 0, { x: start.x + i * 20, y: start.y }, 4000000, 1);
    field.drop(999, 0, { x: start.x + 130, y: start.y }, 4000001, 1);
    const total = [...field.drops.values()].filter((d) => d.item === 4000000).length;
    assert.equal(total, 12);

    // Walk over it once with the pickup key held, as the browser repeats it.
    looter.send({ type: 'walk', dir: 1 });
    const loot = setInterval(() => looter.send({ type: 'action', key: 'loot' }), 95);
    await sleep(2600);
    clearInterval(loot);
    looter.send({ type: 'walk', dir: 0 });
    await sleep(100);
    assert(p.body.position.x > start.x + 240, 'walked past the row');
    assert.equal(held(4000000), 12, 'one pass picks up every drop');
    assert.equal(held(4000001), 0, "someone else's fresh drop is left alone");
    assert([...field.drops.values()].some((d) => d.item === 4000001));
  },
);
