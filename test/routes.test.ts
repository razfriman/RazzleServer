import assert from 'node:assert/strict';
import test from 'node:test';
import { world, talkOwn, answer, yes, data } from './world.ts';
import type { Player } from '../src/game/player.ts';
import { point } from '../src/game/data.ts';
import { held } from '../src/game/questbook.ts';
import { damageMob } from '../src/game/combat.ts';
import { scriptedDestinations } from '../src/game/portals.ts';
import { recoverTrip } from '../src/game/travel.ts';

function enter(p: Player, label: string) {
  const portal = p.field.info.Portals.find((x) => x.Label === label);
  assert(portal, 'missing ' + label + ' on map ' + p.c.map);
  p.body.position = point(portal.Position);
  p.act(() => p.enterPortal(label));
  return p.c.map;
}

test('all twelve market doors lead to the lobby and back to the correct town via a stall room', async (t) => {
  const { add, store } = await world(t);
  const p = await add('Merchant');
  const origins = scriptedDestinations(910000000, 'market00');
  assert.equal(origins.length, 12);
  for (const id of origins) {
    assert(p.warp(id));
    const src = p.field.info.Portals.find((x) => x.Script?.startsWith('market'))!;
    assert.deepEqual(scriptedDestinations(id, src.Script!), [910000000]);
    assert.equal(enter(p, src.Label), 910000000);
    assert.equal(enter(p, 'in01'), 910000001);
    assert.equal(store.list(p.c.account, 0)[0]?.flags.marketOrigin, id);
    assert.equal(enter(p, 'out00'), 910000000);
    assert.equal(enter(p, 'out00'), id);
    assert.equal(p.c.flags.marketOrigin, undefined);
  }
  p.c.flags.marketOrigin = 910500200;
  p.warp(910000000);
  assert.equal(enter(p, 'out00'), 100000100);
});

test('Orbis sells passage to Leafre and back through the scheduled boarding agents', async (t) => {
  let clock = 600000;
  const { add, channel } = await world(t, ':memory:', () => clock);
  const p = await add('Airship');
  p.money(2000);
  p.warp(200000100);
  talkOwn(p, 2012000);
  yes(p);
  talkOwn(p, 2012006);
  answer(p, 2);
  assert.equal(p.c.map, 200000131);
  talkOwn(p, 2012021);
  assert.equal(p.c.map, 200000132);
  assert.equal(recoverTrip(p.c.map), 200000131);
  clock += 300000;
  channel.tick(clock);
  assert.equal(p.c.map, 200090200);
  clock += 300000;
  channel.tick(clock);
  assert.equal(p.c.map, 240000100);
  talkOwn(p, 2082000);
  yes(p);
  assert.equal(enter(p, 'east00'), 240000110);
  talkOwn(p, 2082001);
  assert.equal(p.c.map, 240000111);
  clock += 300000;
  channel.tick(clock);
  assert.equal(p.c.map, 200090210);
  assert.equal(recoverTrip(p.c.map), 240000110);
  clock += 300000;
  channel.tick(clock);
  assert.equal(p.c.map, 200000100);
  assert.equal(p.c.meso, 0);
});

test('the forest shortcut spends exactly one correct seed and the Helios lift goes both ways', async (t) => {
  const { add } = await world(t);
  const p = await add('Seedling');
  p.warp(240000000);
  p.money(60000);
  for (let i = 0; i < 2; i++) {
    talkOwn(p, 2081000);
    yes(p);
  }
  assert.equal(p.c.meso, 0);
  p.warp(240010100);
  assert.equal(enter(p, 'elli00'), 101010000);
  assert.equal(held(p.c, 4031346), 1);
  assert.equal(enter(p, 'minar00'), 240010100);
  p.give(4031225, 1);
  assert.equal(enter(p, 'elli00'), 240010100);
  assert.equal(held(p.c, 4031225), 1);
  p.warp(222020100);
  assert.equal(enter(p, 'in00'), 222020200);
  assert.equal(enter(p, 'in00'), 222020100);
});

