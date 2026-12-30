import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { settings } from '../src/config.ts';
import { Runtime } from '../src/server/runtime.ts';
import { worldRequest, type WorldSnapshot } from '../src/server/world.ts';
import { data } from './world.ts';
import { Field } from '../src/game/field.ts';
import { terrain, walls } from '../src/game/terrain.ts';

const map = 180000000;
const endpoint = 'http://localhost/admin/api/world?world=0&channel=1&map=' + map;
function setup(path = ':memory:') {
  const r = new Runtime(
    settings.parse({
      Database: path,
      ClientArchive: '',
      Worlds: [{ Name: 'Tespia', Id: 0, Channels: 2 }],
    }),
    data,
  );
  const ch = r.channels[0]!;
  const call = (body?: unknown, url = endpoint) =>
    worldRequest(r, new URL(url), body !== undefined, body, 'Tester', (status, msg) => {
      throw Error(status + ' ' + msg);
    });
  const view = () => call() as WorldSnapshot;
  const add = (tool: unknown, timing: unknown = { scope: 'temporary' }) => {
    call({ action: 'add', tool, timing, reason: 'Test placement', revision: view().revision });
    return view().edits.at(-1)!.id;
  };
  const undo = (id: string) =>
    call({ action: 'undo', id, revision: view().revision, reason: 'Remove test' });
  return { r, ch, call, view, add, undo };
}
const npc = { kind: 'npc', id: 9900000, x: 70, y: 0, flip: false };
const spawn = { kind: 'spawn', id: 100100, x: 0, y: 0, count: 3, width: 60, seconds: 25 };

test('explorer leaves sleeping maps asleep and edits only the public map in the chosen channel', (t) => {
  const { r, ch, view, add, undo } = setup();
  t.after(() => r.close());
  const original = view();
  assert.equal(ch.fields.size, 0);
  const id = add(npc);
  assert.equal(ch.fields.size, 0);
  assert.equal(view().nodes.length, original.nodes.length + 1);
  const f = ch.field(map)!;
  const base = data.maps.get(map)!;
  assert.equal(f.npcs.size, base.Npcs.length + 1);
  assert.equal(new Field(ch, base, map).npcs.size, base.Npcs.length);
  assert.equal(r.channels[1]!.field(map)!.npcs.size, base.Npcs.length);
  const spawnId = add(spawn);
  const [a, b, c] = [...f.mobs.values()];
  assert.deepEqual([a!.position.x, b!.position.x, c!.position.x], [0, 30, 60]);
  a!.hp = 1;
  f.kill(b!);
  f.drop(0, 0, { x: 0, y: 0 }, 0, 50);
  assert(view().nodes.some((n) => n.detail.includes('Returns in')));
  undo(id);
  assert.equal(f.npcs.size, base.Npcs.length);
  assert.equal(f.mobs.get(a!.oid)?.hp, 1);
  assert.equal(f.waiting.size, 1);
  assert.equal(f.drops.size, 1);
  undo(spawnId);
  assert.equal(f.mobs.size, 0);
  assert.equal(f.waiting.size, 0);
  assert.equal(f.info, base);
  assert.equal(r.store.auditLog().filter((a) => a.action === 'world edit').length, 4);
});

test('permanent and scheduled edits survive restart, while temporary ones expire', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'world-edits-'));
  const path = join(dir, 'world.sqlite');
  const first = setup(path);
  first.add(npc);
  const permanent = first.add({ ...npc, x: 55 }, { scope: 'permanent' });
  const start = Date.now() + 60000;
  first.add(spawn, { scope: 'scheduled', start, end: start + 30000 });
  first.r.close();
  const { r, ch, view, undo } = setup(path);
  t.after(() => {
    r.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const f = ch.field(map)!;
  assert.equal(view().edits.length, 2);
  assert.equal(f.mobs.size, 0);
  assert.equal(f.npcs.size, data.maps.get(map)!.Npcs.length + 1);
  r.edits.tick(start);
  assert.equal(f.mobs.size, 3);
  r.edits.tick(start + 30000);
  assert.equal(f.mobs.size, 0);
  assert.equal(view().edits.length, 1);
  undo(permanent);
  assert.deepEqual(r.store.worldEdits(), []);
});

