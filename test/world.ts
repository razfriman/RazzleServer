import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';
import { Store } from '../src/server/store.ts';
import { loadData, point } from '../src/game/data.ts';
import { createCharacter } from '../src/game/character.ts';
import { loadLoot } from '../src/game/loot.ts';
import { Channel } from '../src/game/field.ts';
import { Player } from '../src/game/player.ts';
import { In } from '../src/protocol/opcodes.ts';
import { Reader, Writer } from '../src/protocol/packet.ts';
export const config = loadConfig();
/** The create-character request a player sends: name, starter look and dice-rolled stats. */
export function creation(name: string, str = 7) {
  return new Writer(In.CreateCharacter)
    .string(name)
    .i32(20000)
    .i32(30030)
    .i32(0)
    .i32(0)
    .i32(1040002)
    .i32(1060002)
    .i32(1072001)
    .i32(1302000)
    .u8(str)
    .u8(6)
    .u8(6)
    .u8(6);
}
export const data = loadData(config.CacheFolder);
export const loot = loadLoot(config.CacheFolder, data);
export function character(name: string, account = 1) {
  return createCharacter(
    new Reader(creation(name).build().subarray(1)),
    data,
    account,
    0,
    0,
    config.DefaultMapId,
  )!;
}
export async function world(t: TestContext, db = ':memory:', now = Date.now, random = Math.random) {
  const store = new Store(db);
  t.after(() => store.close());
  const channel = new Channel({ ...config.Worlds[0]! }, 0, data, loot, undefined, now, random);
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
export function handle(p: Player, w: Writer) {
  const r = new Reader(w.build());
  p.handle(r.u8(), r);
  p.flush();
}

export function talk(p: Player, id: number) {
  const [oid, n] = [...p.field.npcs].find(([, n]) => n.MapleId === id)!;
  p.body.position = point(n.Position);
  handle(p, new Writer(In.NpcSelect).i32(oid));
}
export function yes(p: Player) {
  handle(p, new Writer(In.NpcChat).u8(1).u8(1));
}
export function party(leader: Player, ...peers: Player[]) {
  handle(leader, new Writer(In.PartyCreate).u8(1));
  for (const q of peers) {
    handle(leader, new Writer(In.PartyCreate).u8(4).i32(q.c.id));
    handle(q, new Writer(In.PartyCreate).u8(3).i32(leader.social.party(leader)!.id));
  }
}