test('fourth-job candidates reach all instructors, boss fields and the Dragon Squad nest', async (t) => {
  const { add } = await world(t);
  const p = await add('Leafrunner');
  p.c.level = 120;
  p.c.job = 111;
  p.warp(240010500);
  assert.equal(enter(p, 'in00'), 240010501);
  assert.equal(p.field.npcs.size, 4);
  assert.equal(enter(p, 'out00'), 240010500);
  for (const [id, boss] of [
    [240020100, 8180001],
    [240020400, 8180000],
    [230040410, 8510000],
  ] as const) {
    p.warp(id);
    assert.equal(enter(p, 'boss00'), id + (boss === 8510000 ? 10 : 1));
    assert([...p.field.mobs.values()].some((m) => m.spawn.MapleId === boss));
    assert.equal(enter(p, 'out00'), id);
    if (boss === 8510000) continue;
    p.c.quests[6904] = 1;
    assert.equal(enter(p, 'boss00'), id + 2);
    assert([...p.field.mobs.values()].some((m) => m.spawn.MapleId === boss));
    delete p.c.quests[6904];
  }
  p.warp(240040610);
  assert.equal(enter(p, 'in00'), 240040610);
  p.c.quests[3706] = 1;
  assert.equal(enter(p, 'in00'), 240040610);
  p.give(4001094, 1);
  assert.equal(enter(p, 'in00'), 240040611);
  assert.equal(held(p.c, 4001094), 1);
});

test('quest gates reject ineligible players, preserve the egg and summon the matching bird without artwork', async (t) => {
  const { add } = await world(t);
  const p = await add('Feathers');
  for (const [id, k, quest, to, egg] of [
    [105090700, 'in00', 6110, 910500100, 0],
    [101030104, 'pt00', 6201, 910200000, 0],
    [211042200, 'in00', 6240, 921100200, 4001113],
    [211040700, 'in00', 6242, 921100210, 4001114],
    [100030000, 'quest00', 2073, 900000000, 0],
    [230040300, 'in01', 6132, 923000100, 0],
  ] as const) {
    p.warp(id);
    assert.equal(enter(p, k), id);
    p.c.quests[quest] = 1;
    assert.equal(enter(p, k), to);
    delete p.c.quests[quest];
    if (!egg) continue;
    assert.equal(held(p.c, egg), 1);
    p.warp(240010700);
    p.c.quests[quest + 1] = 1;
    assert.equal(enter(p, 'pt00'), 924000100);
    assert(
      [...p.field.mobs.values()].some((m) => m.spawn.MapleId === (quest === 6240 ? 9300089 : 9300090)),
    );
    delete p.c.quests[quest + 1];
  }
  assert.equal(held(p.c, 4161017), 1);
});

test('the shrine is private, requires the quest key, and awards the shield only after a clear', async (t) => {
  const { add, channel } = await world(t);
  const p = await add('Shrinekeeper');
  p.c.level = 120;
  p.c.job = 132;
  p.c.quests[6153] = 1;
  p.warp(105090800);
  assert.equal(enter(p, 'in00'), 105090800);
  p.give(4031475, 1);
  assert.equal(enter(p, 'in00'), 910500200);
  assert.notEqual(channel.field(910500200), p.field);
  enter(p, 'in00');
  assert.equal(held(p.c, 4031471), 0);
  for (const mob of [...p.field.mobs.values()]) damageMob(p, mob, mob.hp);
  channel.tick(channel.now() + 1000);
  assert.equal(p.field.mobs.size, 0);
  enter(p, 'in00');
  enter(p, 'in00');
  assert.equal(held(p.c, 4031471), 1);
  assert.equal(held(p.c, 4031475), 1);
  assert.equal(enter(p, 'out01'), 105090200);
  assert.equal(channel.instances.size, 0);
  assert.equal(recoverTrip(910500200), 105090800);
});

