import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { loadConfig, settings } from '../src/config.ts';
import { Store } from '../src/server/store.ts';
import { loadData, point } from '../src/game/data.ts';
import { createCharacter, gainExp, type Character } from '../src/game/character.ts';
import { grant, find, move } from '../src/game/inventory.ts';
import { loadLoot, rollLoot } from '../src/game/loot.ts';
import { Channel } from '../src/game/field.ts';
import { Player } from '../src/game/player.ts';
import { In, Out } from '../src/protocol/opcodes.ts';
import { Reader, Writer } from '../src/protocol/packet.ts';
import { creation } from './client.ts';

const config = loadConfig();
const data = loadData(config.CacheFolder);
const loot = loadLoot(config.CacheFolder, data);
function character(name: string, account = 1) {
  return createCharacter(
    new Reader(creation(name).build().subarray(1)),
    data,
    account,
    0,
    0,
    config.DefaultMapId,
  )!;
}
function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'razzle-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
async function world(t: TestContext, db = ':memory:') {
  const store = new Store(db);
  t.after(() => store.close());
  const channel = new Channel(config.Worlds[0]!, 0, data, loot);
  const packets: Buffer[] = [];
  async function add(name: string) {
    const account = await store.login(name, 'test', true);
    assert(typeof account !== 'number');
    const c = character(name, account.id);
    assert(store.create(c));
    const p = new Player({
      character: c,
      store,
      channel,
      config,
      admin: false,
      send: (w) => packets.push(w.build()),
      lookup: (n) => channel.online.get(n.toLowerCase()),
    });
    p.join();
    return p;
  }
  return { add, store, channel, packets };
}
function handle(p: Player, w: Writer) {
  const r = new Reader(w.build());
  p.handle(r.u8(), r);
  p.flush();
}
test('all cached fields load and serialize with their NPCs, monsters and controllers', async (t) => {
  const { add, channel, packets } = await world(t);
  const p = await add('Explorer');
  assert.equal(data.maps.size, 621);
  for (const [id, info] of data.maps) {
    packets.length = 0;
    assert(p.warp(id));
    assert.equal(p.field.mobs.size, info.SpawnPoints.length);
    assert.equal(p.field.npcs.size, info.Npcs.length);
    assert.equal(packets[0]![0], Out.SetField);
  }
  channel.tick(Date.now() + 121000);
  assert.equal(channel.fields.size, 1);
});
test('full inventories and invalid equip destinations leave all stacks unchanged', () => {
  const c = character('Bags');
  assert(grant(c, data, 2000000, 2399));
  const snapshot = structuredClone(c);
  assert.equal(grant(c, data, 2000000, 2), undefined);
  assert.equal(grant(c, data, 2000000, -1), undefined);
  assert.equal(move(c, data, find(c, 2, 1)!, -11), undefined);
  assert.deepEqual(c, snapshot);
  assert(grant(c, data, 2000000, 1));
  assert.equal(find(c, 2, 24)?.quantity, 100);
  assert(move(c, data, find(c, 1, -11)!, 1));
  assert(move(c, data, find(c, 1, 1)!, -11));
});
test('experience limits, world validation and v40 loot filtering', (t) => {
  const c = character('Leveler');
  gainExp(c, 1000, false);
  assert.equal(c.level, 2);
  assert.equal(c.exp, 33);
  gainExp(c, 1000, true);
  assert(c.level > 3);
  assert.throws(() => settings.parse({ ...config, LoginPort: config.ChannelPort }));
  assert.throws(() => settings.parse({ ...config, Worlds: [config.Worlds[0], config.Worlds[0]] }));
  assert.equal(loot.size, 155);
  assert.equal([...loot.values()].flat().length, 3069);
  assert.equal(rollLoot(loot, 100100, 0, 10, () => 0).length, 0);
  assert.deepEqual(rollLoot(loot, 100100, 10, 10, () => 0)[0], { item: 0, quantity: 40 });
  const path = join(temp(t), 'drops.sql');
  writeFileSync(
    path,
    'INSERT INTO `monsterdrops` VALUES (1,100100,1302000,900),(2,100100,9999,500),(3,100100,4000019,80);',
  );
  const extra = loadLoot(config.CacheFolder, data, path);
  assert.equal(extra.get(100100)!.length, loot.get(100100)!.length + 1);
});
test('NPC replies are scoped to a conversation and inventory rewards are one-time', async (t) => {
  const { add } = await world(t);
  const p = await add('Guide');
  const oid = p.field.npcs.keys().next().value!;
  const select = () => handle(p, new Writer(In.NpcSelect).i32(oid));
  const accept = () => handle(p, new Writer(In.NpcChat).u8(1).u8(1));
  select();
  handle(p, new Writer(In.NpcChat).u8(4).u8(1).i32(9));
  accept();
  assert.equal(find(p.c, 2, 1), undefined);
  select();
  accept();
  accept();
  assert.equal(find(p.c, 2, 1)?.quantity, 5);
  p.warp(40000);
  handle(p, new Writer(In.NpcChat).u8(4).u8(1).i32(0));
  assert(!p.busy);
  assert.equal(p.c.map, 40000);
});
test('shop rejects forged prices and a second connection reads the shared vault', async (t) => {
  const file = join(temp(t), 'saves.sqlite');
  const { add, store } = await world(t, file);
  const p = await add('Merchant');
  p.money(500);
  p.warp(60001);
  function talk(id: number) {
    const [oid, n] = [...p.field.npcs].find(([, n]) => n.MapleId === id)!;
    p.body.position = point(n.Position);
    handle(p, new Writer(In.NpcSelect).i32(oid));
  }
  talk(21000);
  const buy = (id: number) => handle(p, new Writer(In.NpcShop).u8(0).i16(0).i32(id).i16(1));
  buy(1302000);
  assert.equal(p.c.meso, 500);
  buy(1040002);
  assert.equal(p.c.meso, 450);
  assert.equal(find(p.c, 1, 1)?.id, 1040002);
  p.warp(101000000);
  talk(1032006);
  handle(p, new Writer(In.NpcStorage).u8(4).i16(1).i32(1040002).i16(1));
  handle(p, new Writer(In.NpcStorage).u8(5).i32(-100));
  handle(p, new Writer(In.NpcStorage).u8(5).i32(101));
  assert.equal(p.c.meso, 250);
  assert.equal(p.vault.meso, 100);
  p.leave();
  const alt = character('Banker');
  assert(store.create(alt));
  const reopened = new Store(file);
  try {
    assert.equal(reopened.list(1, 0)[0]!.meso, 250);
    assert.equal(reopened.vault(alt).items[0]!.id, 1040002);
    assert.equal(reopened.vault(alt).meso, 100);
    assert.equal(reopened.vault({ ...alt, world: 1 }).meso, 0);
    assert.equal(await reopened.login('Merchant', 'bad', false), 4);
    assert.equal(typeof (await reopened.login('Merchant', 'test', false)), 'object');
  } finally {
    reopened.close();
  }
});
test('two-sided trades commit both inventories or neither and cancel on map change', async (t) => {
  const { store, add } = await world(t);
  const a = await add('Seller'),
    b = await add('Buyer');
  a.give(2000000, 5);
  a.flush();
  b.money(500);
  b.flush();
  const trade = (p: Player, code: number) => {
    const w = new Writer(In.PlayerInteraction).u8(code);
    return (args?: (w: Writer) => void) => {
      args?.(w);
      handle(p, w);
    };
  };
  function offer() {
    trade(a, 0)((w) => w.u8(3));
    trade(a, 2)((w) => w.i32(b.c.id));
    trade(b, 4)();
    trade(a, 15)((w) => w.u8(2).i16(1).i16(3).u8(1));
    trade(b, 16)((w) => w.i32(100));
    trade(a, 17)();
  }
  offer();
  assert.equal(b.c.meso, 500);
  assert(a.trade);
  trade(b, 17)();
  assert.equal(store.list(1, 0)[0]!.meso, 100);
  assert.equal(store.list(2, 0)[0]!.meso, 400);
  assert.equal(find(a.c, 2, 1)?.quantity, 2);
  assert.equal(find(b.c, 2, 1)?.quantity, 3);
  offer();
  b.warp(40000);
  assert(!a.trade && !b.trade);
  assert.equal(a.c.meso, 100);
  const stale: Character = { ...b.c, id: 999999 };
  assert.throws(() => store.saveTrade({ ...a.c, meso: 800 }, stale));
  assert.equal(store.list(1, 0)[0]!.meso, 100);
});
test('skill points are job-bound and timed buffs expire', async (t) => {
  const { add } = await world(t);
  const p = await add('Wizard');
  p.c.job = 200;
  p.c.sp = 1;
  p.c.mp = 20;
  p.c.maxMp = 20;
  handle(p, new Writer(In.DistributeSp).i32(1001004));
  assert.equal(p.c.sp, 1);
  handle(p, new Writer(In.DistributeSp).i32(2001002));
  handle(p, new Writer(In.SkillUse).i32(2001002).u8(1));
  assert.equal(p.c.sp, 0);
  assert.equal(p.c.mp, 14);
  assert.equal(p.buffs.value(512), 4);
  p.field.tick(Date.now() + 31000);
  assert.equal(p.buffs.value(512), 0);
});
test('player shops charge per bundle, limit stock and remove the stall on sellout', async (t) => {
  const { add, store } = await world(t);
  const a = await add('Vendor'),
    b = await add('Customer');
  a.give(2000000, 6);
  a.flush();
  b.money(300);
  b.flush();
  const action = (code: number) => new Writer(In.PlayerInteraction).u8(code);
  handle(a, action(0).u8(4).string('Potions'));
  handle(a, action(22).u8(2).i16(1).i16(2).i16(3).i32(100));
  handle(a, action(30));
  assert.equal(a.field.stalls.size, 1);
  handle(b, action(4).i32(a.c.id));
  const buy = (n: number) => handle(b, action(23).u8(0).i16(n));
  buy(3);
  buy(-1);
  assert.equal(b.c.meso, 300);
  buy(1);
  assert.equal(b.c.meso, 200);
  assert.equal(find(a.c, 2, 1)?.quantity, 3);
  buy(1);
  assert.equal(a.c.meso, 200);
  assert.equal(find(b.c, 2, 1)?.quantity, 6);
  assert.equal(a.field.stalls.size, 0);
  assert(!a.busy && !b.busy);
  assert.equal(store.list(a.c.account, 0)[0]!.meso, 200);
});
test('job instructors enforce levels, offer specialties and retain access to lower tier skills', async (t) => {
  const { add } = await world(t);
  const p = await add('Bowyer');
  p.warp(100000201);
  const [oid, n] = [...p.field.npcs].find(([, s]) => s.MapleId === 1012100)!;
  p.body.position = point(n.Position);
  const talk = () => handle(p, new Writer(In.NpcSelect).i32(oid));
  const yes = () => handle(p, new Writer(In.NpcChat).u8(1).u8(1));
  talk();
  yes();
  assert.equal(p.c.job, 0);
  p.c.level = 10;
  talk();
  yes();
  assert.equal(p.c.job, 300);
  assert(find(p.c, 1, 1));
  p.c.level = 30;
  talk();
  handle(p, new Writer(In.NpcChat).u8(4).u8(1).i32(0));
  yes();
  assert.equal(p.c.job, 310);
  p.c.level = 70;
  talk();
  yes();
  assert.equal(p.c.job, 311);
  handle(p, new Writer(In.DistributeSp).i32(3001004));
  assert.equal(p.c.skills[3001004], 1);
  handle(p, new Writer(In.DistributeSp).i32(4001002));
  assert.equal(p.c.skills[4001002], undefined);
});
test('cash consumables require an owned item, restrict travel and persist bookmarks', async (t) => {
  const { add, store } = await world(t);
  const p = await add('Voyager');
  p.warp(100000000);
  handle(p, new Writer(In.TeleportRockUse).u8(1));
  p.warp(40000);
  const rock = (id: number) => handle(p, new Writer(In.UseCashItem).i16(1).i32(2170000).u8(0).i32(id));
  rock(100000000);
  assert.equal(p.c.map, 40000);
  assert(p.give(2170000, 1));
  rock(101000000);
  assert.equal(p.c.map, 40000);
  rock(100000000);
  assert.equal(p.c.map, 100000000);
  assert.deepEqual(store.list(1, 0)[0]!.rocks, [100000000]);
  assert(!find(p.c, 2, 1));
});
test('disk saves and privilege settings survive shutdown and restart', async (t) => {
  const path = join(temp(t), 'persistent.sqlite');
  const first = new Store(path);
  try {
    assert.equal(typeof (await first.login('Restart', 'test', true)), 'object');
    assert(first.configureAccount('Restart', 1, true));
    const c = character('Durable');
    assert(first.create(c));
    c.exp = 10;
    first.save(c, { items: [], meso: 900 });
  } finally {
    first.close();
  }
  const second = new Store(path);
  try {
    const a = await second.login('Restart', 'test', false);
    assert(typeof a !== 'number');
    assert.equal(a.gender, 1);
    assert.equal(a.admin, 1);
    const c = second.list(a.id, 0)[0]!;
    assert.equal(c.exp, 10);
    assert.equal(second.vault(c).meso, 900);
  } finally {
    second.close();
  }
});

