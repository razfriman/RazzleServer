import assert from 'node:assert/strict';
import { once } from 'node:events';
import test, { type TestContext } from 'node:test';
import { Adventure } from '../src/browser/adventure.ts';
import { startBrowser } from '../src/browser/host.ts';
import type { Command, Event } from '../src/browser/messages.ts';
import { faceItem, faceOf, faces } from '../src/client/faces.ts';
import type { Motion } from '../src/client/physics.ts';
import { scrollFits, whiteScroll } from '../src/client/scrolls.ts';
import { Ledger } from '../src/client/wire.ts';
import { settings } from '../src/config.ts';
import { point } from '../src/game/data.ts';
import { find } from '../src/game/inventory.ts';
import { Player } from '../src/game/player.ts';
import { docked } from '../src/game/travel.ts';
import { Runtime } from '../src/server/runtime.ts';
import { player } from './web.ts';
import { character, config, data, world } from './world.ts';

/** A world whose clock and dice the test holds, with players in it through the browser's side of the server. */
async function stage(t: TestContext) {
  const at = { now: 1_000_000, roll: 0 };
  const { store, channel } = await world(
    t,
    ':memory:',
    () => at.now,
    () => at.roll,
  );
  const enter = async (name: string, map = config.DefaultMapId) => {
    const account = await store.login(name, 'testing', true);
    assert(typeof account !== 'number');
    const c = character(name, account.id);
    c.map = map;
    assert(store.create(c));
    const events: Event[] = [];
    const ledger = new Ledger();
    const p: Player = new Player({
      character: c,
      store,
      channel,
      config,
      admin: false,
      send: (signal) => game.receive(signal),
      lookup: (n) => channel.online.get(n.toLowerCase()),
    });
    const game: Adventure = new Adventure(p, (e) => events.push(ledger.read(e)));
    p.join();
    return {
      p,
      events,
      send: (msg: Command) => game.input(msg),
      step: (seconds = 1 / 30) => {
        at.now += seconds * 1000;
        game.step(at.now);
      },
      show: () => game.snapshot(),
      notices: () => events.flatMap((e) => (e.type === 'notice' ? [e.text] : [])),
      last: <T extends Event['type']>(type: T) =>
        events.findLast((e) => e.type === type) as (Event & { type: T }) | undefined,
      /** Drop onto the ground at a point. */
      stand: (x: number, y: number) => {
        const { motion } = game as unknown as { motion: Motion };
        motion.restore({ ...motion.save(), x, y: y - 3, vx: 0, vy: 0, floor: 0 });
        for (let i = 0; i < 10; i++) game.step((at.now += 33));
      },
      uid: (id: number) => p.c.items.find((i) => i.id === id)?.uid ?? 0,
    };
  };
  return { at, store, channel, enter };
}

test("scrolls follow the client's chances, and a White Scroll keeps the slot", async (t) => {
  const { at, enter } = await stage(t);
  const smith = await enter('Smith');
  const { p } = smith;
  const sword = find(p.c, 1, -11)!;
  const slots = data.items.get(sword.id)!.UpgradesAvailable!;
  const [sure, risky] = [2043000, 2043001];
  assert(scrollFits(sure, sword.id) && !scrollFits(sure, 1040002));
  assert.equal(data.items.get(risky)!.Scroll!.Success, 60);
  for (const id of [sure, risky, whiteScroll]) p.give(id, 3);
  const use = (id: number, white = false) => {
    at.roll = 0.6;
    smith.send({ type: 'scroll', uid: smith.uid(id), gear: sword.uid, ...(white && { white }) });
  };
  // The 100% scroll works on any roll; at 0.60 the 60% one just misses.
  use(sure);
  assert.deepEqual([sword.slots, sword.successes, sword.bonus], [slots - 1, 1, { WeaponAttack: 1 }]);
  assert.deepEqual(smith.last('scrolled'), { type: 'scrolled', id: p.c.id, success: true });
  use(risky, true);
  assert.equal(sword.slots, slots - 1);
  assert.equal(p.c.items.find((i) => i.id === whiteScroll)!.quantity, 2);
  use(risky);
  assert.deepEqual([sword.slots, sword.successes], [slots - 2, 1]);
  assert.equal(smith.last('scrolled')!.success, false);
  // The browser is told how many upgrades are left.
  smith.show();
  const stats = smith.last('stats')!;
  assert.equal(stats.items.find((i) => i.uid === sword.uid)?.slots, slots - 2);
  // A scroll for something else, or gear with nothing left, is refused and kept.
  p.give(2040000, 1);
  use(2040000);
  assert.match(smith.notices().at(-1)!, /does not go on/);
  sword.slots = 0;
  use(sure);
  assert.match(smith.notices().at(-1)!, /no upgrades left/);
  assert.equal(p.c.items.find((i) => i.id === sure)!.quantity, 2);
});