test('shield and escort candidates can enter and leave their private training rooms', async (t) => {
  const { add, channel } = await world(t);
  const p = await add('Escort');
  p.c.level = 120;
  p.c.job = 112;
  p.c.quests[6180] = 1;
  p.warp(240010400);
  talkOwn(p, 2081009);
  yes(p);
  assert.equal(p.c.map, 924000000);
  talkOwn(p, 2081010);
  yes(p);
  assert.equal(p.c.map, 924000001);
  talkOwn(p, 2081010);
  yes(p);
  assert.equal(p.c.map, 924000002);
  talkOwn(p, 2081010);
  assert.equal(p.c.map, 240010400);
  p.c.quests[6192] = 1;
  p.warp(211000001);
  talkOwn(p, 2020008);
  yes(p);
  assert.equal(p.c.map, 921100300);
  assert.equal(enter(p, 'out01'), 921100300);
  let guarded = 0;
  for (const mob of [...p.field.mobs.values()])
    if (!mob.friendly) damageMob(p, mob, mob.hp);
    else guarded++;
  assert.equal(guarded, 1);
  assert.equal(enter(p, 'out01'), 921100301);
  talkOwn(p, 2022004);
  assert.equal(p.c.map, 211000001);
  assert.equal(held(p.c, 4031495), 1);
  assert.equal(channel.instances.size, 0);
});

test('winter shuttle, snowmen and Haunted House chimney connect to the seasonal maps', async (t) => {
  const { add } = await world(t);
  const p = await add('Wintertime');
  p.warp(200000100);
  talkOwn(p, 2012006);
  answer(p, 4);
  assert.equal(p.c.map, 209000000);
  talkOwn(p, 2001003);
  answer(p, 4);
  assert.equal(p.c.map, 209000015);
  talkOwn(p, 2001004);
  yes(p);
  assert.equal(p.c.map, 209000000);
  p.warp(682000000);
  assert.equal(enter(p, 'st01'), 682000100);
  assert.equal(enter(p, 'cm00'), 682000200);
  assert.equal(enter(p, 'rmL00'), 682000800);
  assert.equal(enter(p, 'cm01'), 682000200);
  assert.equal(enter(p, 'rmF00'), 682000100);
  assert.equal(enter(p, 'st00'), 682000000);
});

test('every registered public route has a destination in the bundled map set', () => {
  let count = 0;
  for (const [id, map] of data.maps)
    for (const g of map.Portals)
      if (g.Script) {
        for (const to of scriptedDestinations(id, g.Script)) {
          assert(data.maps.has(to), g.Script + ' to ' + to);
          count++;
        }
      }
  assert(count > 40);
});

test('quest NPCs open practice rooms only while their objectives are active', async (t) => {
  const { add } = await world(t);
  const p = await add('Magicgate');
  p.c.level = 120;
  for (const [job, origin, npc, q, target] of [
    [312, 105090200, 1061012, 6108, 910500000],
    [422, 103000003, 1052001, 6141, 910300000],
    [232, 230040001, 2060100, 6301, 923000000],
    [212, 220050300, 2041023, 6225, 922020100],
  ] as const) {
    p.c.job = job;
    p.c.quests[q] = 1;
    if (q === 6225) p.c.completed[6226] = Date.now();
    p.warp(origin);
    if (q === 6301) {
      talkOwn(p, npc);
      yes(p);
      assert.equal(p.c.map, origin);
      p.give(4000175, 1);
    }
    talkOwn(p, npc);
    yes(p);
    assert.equal(p.c.map, target);
    if (q === 6301) assert.equal(held(p.c, 4000175), 0);
    delete p.c.quests[q];
  }
});

test('the hidden balcony opens for the Night Lord and the guild office issues one quest marble', async (t) => {
  const { add } = await world(t);
  const p = await add('Windstorm');
  p.warp(220010001);
  p.c.level = 120;
  p.c.job = 412;
  assert.equal(enter(p, 'pt00'), 220010001);
  p.give(4001110, 1);
  assert.equal(enter(p, 'pt00'), 922020200);
  p.c.quests[6230] = 1;
  p.warp(200000301);
  talkOwn(p, 2010008);
  yes(p);
  talkOwn(p, 2010008);
  yes(p);
  assert.equal(held(p.c, 4031456), 1);
});
