import test from 'node:test';
import assert from 'node:assert/strict';
import { newUid } from '../src/game/character.ts';
import { cast } from '../src/game/skills.ts';
import { feedMount, monsterRider, mountState, riding } from '../src/game/mounts.ts';
import { catchMob } from '../src/game/catching.ts';
import { bodySlots } from '../src/game/inventory.ts';
import { lookKey } from '../src/browser/frames.ts';
import { breedingRoom, kentasReport, leaveBreeding, pheromone } from '../src/game/breeding.ts';
import { PartyQuest } from '../src/game/partyquest.ts';
import { held } from '../src/scripts/exchange.ts';
import type { Player } from '../src/game/player.ts';
import { converse, data, talk, world } from './world.ts';

const hog = 1902000,
  silverMane = 1902001,
  saddle = 1912000;

async function rider(t: Parameters<typeof world>[0], name: string) {
  const clock = { now: 1_000_000 };
  const w = await world(
    t,
    ':memory:',
    () => clock.now,
    () => 0,
  );
  const p = await w.add(name);
  Object.assign(p.c, { level: 70, hp: 5000, maxHp: 5000, mp: 500, maxMp: 500 });
  p.c.skills[monsterRider] = 1;
  return { ...w, p, clock };
}
const wear = (p: Player, id: number, slot: number) =>
  p.c.items.push({ uid: newUid(), id, slot, quantity: 1 });

test('Mounts and saddles have slots of their own', () => {
  assert.deepEqual(bodySlots(data.items.get(hog)!), [-18]);
  assert.deepEqual(bodySlots(data.items.get(saddle)!), [-19]);
  assert.equal(data.items.get(hog)!.RequiredLevel, 70);
  assert.deepEqual(data.items.get(saddle)!.SaddleFor, [1902000, 1902001, 1902002]);
});

test('Monster Rider mounts the hog, speeds the rider, and shows the mount to others', async (t) => {
  const { p } = await rider(t, 'Rider');
  // No mount, no ride.
  cast(p, monsterRider, 1);
  assert.equal(riding(p), undefined);
  wear(p, hog, -18);
  wear(p, saddle, -19);
  assert.equal(lookKey(p.c, riding(p)).split('.').includes(String(hog)), false);
  cast(p, monsterRider, 1);
  const ride = riding(p);
  assert.equal(ride?.mount, hog);
  assert.equal(ride?.speed, 130);
  assert(lookKey(p.c, ride).endsWith(`.${hog}.${saddle}`));
  // A second cast gets down again.
  cast(p, monsterRider, 1);
  assert.equal(riding(p), undefined);
});

test('A mount tires a point a minute, and at 100 it carries no one until fed', async (t) => {
  const { p, clock } = await rider(t, 'Tirer');
  wear(p, hog, -18);
  wear(p, saddle, -19);
  cast(p, monsterRider, 1);
  p.c.flags.mountTired = 98;
  for (let i = 0; i < 2; i++) {
    clock.now += 60_000;
    p.tick(clock.now);
  }
  assert.equal(mountState(p).tiredness, 100);
  assert.equal(riding(p), undefined);
  cast(p, monsterRider, 1);
  assert.equal(riding(p), undefined, 'too tired to ride');
  // A Revitalizer eases 30, and a full feed is worth 2 × level + 6 EXP.
  assert(feedMount(p, data.items.get(2260000)!.MountFood!));
  assert.deepEqual(mountState(p), { level: 1, exp: 8, tiredness: 70 });
  cast(p, monsterRider, 1);
  assert(riding(p));
});

test('Feeding raises the mount a level once its total EXP reaches the table', async (t) => {
  const { p } = await rider(t, 'Feeder');
  wear(p, hog, -18);
  p.c.flags.mountTired = 100;
  p.c.flags.mountExp = 20;
  assert(feedMount(p, 30));
  assert.deepEqual(mountState(p), { level: 2, exp: 28, tiredness: 70 });
  // Nothing to ease, nothing eaten.
  p.c.flags.mountTired = 0;
  assert.equal(feedMount(p, 30), false);
});

test('Only a saddle that fits the mount lets it be ridden', async (t) => {
  const { p } = await rider(t, 'Saddler');
  wear(p, silverMane, -18);
  cast(p, monsterRider, 1);
  assert.equal(riding(p), undefined);
  wear(p, saddle, -19);
  cast(p, monsterRider, 1);
  assert.equal(riding(p)?.speed, 150);
});

test('Pheromone Perfume tames a Tamable Hog in front of the player into a Hog', async (t) => {
  const { p } = await rider(t, 'Tamer');
  assert(p.warp(922200000));
  const f = p.field;
  for (const m of [...f.mobs.values()]) f.mobs.delete(m.oid);
  f.respawn = false;
  const spec = data.items.get(2270000)!.Catch!;
  // Too far away first.
  const far = f.summon(9300101, { x: p.body.position.x - 400, y: p.body.position.y }, p.body.foothold)!;
  assert.equal(catchMob(p, spec), false);
  f.mobs.delete(far.oid);
  p.body.stance = 1;
  f.summon(9300101, { x: p.body.position.x - 60, y: p.body.position.y }, p.body.foothold);
  assert(catchMob(p, spec));
  assert.equal(held(p, hog), 1);
  assert.equal(f.mobs.size, 0);
});

test("Kenta's breeding room: guard the Watchhog for its Pheromones, and leave with no more than five", async (t) => {
  const { p, channel, clock } = await rider(t, 'Guard');
  p.c.quests[6002] = 0;
  assert(p.warp(230000003));
  talk(p, 2060005);
  converse(p, /breeding|Talk to/i);
  assert(p.instance instanceof PartyQuest && p.instance.spec === breedingRoom);
  assert.equal(p.c.map, 923010000);
  const pq = p.instance;
  const watchhog = [...p.field.mobs.values()].find((m) => m.spawn.MapleId === 9300102)!;
  assert(watchhog.friendly);
  // Every 30 seconds the hog drops a Pheromone.
  for (const m of [...p.field.mobs.values()]) if (m !== watchhog) p.field.mobs.delete(m.oid);
  p.field.respawn = false;
  clock.now += 31_000;
  channel.tick(clock.now);
  assert([...p.field.drops.values()].some((d) => d.item === pheromone));
  // Out of time, out to the room beside, then home with five of each at most.
  assert(p.give(pheromone, 7));
  assert(p.give(kentasReport, 6));
  clock.now += 5 * 60_000;
  channel.tick(clock.now);
  assert.equal(p.instance, undefined);
  assert.equal(p.c.map, 923010100);
  assert(leaveBreeding(p));
  assert.equal(p.c.map, 230000003);
  assert.equal(held(p, pheromone), 5);
  assert.equal(held(p, kentasReport), 5);
  void pq;
});

test('Grays wearing the Watchhog down end the run', async (t) => {
  const { p, channel, clock } = await rider(t, 'Watcher');
  p.c.quests[6002] = 0;
  assert(p.warp(230000003));
  assert.equal(PartyQuest.start(p, breedingRoom), undefined);
  const f = p.field;
  const watchhog = [...f.mobs.values()].find((m) => m.spawn.MapleId === 9300102)!;
  const gray = [...f.mobs.values()].find((m) => m.spawn.MapleId === 9300103)!;
  gray.position = { ...watchhog.position };
  watchhog.hp = 50;
  clock.now += 1_000;
  channel.tick(clock.now);
  assert.equal(p.instance, undefined);
  assert.equal(p.c.map, 923010100);
});