test('a cursed scroll can destroy what it fails on', async (t) => {
  const { at, enter } = await stage(t);
  const { p, send, uid } = await enter('Gambler');
  const [id, info] = [...data.items].find(
    ([id, i]) => i.Scroll?.Cursed && scrollFits(id, 1302000) && i.Scroll.Success < i.Scroll.Cursed,
  )!;
  p.give(id, 2);
  const sword = find(p.c, 1, -11)!;
  // One number serves both rolls: above the chance to work, below the chance to destroy.
  const { Success } = info.Scroll!;
  at.roll = Success / 100;
  send({ type: 'scroll', uid: uid(id), gear: sword.uid });
  assert.equal(find(p.c, 1, -11), undefined);
});

test('a summoning sack brings its monsters, but not in town', async (t) => {
  const { at, enter } = await stage(t);
  const { p, send, uid, notices } = await enter('Sacker', 100000000);
  p.give(2100000, 3);
  const use = () => send({ type: 'item', uid: uid(2100000) });
  const left = () => p.c.items.find((i) => i.id === 2100000)?.quantity;
  use();
  assert.match(notices().at(-1)!, /cannot summon/);
  assert.equal(left(), 3);
  p.warp(100010000);
  const before = p.field.mobs.size;
  use();
  assert.equal(left(), 2);
  assert(p.field.mobs.size > before);
  // Opened again at once it waits, and loses nothing.
  use();
  assert.equal(left(), 2);
  at.now += 6000;
  use();
  assert.equal(left(), 1);
});

test('a chair adds its recovery, a map seat holds one, and moving stands up', async (t) => {
  const { enter } = await stage(t);
  const [bench] = data.maps.get(100000200)!.Seats.map((s) => point(s.Position));
  const a = await enter('Sitter', 100000200),
    b = await enter('Stander', 100000200);
  for (const q of [a, b]) q.stand(bench!.x, bench!.y);
  a.send({ type: 'action', key: 'sit' });
  assert.deepEqual(a.p.seat, { chair: 0, x: bench!.x, y: bench!.y });
  // The seat is taken, so the next one along is the nearest.
  b.send({ type: 'action', key: 'sit' });
  assert(b.p.seat && b.p.seat.x !== bench!.x);
  a.step();
  assert.equal(a.p.seat?.chair, 0);
  a.send({ type: 'walk', dir: 1 });
  a.step();
  assert.equal(a.p.seat, undefined);
  a.send({ type: 'walk', dir: 0 });
  for (let i = 0; i < 60; i++) a.step();
  // The Relaxer gives 50 HP every ten seconds on top of the usual 10.
  a.p.give(3010000, 1);
  a.p.c.hp = 1;
  a.p.c.maxHp = 500;
  a.send({ type: 'item', uid: a.uid(3010000) });
  const seated = () => a.p.seat?.chair;
  assert.equal(seated(), 3010000);
  for (let i = 0; i <= 11; i++) a.step(1);
  assert.equal(a.p.c.hp, 61);
  a.send({ type: 'action', key: 'attack' });
  assert.equal(a.p.seat, undefined);
});

