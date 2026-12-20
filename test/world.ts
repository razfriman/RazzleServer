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
type Prompt = { type: number; text: string; options?: readonly string[] };
/** The NPC prompt the player is looking at, if any. */
export const prompt = (p: Player) =>
  (p as unknown as { dialogue?: { prompt?: Prompt } }).dialogue?.prompt;
/** Answer every page: Next, Yes, and the option whose label matches `pick` (else the first). */
export function converse(p: Player, pick?: RegExp) {
  const seen: string[] = [];
  for (let i = 0; i < 40; i++) {
    const at = prompt(p);
    if (!at) return seen;
    seen.push(at.text);
    if (at.type === 0) handle(p, new Writer(In.NpcChat).u8(0).u8(1));
    else if (at.type === 1) handle(p, new Writer(In.NpcChat).u8(1).u8(1));
    else if (at.type === 4) {
      const index = Math.max(0, pick ? at.options!.findIndex((o) => pick.test(o)) : 0);
      handle(p, new Writer(In.NpcChat).u8(4).u8(1).i32(index));
    } else throw Error('Unexpected prompt ' + at.type);
  }
  throw Error('The conversation did not end');
}
/** Talk to an NPC and, past any list of its quests, to the NPC itself. */
export function talkOwn(p: Player, id: number) {
  talk(p, id);
  const at = prompt(p);
  if (at?.type === 4 && at.options?.at(-1)?.startsWith('Talk to '))
    handle(
      p,
      new Writer(In.NpcChat)
        .u8(4)
        .u8(1)
        .i32(at.options.length - 1),
    );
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
