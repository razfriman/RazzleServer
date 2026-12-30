import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Runtime } from '../src/server/runtime.ts';
import { settings } from '../src/config.ts';
import { connections, route, contentView } from '../src/server/content.ts';
import { data, character, talk, converse } from './world.ts';
import { Player } from '../src/game/player.ts';
import { questKill, canStart } from '../src/game/questbook.ts';
import type { Content } from '../src/server/publications.ts';
const config = (Database = ':memory:') =>
  settings.parse({ Database, ClientArchive: '', Worlds: [{ Id: 0, Name: 'Local', Channels: 2 }] });
const fail = (status: number, message: string): never => {
  throw Error(status + ' ' + message);
};
const change = (r: Runtime, c: Content, revision = 0, remove = false) =>
  r.publications.publish({ change: c, revision, reason: 'Verify data', remove }, 'Operator', fail);
test('route candidates skip origin-aware market exits, include ships and link fourth-job maps', () => {
  const g = connections(data);
  assert.deepEqual(g.broken, []);
  assert.deepEqual(route(g, 240010500, 240010501), [240010500, 240010501]);
  assert.deepEqual(
    route(g, 200000100, 240000100),
    [200000100, 200000131, 200000132, 200090200, 240000100],
  );
  assert.deepEqual(route(g, 910000000, 100000100), []);
  assert.deepEqual(
    route(g, 102000000, 260000004),
    [102000000, 260000000, 260000001, 260000002, 260000003, 260000004],
  );
});
test('content links, versioned changes and rollback survive restart without changing quest drops', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'razzle-content-'));
  const cfg = config(join(dir, 'data.sqlite'));
  let r = new Runtime(cfg, data);
  t.after(() => {
    r.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const lookup = (q: string) => contentView(r, new URL('http://local/?' + q));
  assert(lookup('group=item&id=2290016').sections[0]!.entries.some((e) => e.id === 8180000));
  assert(lookup('group=quest&id=2124').sections[0]!.entries.some((e) => e.id === 2127));
  assert.equal(lookup('group=monster&q=Snail').results[0]?.kind, 'monster');
  const c = { kind: 'drop' as const, mob: 100100, item: 2000000, oneIn: 8 };
  const rules = () => r.channels[1]!.loot.get(c.mob)!.filter((i) => i.item === c.item);
  const original = rules();
  const a = change(r, c);
  assert.equal(rules()[0]?.denominator, 8);
  assert.throws(() => change(r, c), /409/);
  assert.throws(() => change(r, { ...c, item: 99999999 }), /400/);
  assert.throws(() => change(r, { ...c, mob: 9300091, item: 4031452 }), /Quest-specific/);
  const b = change(r, { ...c, oneIn: 20 }, a.revision);
  r.close();
  r = new Runtime(cfg, data);
  assert.equal(rules()[0]?.denominator, 20);
  change(r, { ...c, oneIn: 20 }, b.revision, true);
  assert.deepEqual(rules(), original);
  assert.equal(r.store.contentHistory().length, 3);
  assert.equal(r.store.auditLog().filter((x) => x.action === 'content').length, 3);
});
test('an authored hunt uses normal NPC, kill and reward flows and can finish after withdrawal', async (t) => {
  const r = new Runtime(config(), data);
  t.after(() => r.close());
  const a1 = await r.store.login('Hunter', 'testing', true);
  assert(typeof a1 !== 'number');
  const player = character('Hunter', a1.id);
  assert(r.store.create(player));
  const p = new Player({
    character: player,
    channel: r.channels[0]!,
    config: r.config,
    store: r.store,
    admin: false,
    send: () => {},
    lookup: () => undefined,
  });
  p.join();
  const c = {
    kind: 'hunt' as const,
    id: 80010,
    title: 'First hunt',
    npc: 9900000,
    mob: 100100,
    count: 2,
    level: 1,
    period: 'daily' as const,
    exp: 5,
  };
  const saved = change(r, c);
  assert(!data.quests.has(c.id));
  const a = change(r, {
    kind: 'dialogue',
    npc: c.npc,
    greeting: 'Directions',
    branches: [{ choice: 'Where?', reply: 'Near the trees.' }],
  });
  assert(a.revision);
  talk(p, c.npc);
  converse(p, /First hunt/);
  assert.notEqual(p.c.quests[c.id], undefined);
  questKill(p, c.mob);
  assert.throws(() => change(r, { ...c, count: 1 }, saved.revision), /new hunt/);
  change(r, c, saved.revision, true);
  questKill(p, c.mob);
  talk(p, c.npc);
  converse(p, /First hunt/);
  assert(p.c.completed[c.id]);
  assert.equal(p.c.exp, 5);
  assert(!canStart(p, r.data.quests.get(c.id)!));
  talk(p, c.npc);
  assert(converse(p, /Ask a question/).includes('Near the trees.'));
});
test('scheduled bonuses do not stack, cross channels, alter settings or interrupt a GM event', (t) => {
  const r = new Runtime(config(), data);
  t.after(() => r.close());
  const ch = r.channels[0]!,
    start = Date.now() + 60000;
  const e = {
    kind: 'event' as const,
    activity: 'exp' as const,
    world: 0,
    channel: 1,
    start,
    minutes: 2,
  };
  change(r, e);
  change(r, { ...e, start: start + 1 });
  r.publications.tick(start + 3);
  assert.equal(ch.expBonus, 2);
  assert.equal(r.channels[1]!.expBonus, 1);
  r.publications.tick(start + 120000);
  assert.equal(ch.expBonus, 2);
  r.publications.tick(start + 120001);
  assert.equal(ch.expBonus, 1);
  assert.equal(ch.world.ExperienceRate, 1);
  change(r, { ...e, start: start + 200000, activity: 'fitness' });
  r.publications.tick(start + 200000);
  assert.equal(ch.events.phase, 'open');
  ch.events.stop();
  ch.events.open('snowball');
  r.publications.tick(start + 320000);
  assert.equal(ch.events.phase, 'open');
  assert.equal(ch.events.kind, 'snowball');
});
