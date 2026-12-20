import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Runtime } from '../src/server/runtime.ts';
import { player } from './web.ts';

test(
  'a skill that hits several monsters hits each one in its area, up to its count',
  { timeout: 20000 },
  async (t) => {
    const runtime = await new Runtime(
      settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
    ).start();
    const host = await startBrowser(runtime, 0);
    const first = await player(host.port, 'Pyro', true);
    first.ws.close();
    await once(first.ws, 'close');
    assert(runtime.store.configureAccount('Pyro', 0, true));
    const me = await player(host.port, 'Pyro', false);
    t.after(async () => {
      me.ws.close();
      await host.close();
      await runtime.close();
    });
    // A Fire/Poison Mage with Explosion and Fire Arrow, in a town with no monsters.
    me.send({ type: 'admin', op: 'warp', id: 100000000 });
    await me.read('field');
    for (const [op, extra] of [
      ['job', { id: 211 }],
      ['level', { value: 70 }],
      ['stat', { key: 'int', value: 400 }],
      ['stat', { key: 'maxMp', value: 2000 }],
      ['skill', { id: 2111002, value: 30 }],
      ['skill', { id: 2101004, value: 30 }],
      ['heal', {}],
    ] as const)
      me.send({ type: 'admin', op, ...extra });
    await me.read('stats', (s) => s.mp >= 2000);
    // Nine Stumps in a row, 24 units apart, all within Explosion's reach.
    me.send({ type: 'admin', op: 'spawn', id: 130100, value: 9 });
    await me.read('frame', (f) => f.mobs.length === 9);

    me.send({ type: 'cast', id: 2111002 });
    const explosion = await me.read('strike', (s) => s.skill === 2111002);
    assert.equal(explosion.targets.length, 6, 'Explosion hits six of them');
    assert(explosion.targets.every((h) => h.damage > 0));

    await sleep(700);
    me.send({ type: 'cast', id: 2101004 });
    const arrow = await me.read('strike', (s) => s.skill === 2101004);
    assert.equal(arrow.targets.length, 1, 'Fire Arrow hits one');
  },
);
