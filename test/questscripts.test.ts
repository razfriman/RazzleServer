import test from 'node:test';
import assert from 'node:assert/strict';
import { newUid } from '../src/game/character.ts';
import { npcQuests, held, unplayable } from '../src/game/questbook.ts';
import { grant } from '../src/game/inventory.ts';
import { journal } from '../src/game/quests.ts';
import type { Player } from '../src/game/player.ts';
import { converse, data, talk, world } from './world.ts';

/** Stand the player on the map where an NPC is placed. */
function goTo(p: Player, npc: number) {
  const map = [...data.maps].find(([, m]) => m.Npcs?.some((n) => n.MapleId === npc))?.[0];
  assert(map !== undefined, 'NPC ' + npc + ' is placed');
  p.warp(map);
}
const done = (p: Player, id: number) => p.c.completed[id] !== undefined;
const under = (p: Player, id: number) => p.c.quests[id] !== undefined;
/** A Cash Shop item, as the locker hands it over. */
function cash(p: Player, id: number) {
  assert(
    grant(p.c, data, id, 1, { uid: newUid(), id, slot: 0, quantity: 1, cash: true }),
    'grant ' + id,
  );
}
function pet(p: Player, id: number, closeness: number) {
  cash(p, id);
  const item = p.c.items.find((i) => i.id === id)!;
  item.pet!.closeness = closeness;
  return item;
}

test('Shanks sails a player to Lith Harbor free once Lucas has asked him', async (t) => {
  const { add } = await world(t);
  const p = await add('Sailor');
  p.c.level = 8;
  p.c.meso = 0;
  p.c.completed[1027] = Date.now();
  goTo(p, 22000);
  talk(p, 22000);
  converse(p, /Lith Harbor/);
  assert(under(p, 1028));
  assert.equal(p.c.map, 104000000);
  assert.equal(p.c.meso, 0);
  // Olaf finishes it with the data's own reward.
  talk(p, 1002101);
  converse(p, /Lith Harbor/);
  assert(done(p, 1028));
  assert.equal(held(p.c, 2010001), 10);
});

test("Dr. Kim and Mr. Ku pay for what they're brought", async (t) => {
  const { add } = await world(t);
  const p = await add('Collector');
  p.c.level = 60;
  p.c.quests[3452] = 0;
  assert(p.give(4000099, 1));
  goTo(p, 2050001);
  const exp = p.c.exp;
  talk(p, 2050001);
  converse(p, /Alien/);
  assert(done(p, 3452));
  assert.equal(held(p.c, 4000099), 0);
  assert.equal(held(p.c, 2000011), 50);
  assert(p.c.exp > exp || p.c.level > 60);

  // Mr. Ku: 120 herbs earn the 100-herb reward and 20 are kept.
  p.c.quests[3833] = 0;
  assert(p.give(4000294, 120));
  goTo(p, 2092000);
  talk(p, 2092000);
  const said = converse(p, /Ingredients/);
  assert(
    said.some((s) => s.includes('Bring 500')),
    'he says what more would earn',
  );
  assert(done(p, 3833));
  assert.equal(held(p.c, 4000294), 20);
});

test('Bartos teaches Follow the Lead for a Pet Snack', async (t) => {
  const { add } = await world(t);
  const p = await add('Trainer');
  p.c.level = 20;
  pet(p, 5000000, 100);
  p.c.quests[4647] = 0;
  goTo(p, 1012006);
  talk(p, 1012006);
  converse(p, /Secret/);
  assert(!done(p, 4647), 'no snack, no lesson');
  cash(p, 5460000);
  talk(p, 1012006);
  converse(p, /Secret/);
  assert(done(p, 4647));
  assert.equal(p.c.skills[8], 1);
  assert.equal(held(p.c, 5460000), 0);
});