test('expressions show to the map, and the cash ones need their item', async (t) => {
  const { at, enter } = await stage(t);
  const a = await enter('Smiler'),
    b = await enter('Watcher');
  a.send({ type: 'express', face: 2 });
  assert.deepEqual(b.last('face'), { type: 'face', id: a.p.c.id, face: 2 });
  const wink = faces.indexOf('wink') + 1,
    item = faceItem(wink)!;
  assert.equal(faceOf(item), wink);
  at.now += 1000;
  a.send({ type: 'express', face: wink });
  assert.match(a.notices().at(-1)!, /You need/);
  a.p.give(item, 1);
  at.now += 1000;
  a.send({ type: 'item', uid: a.uid(item) });
  assert.equal(b.last('face')!.face, wink);
  assert(a.uid(item), 'pulling it does not use it up');
});

test('players look at, praise and report each other', async (t) => {
  const { at, enter, store } = await stage(t);
  const a = await enter('Judge'),
    b = await enter('Judged');
  const id = b.p.c.id;
  a.send({ type: 'profile', id });
  const seen = a.last('profile')!;
  assert.deepEqual([seen.name, seen.level, seen.fame], ['Judged', 1, 0]);
  a.send({ type: 'fame', id, up: true });
  assert.match(a.notices().at(-1)!, /level 15/);
  a.p.c.level = 15;
  a.send({ type: 'fame', id, up: true });
  assert.equal(b.p.c.fame, 1);
  assert.match(b.notices().at(-1)!, /Judge raised your fame/);
  a.send({ type: 'fame', id, up: false });
  assert.equal(b.p.c.fame, 1, 'only once a day');
  a.send({ type: 'report', id, reason: 3, text: 'Took my hat' });
  a.send({ type: 'report', id, reason: 3, text: 'Took my hat' });
  store.commit();
  const reports = store.reports();
  assert.equal(reports.length, 1, 'one a minute');
  assert.equal(reports[0]!.type, 3);
  at.now += 61000;
  a.send({ type: 'report', id, reason: 1, text: 'And my axe' });
  assert.equal(store.reports().length, 2);
});

test('items move about the bag, and stars fill up at a shop', async (t) => {
  const { enter } = await stage(t);
  const { p, send, uid } = await enter('Keeper');
  p.give(2000000, 5);
  const potion = p.c.items.find((i) => i.id === 2000000)!;
  send({ type: 'moveItem', uid: potion.uid, to: 9 });
  assert.equal(potion.slot, 9);
  const star = 2070000,
    full = data.items.get(star)!.MaxPerStack!;
  p.give(star, full);
  const stars = p.c.items.find((i) => i.id === star)!;
  stars.quantity = 10;
  p.c.meso = 10000;
  send({ type: 'recharge', uid: uid(star) });
  assert.equal(stars.quantity, 10, 'not without a shop');
  p.shop = [{ MapleId: star, UnitRechargeRate: 1 }] as unknown as typeof p.shop;
  send({ type: 'recharge', uid: uid(star) });
  assert.equal(stars.quantity, full);
  assert.equal(p.c.meso, 10000 - (full - 10));
});

test('a pet obeys the words it knows', async (t) => {
  const { at, enter } = await stage(t);
  const { p, send, last, uid, step } = await enter('Trainer', 100010000);
  p.give(5000000, 1);
  send({ type: 'item', uid: uid(5000000) });
  step();
  const pet = p.c.items.find((i) => i.id === 5000000)!.pet!;
  send({ type: 'chat', text: 'What a nice day' });
  assert.equal(last('petSays'), undefined);
  at.now += 6000;
  send({ type: 'chat', text: 'Kitty, sit!' });
  assert.deepEqual(last('petSays'), {
    type: 'petSays',
    owner: p.c.id,
    act: 'rest0',
    text: 'meow~',
  });
  assert.equal(pet.closeness, 1);
  // On a bad roll it does not listen, and learns nothing.
  at.now += 6000;
  at.roll = 0.99;
  send({ type: 'chat', text: 'sit' });
  assert.equal(last('petSays')!.act, 'stand1');
  assert.equal(pet.closeness, 1);
});