test('death blocks potions, revive uses the return map and item use consumes one dose', async (t) => {
  const { add, store } = await world(t);
  const p = await add('Revival');
  p.warp(40000);
  const m = p.field.mobs.values().next().value!;
  p.body.position = m.position;
  p.give(2000000, 2);
  handle(
    p,
    new Writer(In.TakeDamage)
      .u8(255)
      .i32(50)
      .bool(false)
      .i32(m.oid)
      .i32(m.spawn.MapleId)
      .u8(1)
      .bool(false),
  );
  assert.equal(p.c.hp, 0);
  const use = () => handle(p, new Writer(In.UseItem).i16(1).i32(2000000));
  use();
  assert.equal(find(p.c, 2, 1)?.quantity, 2);
  handle(p, new Writer(In.ChangeField).u8(2).i32(0).string(''));
  assert.equal(p.c.map, 60000);
  assert.equal(p.c.hp, 50);
  p.c.hp = 10;
  use();
  assert.equal(find(p.c, 2, 1)?.quantity, 1);
  assert.equal(store.list(p.c.account, 0)[0]!.hp, 50);
});
test('two attackers split experience and only the top contributor can immediately pick up loot', async (t) => {
  const { add } = await world(t);
  const a = await add('Archer'),
    b = await add('Caster');
  a.warp(40000);
  b.warp(40000);
  const m = a.field.mobs.values().next().value!;
  a.body.position = b.body.position = m.position;
  a.give(1452002, 1);
  a.give(2060000, 20);
  a.c.job = 300;
  a.c.level = 10;
  handle(a, new Writer(In.InventoryChangeSlot).u8(1).i16(1).i16(-11).i16(1));
  assert.equal(find(a.c, 1, -11)?.id, 1452002);
  b.c.job = 200;
  b.c.level = 10;
  b.c.skills[2001004] = 1;
  b.c.mp = b.c.maxMp = 20;
  const start = (op: number, skill: number) => new Writer(op).u8(17).i32(skill).u8(2).u8(1).u8(0);
  const hit = (w: Writer, damage: number) => w.i32(m.oid).zeros(14).u32(damage).point(m.position);
  handle(a, hit(start(In.AttackRanged, 0).i16(1).u8(0), 6));
  assert.equal(m.hp, 2);
  assert.equal(find(a.c, 2, 1)?.quantity, 19);
  handle(b, hit(start(In.AttackMagic, 2001004), 8));
  assert.equal(b.c.mp, 13);
  assert.equal(a.c.exp, 22);
  assert.equal(b.c.exp, 7);
  const drop = a.field.drops.values().next().value!;
  const pickup = () => new Writer(In.DropPickup).point(m.position).i32(drop.oid);
  handle(b, pickup());
  assert.equal(b.c.meso, 0);
  handle(a, pickup());
  assert.equal(a.c.meso, drop.amount);
});
