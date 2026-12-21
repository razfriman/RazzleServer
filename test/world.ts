import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.ts';
import { Store } from '../src/server/store.ts';
import { loadData, point } from '../src/game/data.ts';
import { createCharacter } from '../src/game/character.ts';
import { loadLoot } from '../src/game/loot.ts';
import { dice } from '../src/game/dice.ts';
import { Channel } from '../src/game/field.ts';
import { Player } from '../src/game/player.ts';
import type { Signal } from '../src/game/signals.ts';
export const config = loadConfig();
/** What a player asks for as they create a character: a name, starter look and dice-rolled stats. */
export const creation = (name: string, str = 7) => ({
  name,
  look: {
    Faces: 20000,
    Hairs: 30030,
    HairColors: 0,
    Skins: 0,
    Tops: 1040002,
    Bottoms: 1060002,
    Shoes: 1072001,
    Weapons: 1302000,
  },
  str,
  dex: 6,
  int: 6,
  luk: 6,
});
export const data = loadData(config.CacheFolder);
export const loot = loadLoot(config.CacheFolder, data);
export function character(name: string, account = 1) {
  return createCharacter(creation(name), data, account, 0, 0, config.DefaultMapId)!;
}
export async function world(t: TestContext, db = ':memory:', now = Date.now, random = dice(1)) {
  const store = new Store(db);
  t.after(() => store.close());
  const channel = new Channel({ ...config.Worlds[0]! }, 0, data, loot, undefined, now, random);
  const signals: Signal[] = [];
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
      send: (signal) => signals.push(signal),
      lookup: (n) => channel.online.get(n.toLowerCase()),
    });
    p.join();
    return p;
  }
  return { add, store, channel, signals };
}
/** Answer the page being shown: an option or number, 1 for Yes or Next. */
export const answer = (p: Player, n: number) => p.act(() => p.advanceDialogue(n));
export function talk(p: Player, id: number) {
  const [oid, n] = [...p.field.npcs].find(([, n]) => n.MapleId === id)!;
  p.body.position = point(n.Position);
  p.act(() => p.selectNpc(oid));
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
    if (at.type === 0 || at.type === 1) answer(p, 1);
    else if (at.type === 4) {
      const index = Math.max(0, pick ? at.options!.findIndex((o) => pick.test(o)) : 0);
      answer(p, index);
    } else throw Error('Unexpected prompt ' + at.type);
  }
  throw Error('The conversation did not end');
}
/** Talk to an NPC and, past any list of its quests, to the NPC itself. */
export function talkOwn(p: Player, id: number) {
  talk(p, id);
  const at = prompt(p);
  if (at?.type === 4 && at.options?.at(-1)?.startsWith('Talk to ')) answer(p, at.options.length - 1);
}
export function yes(p: Player) {
  answer(p, 1);
}
export function party(leader: Player, ...peers: Player[]) {
  const { social } = leader;
  leader.act(() => social.startParty(leader));
  for (const q of peers) {
    leader.act(() => social.inviteToParty(leader, q));
    q.act(() => social.acceptParty(q, social.party(leader)!.id));
  }
}
