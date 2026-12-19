import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';
import { loadData } from '../src/game/data.ts';
import { Runtime } from '../src/server/runtime.ts';
import { In, Out } from '../src/protocol/opcodes.ts';
import { Writer } from '../src/protocol/packet.ts';
import { Client, creation } from './client.ts';

const config = { ...loadConfig(), Database: ':memory:' };
const data = loadData(config.CacheFolder);
async function setup(t: TestContext) {
  const server = await new Runtime(config, data).start(true);
  const clients: Client[] = [];
  t.after(async () => {
    for (const c of clients) c.close();
    await server.close();
  });
  const open = async (port = server.endpoints[0]!.port) => {
    const c = await Client.open(port);
    clients.push(c);
    return c;
  };
  async function play(name: string) {
    const login = await open();
    await login.register(name);
    const id = await login.create(name);
    const port = await login.select(id);
    const client = await open(port);
    assert.equal(await client.load(id), 0);
    return { client, id, port };
  }
  return { server, open, play };
}

test('account and character ownership, creation validation and one-shot channel transfer', async (t) => {
  const { server, open } = await setup(t);
  const a = await open();
  await a.register('pioneer');
  const b = await open();
  assert.equal(await b.login('Pioneer', 'wrong'), 4);
  assert.equal(await b.login('Pioneer'), 7);
  a.send(creation('Abcd', 100), creation('admin'));
  for (let n = 0; n < 2; n++) assert.equal((await a.read(Out.CreateCharacterResult)).u8(), 1);
  const id = await a.create('Pioneer');
  a.send(creation('PIONEER'));
  assert.equal((await a.read(Out.CreateCharacterResult)).u8(), 1);
  const other = await open();
  await other.register('Another');
  other.send(new Writer(In.DeleteCharacter).i32(0).i32(id));
  assert.equal((await other.read(Out.DeleteCharacterResult)).i32(), id);
  other.send(new Writer(In.SelectCharacter).i32(id));
  await assert.rejects(other.read(Out.ClientConnectToServerLogin), /closed/);
  const port = await a.select(id);
  const wrong = await open(
    server.channels.length > 1 ? server.destination(0, 1)!.port : server.shop.port,
  );
  wrong.send(new Writer(In.CharacterLoad).i32(id));
  await assert.rejects(wrong.read(Out.SetField), /closed/);
  const game = await open(port);
  await game.load(id);
  const replay = await open(port);
  replay.send(new Writer(In.CharacterLoad).i32(id));
  await assert.rejects(replay.read(Out.SetField), /closed/);
  game.send(new Writer(In.ChangeChannel).u8(1));
  const redirect = await game.read(Out.ClientConnectToServer, true);
  assert.equal(redirect.u8(), 1);
  redirect.bytes(4);
  const next = await open(redirect.u16());
  assert.equal(await next.load(id), 1);
  assert.equal(server.channels[0]!.online.size, 0);
  assert.equal(server.channels[1]!.online.size, 1);
  next.send(new Writer(In.FieldConnectCashShop));
  const shopRedirect = await next.read(Out.ClientConnectToServer, true);
  shopRedirect.bytes(5);
  const shop = await open(shopRedirect.u16());
  shop.send(new Writer(In.CharacterLoad).i32(id));
  assert.equal((await shop.read(Out.SetFieldCashShop)).u16(), 65535);
  shop.send(new Writer(In.SelectChannel));
  const back = await shop.read(Out.ClientConnectToServer, true);
  back.bytes(5);
  const channel = await open(back.u16());
  assert.equal(await channel.load(id), 1);
});