test('invalid templates, destinations, bounds, stale changes and unauthorized scopes are rejected', (t) => {
  const { r, call, add } = setup();
  t.after(() => r.close());
  const invalid = [
    { ...npc, id: 123456789 },
    { ...npc, x: 30000 },
    { ...spawn, count: 21 },
    { kind: 'reactor', id: 12, x: 0, y: 0, flip: false },
    { kind: 'portal', id: 100000000, target: 'nowhere', x: 0, y: 0 },
    { kind: 'music', track: 'unknown' },
    { kind: 'ladder', x: 0, y: 40, y2: 0 },
  ];
  for (const tool of invalid) assert.throws(() => add(tool), /400/);
  assert.throws(() => add(npc, { scope: 'scheduled', start: 100, end: 50 }), /400/);
  assert.throws(() => call({}, endpoint + '&copy=private'), /400/);
  assert.throws(() => call({}, 'http://localhost/admin/api/world'), /400/);
  add(npc);
  assert.throws(
    () =>
      call({ action: 'add', tool: npc, timing: { scope: 'temporary' }, reason: 'Race', revision: '' }),
    /409/,
  );
  assert.equal(r.store.auditLog().length, 1);
});

test('geometry, zones and portals update live without mutating shared terrain', (t) => {
  const { r, ch, add, undo, view } = setup();
  t.after(() => r.close());
  const f = ch.field(map)!;
  const original = terrain(f.info);
  const wallCount = walls(f.info).length;
  const platform = add({ kind: 'platform', x: 0, y: -20, x2: 60, y2: -40 });
  add({ kind: 'platform', x: 80, y: 0, x2: 80, y2: -40 });
  add({ kind: 'ladder', x: 40, y: -50, y2: 0 });
  add({ kind: 'rope', x: 40, y: -70, y2: 0 });
  assert.equal(terrain(f.info).length, original.length + 1);
  assert.equal(walls(f.info).length, wallCount + 1);
  assert.equal(view().ladders.length, 2);
  const zone = add({ kind: 'safe', x: 10, y: -10, x2: 60, y2: 50 });
  assert(f.zone({ x: 15, y: 5 }, 'safe'));
  assert(!f.zone({ x: 15, y: 5 }, 'restricted'));
  add({ kind: 'portal', x: 10, y: 0, id: 100000000, target: 'sp' });
  assert.equal(f.info.Portals.at(-1)?.DestinationMapId, 100000000);
  undo(platform);
  undo(zone);
  assert(!f.zone({ x: 15, y: 5 }, 'safe'));
  assert.equal(terrain(f.info).length, original.length);
  assert.equal(terrain(data.maps.get(map)!), original);
});

test('move a shipped NPC and restore it without rebuilding an unrelated platform', (t) => {
  const { r, ch, add, undo, view } = setup();
  t.after(() => r.close());
  const f = ch.field(map)!;
  add({ kind: 'platform', x: 0, y: -20, x2: 60, y2: -40 });
  const old = f.info.Footholds;
  const n = view().nodes.find((n) => n.kind === 'npc' && n.index !== undefined)!;
  const move = add({
    kind: 'move',
    source: 'npc',
    index: n.index,
    id: n.template,
    fromX: n.x,
    fromY: n.y,
    x: 90,
    y: -10,
  });
  assert.equal(f.info.Footholds, old);
  assert.equal(f.info.Npcs[n.index!]!.Position?.X, 90);
  undo(move);
  assert.equal(f.info.Npcs[n.index!], data.maps.get(map)!.Npcs[n.index!]);
});

test('a missing reactor archive disables only its saved layer and permits undo', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'world-reactor-'));
  const path = join(dir, 'world.sqlite');
  const first = setup(path);
  first.ch.reactorKind = () => ({ path: 'box', actions: [], states: [] });
  const id = first.add({ kind: 'reactor', id: 123, x: 10, y: 0, flip: false }, { scope: 'permanent' });
  first.add(npc, { scope: 'permanent' });
  first.r.close();
  const { r, ch, view, undo } = setup(path);
  t.after(() => {
    r.close();
    rmSync(dir, { recursive: true, force: true });
  });
  assert.match(view().edits[0]!.warning!, /reactor/);
  assert.equal(ch.field(map)!.npcs.size, data.maps.get(map)!.Npcs.length + 1);
  undo(id);
  assert.equal(view().edits.length, 1);
});
