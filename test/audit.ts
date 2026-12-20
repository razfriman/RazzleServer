import { zakum } from '../src/scripts/zakum.ts';
import { crafting } from '../src/scripts/crafting.ts';
import { island } from '../src/scripts/island.ts';
import { gatherings } from '../src/scripts/gatherings.ts';
import assert from 'node:assert/strict';
import { handlers, sessionOpcodes } from '../src/game/handlers.ts';
import { In } from '../src/protocol/opcodes.ts';
import { scripts } from '../src/scripts/npcs.ts';
import { townNpc } from '../src/scripts/towns.ts';
import { partyNpc } from '../src/scripts/partyquests.ts';
import { quests } from '../src/game/quests.ts';
import { catalog } from '../src/game/shop.ts';
import { scrollRule } from '../src/game/equipment.ts';
import { service } from '../src/scripts/services.ts';
import { specialNpc } from '../src/game/travel.ts';
import { Player } from '../src/game/player.ts';
import { Store } from '../src/server/store.ts';
import { Channel } from '../src/game/field.ts';
import { config, data, character } from './world.ts';
const game = Object.keys(handlers).map(Number);
assert.deepEqual(
  [...sessionOpcodes, ...game].sort((a, b) => a - b),
  Object.values(In).sort((a, b) => a - b),
);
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
const ids = new Set<number>(),
  participants = new Set<number>();
for (const q of quests) {
  assert(!ids.has(q.id) && (!q.requires || ids.has(q.requires)), q.title);
  ids.add(q.id);
  for (const npc of [q.start, q.end ?? q.start]) {
    assert(placed.has(npc), 'Missing quest NPC ' + npc);
    participants.add(npc);
  }
  if (q.mob) assert(monsters.has(q.mob), q.title);
  if (q.drop) assert(monsters.has(q.drop[0]), q.title);
  for (const item of [q.collect, q.reward]) if (item) assert(data.items.has(item[0]), q.title);
}
for (const product of catalog.values()) assert(data.items.get(product.item)?.IsCash && product.cost > 0);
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
const unscriptedCap = Number(process.env.RAZZLE_UNSCRIPTED_CAP ?? 218);
assert(
  unhandled.length <= unscriptedCap,
  `${unhandled.length} NPCs without a script (cap ${unscriptedCap})`,
);
assert.deepEqual(
  [...missing].filter((id) => id !== 800020100),
  [],
  'Unknown portal destinations',
);
console.log(
  JSON.stringify(
    {
      maps: data.maps.size,
      missingPortalDestinations: [...missing],
      monsters: monsters.size,
      items: data.items.size,
      scrollRules: [...data.items.keys()].filter((id) => scrollRule(data, id)).length,
      quests: ids.size,
      activeGameRoutes: game.length,
      sessionOpcodes: sessionOpcodes.length,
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
