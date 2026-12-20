import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Runtime } from '../src/server/runtime.ts';
import { bestAmmo, bestGear, weaponKinds } from '../src/game/gear.ts';
import { data } from './world.ts';
import { player } from './web.ts';

const kind = (id: number) => Math.floor(id / 10000);

test('best gear suits the job: its weapon, its family, one piece a slot, within the level', () => {
  for (const job of [0, 112, 122, 132, 212, 222, 232, 312, 322, 412, 422]) {
    const ids = bestGear(data, job);
    const refs = ids.map((id) => data.items.get(id)!);
    const weapon = refs.find((r) => r.IsWeapon);
    assert(weapon && weaponKinds(job).includes(kind(weapon.MapleId)), `job ${job} gets its own weapon`);
    const family = Math.floor(job / 100);
    for (const r of refs) {
      assert(!r.IsCash, 'no cash items');
      const need = r.RequiredJob ?? 0;
      assert(
        need <= 0 || (family >= 1 && need & (1 << (family - 1))),
        `job ${job} may wear ${r.MapleId}`,
      );
    }
    const kinds = ids.map(kind);
    assert.equal(new Set(kinds).size, kinds.length, 'one piece a kind');
    assert(
      !(kinds.includes(105) && (kinds.includes(104) || kinds.includes(106))),
      'overall or top and bottom',
    );
    if (weapon.IsTwoHanded) assert(!kinds.includes(109), 'no shield with two hands');
  }
  // Up to a level, nothing above it.
  for (const id of bestGear(data, 211, 30)) assert((data.items.get(id)!.RequiredLevel ?? 0) <= 30);
  // A level-110 piece is the best a warrior can wear at the top.
  assert(bestGear(data, 112).some((id) => (data.items.get(id)!.RequiredLevel ?? 0) >= 110));
  assert.equal(kind(bestAmmo(data, 412)!), 207);
  assert.equal(Math.floor(bestAmmo(data, 322)! / 1000), 2061);
  assert.equal(bestAmmo(data, 212), undefined);
});

test(
  'administrators can gear up or max out a character from the admin window',
  { timeout: 20000 },
  async (t) => {
    const runtime = await new Runtime(
      settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
    ).start();
    const host = await startBrowser(runtime, 0);
    const first = await player(host.port, 'Geared', true);
    first.ws.close();
    await once(first.ws, 'close');
    assert(runtime.store.configureAccount('Geared', 0, true));
    const me = await player(host.port, 'Geared', false);
    t.after(async () => {
      me.ws.close();
      await host.close();
      await runtime.close();
    });
    me.send({ type: 'admin', op: 'job', id: 411 });
    me.send({ type: 'admin', op: 'level', value: 50 });
    me.send({ type: 'admin', op: 'gear', value: 1 });
    const geared = await me.read('stats', (s) =>
      s.items.some((i) => i.slot === -11 && kind(i.id) === 147),
    );
    const worn = geared.items.filter((i) => i.slot < 0);
    assert(worn.length >= 6, 'a full set is worn');
    for (const i of worn) {
      assert((data.items.get(i.id)!.RequiredLevel ?? 0) <= 50, 'within level 50');
      assert(
        Object.values(i.bonus ?? {}).some((n) => n! >= 5),
        'each piece has the best roll',
      );
    }
    assert.equal(kind(worn.find((i) => i.slot === -11)!.id), 147, 'a Hermit gets a claw');
    assert(
      geared.items.some((i) => kind(i.id) === 207 && i.slot > 0),
      'and throwing stars',
    );
    // Max out: level 200, skills mastered, the best gear in the game; the old set goes to the bag.
    me.send({ type: 'admin', op: 'maxOut' });
    const maxed = await me.read(
      'stats',
      (s) =>
        s.level === 200 &&
        s.items.some((i) => i.slot === -11 && (data.items.get(i.id)!.RequiredLevel ?? 0) > 50),
    );
    assert(
      maxed.items.filter((i) => i.slot > 0 && Math.floor(i.id / 1000000) === 1).length >= 6,
      'the old set is in the bag',
    );
  },
);