test('the selected follower responds under its own frame ID', async (t) => {
  const { at, enter } = await stage(t);
  const { p, send, last, uid, step } = await enter('Leader', 100010000);
  p.c.skills[8] = 1;
  for (const id of [5000001, 5000000]) {
    assert(p.give(id, 1));
    send({ type: 'item', uid: uid(id) });
  }
  step();
  const kitty = p.companions.views().find((v) => v.template === 5000000)!;
  assert(kitty.key && kitty.key !== p.c.id * 4);
  send({ type: 'petLead', uid: uid(5000000) });
  at.now += 6000;
  send({ type: 'chat', text: 'Kitty, sit!' });
  assert.equal(last('petSays')?.petId, kitty.key);
  assert.equal(p.c.items.find((i) => i.id === 5000000)?.pet?.closeness, 1);
  assert.equal(p.c.items.find((i) => i.id === 5000001)?.pet?.closeness, 0);
});

test("the station's ship comes and goes with the timetable", async (t) => {
  const { at, enter } = await stage(t);
  at.now = 600_000 * 5;
  assert(docked(at.now) && !docked(at.now + 300_000));
  const { events, step, last } = await enter('Sailor', 101000300);
  for (let i = 0; i < 3; i++) step(1);
  assert.equal(last('ship')!.docked, true);
  at.now += 300_000;
  for (let i = 0; i < 3; i++) step(1);
  assert.equal(last('ship')!.docked, false);
  assert.equal(events.filter((e) => e.type === 'ship').length, 2);
});

test(
  'change channel in the game, and delete a character from the roster',
  { timeout: 30000 },
  async (t) => {
    const runtime = await new Runtime(
      settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 2 }] }),
    ).start();
    const host = await startBrowser(runtime, 0);
    t.after(async () => {
      hero.ws.close();
      mate.ws.close();
      await host.close();
      await runtime.close();
    });
    const hero = await player(host.port, 'Wanderer', true);
    const mate = await player(host.port, 'Mateyyy', true);
    const online = (n: number) => [...runtime.channels[n]!.online.keys()].sort();
    hero.send({ type: 'channel', channel: 1 });
    const field = await hero.read('field');
    assert.equal(field.channel, 2);
    assert.equal(field.id, hero.field.id);
    assert.deepEqual([online(0), online(1)], [['mateyyy'], ['wanderer']]);
    await hero.read('notice', (n) => n.text === 'You are now on channel 2.');
    // Still playing: what they do reaches the new channel.
    hero.send({ type: 'chat', text: 'Hello?' });
    await hero.read('chat', (c) => c.text === 'Hello?');

    hero.send({ type: 'roster' });
    const roster = await hero.read('roster');
    assert.equal(roster.characters.length, 1);
    hero.send({ type: 'delete', id: hero.id, name: 'Somebody' });
    assert.match((await hero.read('error')).text, /Type the character's name/);
    // Nobody deletes another account's character.
    hero.send({ type: 'delete', id: mate.id, name: 'Mateyyy' });
    assert.match((await hero.read('error')).text, /gone already/);
    hero.send({ type: 'delete', id: hero.id, name: 'wanderer' });
    assert.equal((await hero.read('roster')).characters.length, 0);
    hero.ws.close();
    await once(hero.ws, 'close');
  },
);

test('a guild master hands the guild over before they can be deleted', async (t) => {
  const { enter, store } = await stage(t);
  const a = await enter('Founder'),
    b = await enter('Member');
  const { guilds } = a.p.social;
  a.p.c.level = 30;
  a.p.c.meso = 10_000_000;
  assert(guilds.create(a.p, 'Keepers').ok);
  const g = guilds.of(a.p)!;
  assert(guilds.invite(a.p, b.p).ok);
  assert(guilds.accept(b.p).ok);
  assert(!guilds.release(store, 0, a.p.c.id).ok);
  assert(guilds.release(store, 0, b.p.c.id).ok);
  assert.equal(g.members.size, 1);
  assert(guilds.release(store, 0, a.p.c.id).ok);
  assert.equal(guilds.of(a.p), undefined);
});