test('NPC conversation, training, drops, AP, portal and saved progress over TCP', async (t) => {
  const { server, play } = await setup(t);
  const { client: c, id } = await play('Trainer');
  const npc = await c.read(Out.NpcEnterField, true);
  const oid = npc.i32();
  assert.equal(npc.i32(), 9900000);
  c.send(new Writer(In.NpcSelect).i32(oid));
  const ask = await c.read(Out.NpcScriptChat, true);
  ask.bytes(5);
  assert.equal(ask.u8(), 1);
  c.send(new Writer(In.NpcChat).u8(1).u8(1));
  assert.equal((await c.read(Out.InventoryOperation)).u8(), 1);
  const menu = await c.read(Out.NpcScriptChat);
  menu.bytes(5);
  assert.equal(menu.u8(), 4);
  const choice = (n: number) => new Writer(In.NpcChat).u8(4).u8(1).i32(n);
  c.send(choice(0));
  await c.read(Out.NpcScriptChat);
  c.send(choice(1));
  const warp = await c.read(Out.SetField);
  warp.i32();
  assert.equal(warp.u8(), 2);
  assert.equal(warp.u8(), 0);
  assert.equal(warp.i32(), 40000);
  const mob = await c.read(Out.MobEnterField, true);
  const target = mob.i32();
  assert.equal(mob.i32(), 100100);
  const pos = mob.point();
  const walk = (x: number, y: number) =>
    new Writer(In.PlayerMovement)
      .u8(2)
      .i16(x)
      .i16(y)
      .u8(1)
      .u8(0)
      .i16(x)
      .i16(y)
      .zeros(4)
      .i16(42)
      .u8(2)
      .i16(200)
      .u8(0);
  c.send(
    walk(pos.x, pos.y),
    new Writer(In.AttackMelee).u8(17).i32(0).u8(2).u8(1).u8(0).i32(target).zeros(14).u32(9).point(pos),
  );
  assert.equal((await c.read(Out.MobLeaveField, true)).i32(), target);
  const stats = await c.read(Out.StatsChanged);
  stats.bytes(5);
  assert.equal(stats.u8(), 2);
  const d = await c.read(Out.DropEnterField, true);
  d.u8();
  const drop = d.i32();
  assert.equal(d.u8(), 1);
  const mesos = d.i32();
  c.send(
    new Writer(In.DropPickup).point(pos).i32(drop),
    new Writer(In.DropPickup).point(pos).i32(drop),
    new Writer(In.DistributeAp).i32(64),
  );
  await c.read(Out.DropLeaveField, true);
  c.send(walk(2692, 392), new Writer(In.ChangeField).u8(2).i32(-1).string('east00'));
  const map = await c.read(Out.SetField, true);
  map.bytes(6);
  assert.equal(map.i32(), 40001);
  const saved = server.store.list(1, 0)[0]!;
  assert.equal(saved.id, id);
  assert.equal(saved.map, 40001);
  assert.equal(saved.str, 8);
  assert.equal(saved.ap, 4);
  assert.equal(saved.meso, mesos);
  assert.equal(saved.kills, 1);
  assert.equal(saved.items.find((i) => i.id === 2000000)?.quantity, 5);
  const field = server.channels[0]!.fields.get(40000)!;
  field.tick(Date.now() + 100000);
  assert.equal(field.mobs.size, 49);
  assert.equal(field.drops.size, 0);
});
test('map chat and movement reach the other player and control transfers on leave', async (t) => {
  const { play, server } = await setup(t);
  const a = await play('Scout'),
    b = await play('Medic');
  assert.equal((await a.client.read(Out.RemotePlayerEnterField, true)).i32(), b.id);
  assert.equal((await b.client.read(Out.RemotePlayerEnterField, true)).i32(), a.id);
  a.client.send(new Writer(In.PlayerMovement).u8(1).zeros(6), new Writer(In.PlayerChat).string('hello'));
  assert.equal((await b.client.read(Out.RemotePlayerMove, true)).i32(), a.id);
  const msg = await b.client.read(Out.RemotePlayerChat);
  assert.equal(msg.i32(), a.id);
  assert.equal(msg.u8(), 0);
  assert.equal(msg.string(), 'hello');
  a.client.close();
  await b.client.read(Out.RemotePlayerLeaveField, true);
  assert.equal(server.channels[0]!.fields.get(180000000)!.controller?.c.id, b.id);
});
test('a malformed connection cannot take down listeners and startup unwinds bound ports', async (t) => {
  const { server, open } = await setup(t);
  const bad = await open();
  bad.send(new Writer(In.Login).u16(10).u8(65));
  await assert.rejects(bad.read(Out.CheckPasswordResult), /closed/);
  const good = await open();
  await good.register('Healthy');
  const conflicting = new Runtime({ ...config, LoginPort: 0, ShopPort: server.shop.port }, data);
  await assert.rejects(conflicting.start(), { code: 'EADDRINUSE' });
  const another = await open();
  await another.register('StillHere');
});

test('coalesced movements arrive in order on independent connections', async (t) => {
  const { play } = await setup(t);
  const sender = await play('Walker');
  const peers = [await play('Spotter'), await play('Lookout')];
  const batch = Array.from({ length: 32 }, (_, i) =>
    new Writer(In.PlayerMovement).u8(1).i16(i).i16(10).zeros(2),
  );
  sender.client.send(...batch);
  await Promise.all(
    peers.map(async ({ client }) => {
      for (let i = 0; i < batch.length; i++) {
        const r = await client.read(Out.RemotePlayerMove, i === 0);
        assert.equal(r.i32(), sender.id);
        assert.equal(r.i16(), i);
      }
    }),
  );
});

test('a burst over the write limit disconnects only the backed-up recipient', async (t) => {
  const { play, server } = await setup(t);
  const { client } = await play('Backlog');
  const other = await play('Nearby');
  const player = server.channels[0]!.online.get('backlog')!;
  const large = new Writer(Out.RemotePlayerChat).zeros(65534);
  // Sixteen max-size frames would exceed 1 MiB including their headers.
  for (let i = 0; i < 16; i++) player.send(large);
  await assert.rejects(client.read(Out.PlayerInformation, true), /closed|reset/i);
  other.client.send(new Writer(In.PlayerInformation).i32(other.id));
  assert.equal((await other.client.read(Out.PlayerInformation, true)).i32(), other.id);
});

test('party invitation, join and channel migration over independent TCP connections', async (t) => {
  const { play, open, server } = await setup(t);
  const a = await play('Captain'),
    b = await play('Partner');
  a.client.send(new Writer(In.PartyCreate).u8(1), new Writer(In.PartyCreate).u8(4).i32(b.id));
  const created = await a.client.read(Out.PartyOperation, true);
  assert.equal(created.u8(), 7);
  const party = created.i32();
  const invite = await b.client.read(Out.PartyOperation, true);
  assert.equal(invite.u8(), 4);
  assert.equal(invite.i32(), party);
  assert.equal(invite.string(), 'Captain');
  b.client.send(new Writer(In.PartyCreate).u8(3).i32(party));
  assert.equal((await b.client.read(Out.PartyOperation, true)).u8(), 14);
  b.client.send(new Writer(In.ChangeChannel).u8(1));
  const address = await b.client.read(Out.ClientConnectToServer, true);
  address.skip(5);
  const moved = await open(address.u16());
  await moved.load(b.id);
  await moved.read(Out.PartyOperation, true);
  const social = server.channels[0]!.social;
  assert.equal(social.party(social.online.get(b.id)!)!.id, party);
  a.client.send(new Writer(In.MultiChat).u8(1).u8(0).string('ready'));
  const chat = await moved.read(Out.GroupMessage, true);
  assert.equal(chat.u8(), 1);
  assert.equal(chat.string(), 'Captain');
  assert.equal(chat.string(), 'ready');
  assert.equal(server.snapshot().failures, 0);
});
