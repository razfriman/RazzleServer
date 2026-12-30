import { excursion } from '../src/scripts/excursions.ts';
import { specialRooms } from '../src/scripts/specialrooms.ts';
import { petPark } from '../src/scripts/petpark.ts';
import { consignment } from '../src/scripts/consignment.ts';
import { weddingHost } from '../src/game/wedding.ts';
import { connections } from '../src/server/content.ts';
import { closedQuests } from '../src/game/questbook.ts';
import { loot } from './world.ts';
import { zakum } from '../src/scripts/zakum.ts';
import { crafting } from '../src/scripts/crafting.ts';
import { island } from '../src/scripts/island.ts';
import { gatherings } from '../src/scripts/gatherings.ts';
import assert from 'node:assert/strict';
import { scripts } from '../src/scripts/npcs.ts';
import { townNpc } from '../src/scripts/towns.ts';
import { partyNpc } from '../src/scripts/partyquests.ts';
import { catalogue } from '../src/game/shop.ts';
import { service } from '../src/scripts/services.ts';
import { specialNpc } from '../src/game/travel.ts';
import { Player } from '../src/game/player.ts';
import { Store } from '../src/server/store.ts';
import { Channel } from '../src/game/field.ts';
import { config, data, character } from './world.ts';
const graph = connections(data);
assert.deepEqual(graph.broken, [], 'Broken registered route');
const unavailable = [...closedQuests(data)];
assert.deepEqual(unavailable, [], 'Blocked quest dependencies or missing NPCs');
const bookSources = new Set([...loot.values()].flatMap((rs) => rs.map((r) => r.item)));
for (const q of data.quests.values())
  for (const a of q.act)
    for (const reward of a.items ?? []) if (reward.count > 0) bookSources.add(reward.id);
for (const n of data.npcs.values()) for (const i of n.ShopItems) bookSources.add(i.MapleId);
const missingBooks = [...data.items]
  .filter(([id, i]) => i.Book && !bookSources.has(id))
  .map(([id]) => id);
assert.deepEqual(missingBooks, [], 'Book without an acquisition source');
const placed = new Set<number>(),
  monsters = new Set<number>(),
  missing = new Set<number>();
for (const [id, map] of data.maps) {
  assert(map.Portals.length, 'Missing portal on ' + id);
  for (const n of map.Npcs) {
    assert(data.npcs.has(n.MapleId), 'Missing NPC ' + n.MapleId);
    placed.add(n.MapleId);
  }
  for (const m of map.SpawnPoints) {
    assert(data.mobs.get(m.MapleId)?.MaxHealth, 'Missing monster ' + m.MapleId);
    monsters.add(m.MapleId);
  }
  for (const portal of map.Portals) {
    const target = portal.DestinationMapId ?? 0;
    if (target !== 999999999 && !data.maps.has(target)) missing.add(target);
  }
}
// v55's quests: their NPCs, monsters and items must be ones the game knows.
const participants = new Set<number>();
let questsPlaced = 0;
for (const q of data.quests.values()) {
  const npcs = [q.check[0].npc, q.check[1].npc].filter((n): n is number => n !== undefined);
  for (const npc of npcs) {
    assert(data.npcs.has(npc), `${q.name}: unknown NPC ${npc}`);
    participants.add(npc);
  }
  if (npcs.some((n) => placed.has(n))) questsPlaced++;
  for (const [mob] of q.check[1].mobs ?? [])
    assert(data.mobs.has(mob), `${q.name}: unknown monster ${mob}`);
  // Mounts and saddles (190xxxx, 191xxxx) wait for riding, which the game lacks.
  const known = (id: number) =>
    data.items.has(id) || Math.floor(id / 10000) === 190 || Math.floor(id / 10000) === 191;
  for (const [id] of q.check[1].items ?? []) assert(known(id), `${q.name}: unknown item ${id}`);
  for (const act of q.act)
    for (const i of act.items ?? []) assert(known(i.id), `${q.name}: unknown prize ${i.id}`);
}
for (const product of catalogue(data).values())
  assert(data.items.get(product.item)?.IsCash && product.cost > 0 && product.count > 0);
const channel = new Channel(config.Worlds[0]!, 0, data, new Map());
const store = new Store(':memory:');
const player = new Player({
  store,
  config,
  channel,
  character: character('Inspector'),
  send: () => {},
  admin: false,
  lookup: () => undefined,
});
const unhandled: number[] = [];
let shops = 0,
  storage = 0;
for (const id of placed) {
  const npc = data.npcs.get(id)!,
    key = npc.Script ?? '';
  if (npc.ShopItems.length) {
    shops++;
    continue;
  }
  if (npc.StorageCost) {
    storage++;
    continue;
  }
  if (
    participants.has(id) ||
    scripts.has(id) ||
    scripts.has(key) ||
    consignment(player, id) ||
    petPark(player, id) ||
    specialRooms(player, id) ||
    weddingHost(player, id) ||
    excursion(player, id) ||
    partyNpc(player, id) ||
    townNpc(player, id) ||
    key.startsWith('begin') ||
    specialNpc(player, key) ||
    service(player, key) ||
    zakum(player, key) ||
    crafting(player, id) ||
    island(player, id) ||
    gatherings(player, key)
  )
    continue;
  unhandled.push(id);
}
store.close();
// v55 placed many NPCs v40 lacked; they talk through the generic fallback until
// they are scripted. The cap only goes down as scripts are written.
const unscriptedCap = Number(process.env.RAZZLE_UNSCRIPTED_CAP ?? 4);
assert(
  unhandled.length <= unscriptedCap,
  `${unhandled.length} NPCs without a script (cap ${unscriptedCap})`,
);
assert.deepEqual([...missing], [], 'Unknown portal destinations');
console.log(
  JSON.stringify(
    {
      maps: data.maps.size,
      unavailable,
      missingBooks,
      noInboundRoute: [...data.maps.keys()].filter((i) => !graph.incoming.has(i)).length,
      otherPortalScripts: new Set(graph.unknown.map((p) => p.script)).size,
      missingPortalDestinations: [...missing],
      monsters: monsters.size,
      items: data.items.size,
      scrollRules: [...data.items.values()].filter((i) => i.Scroll).length,
      quests: { all: data.quests.size, withPlacedNpc: questsPlaced },
      npcs: {
        placed: placed.size,
        shops,
        storage,
        scriptOrQuest: placed.size - shops - storage - unhandled.length,
        fallback: unhandled.length,
      },
      fallbackIds: unhandled,
    },
    null,
    2,
  ),
);