test("Athena's arrows wait for a new bowman in Henesys Park", async (t) => {
  const { add } = await world(t);
  const p = await add('Archer');
  p.c.level = 10;
  p.c.job = 300;
  p.warp(100000000);
  assert(!under(p, 6700), 'it starts only in the park');
  p.warp(100000200);
  assert(under(p, 6700));
  goTo(p, 1012100);
  talk(p, 1012100);
  const said = converse(p, /Bowman's Road|Crossbow/);
  assert(done(p, 6700), said.join(' | '));
  assert.equal(held(p.c, 2061000), 6000);
  assert.equal(held(p.c, 2060000), 0);
});

test('Garnox evolves a Baby Dragon, then re-evolves it into another color', async (t) => {
  const { add } = await world(t);
  const p = await add('Tamer');
  p.c.level = 30;
  const dragon = pet(p, 5000029, 2000);
  const { uid } = dragon;
  dragon.pet!.level = 15;
  p.c.meso = 30000;
  p.c.completed[8184] = Date.now();
  p.c.quests[8185] = 0;
  goTo(p, 9102001);
  talk(p, 9102001);
  converse(p, /Evolution2/);
  assert(!done(p, 8185), 'not without the Rock of Evolution');

  cash(p, 5380000);
  cash(p, 5380000);
  talk(p, 9102001);
  const said = converse(p, /Evolution2/);
  assert(done(p, 8185), said.join(' | '));
  const adult = p.c.items.find((i) => i.uid === uid)!;
  assert([5000030, 5000031, 5000032, 5000033].includes(adult.id));
  assert.equal(adult.pet!.level, 15, 'it keeps its level');
  assert.equal(adult.pet!.name, data.names.Items[adult.id]!.slice(0, 13));
  assert.equal(p.c.meso, 20000);
  assert.equal(held(p.c, 5380000), 1);

  // Re-evolving starts and finishes with Garnox, and can be done again.
  const before = adult.id;
  talk(p, 9102001);
  converse(p, /Re-Evolution/);
  assert(under(p, 8189));
  talk(p, 9102001);
  converse(p, /Re-Evolution/);
  const again = p.c.items.find((i) => i.uid === uid)!;
  assert.notEqual(again.id, before, 'a different color');
  assert(!done(p, 8189) && !under(p, 8189), 'free to take again');
  assert.equal(held(p.c, 5380000), 0);
});

test('the courier chain reaches the new outpost without GM travel', async (t) => {
  const { add } = await world(t);
  const p = await add('Wanderer');
  p.c.level = 25;
  p.c.completed[2122] = Date.now();
  assert(!unplayable(p, 2127) && !unplayable(p, 2124) && !unplayable(p, 2126));
  goTo(p, 1022002);
  assert(npcQuests(p, 1022002).starting.some((q) => q.id === 2127));
  assert(journal(p).open.some((q) => q.id === 2127));
  talk(p, 1022002);
  converse(p, /To the Desert/);
  talk(p, 1022002);
  converse(p, /To the Desert/);
  assert(done(p, 2127));
  assert.equal(p.c.map, 260000000);
  p.body.position = { x: -580, y: 100 };
  p.enterPortal('west');
  assert.equal(p.c.map, 102000000);
  talk(p, 1022002);
  converse(p, /A Special Assignment/);
  goTo(p, 2012019);
  talk(p, 2012019);
  converse(p, /A Special Assignment/);
  if (!under(p, 2124)) {
    talk(p, 2012019);
    converse(p, /Supply from/);
  }
  assert.equal(held(p.c, 4031619), 1);
  goTo(p, 1022002);
  p.body.position = { x: 685, y: 249 };
  p.enterPortal('caravan');
  talk(p, 2101002);
  converse(p, /Supply from/);
  assert(done(p, 2124));
  assert.equal(held(p.c, 4031619), 0);
  // The Korean lines left in the client read in English.
  assert(!/[\uac00-\ud7a3]/.test(JSON.stringify(data.quests.get(3833))));
});
