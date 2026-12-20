import { shopAction, shopCommand } from '../src/game/shop.ts';
import { replaceScripts } from '../src/scripts/reload.ts';
import { scripts } from '../src/scripts/npcs.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { In, Out } from '../src/protocol/opcodes.ts';
import { Reader, Writer } from '../src/protocol/packet.ts';
import { damageMob } from '../src/game/combat.ts';
import { guildRules } from '../src/game/guilds.ts';
import { find } from '../src/game/inventory.ts';
import { onKill } from '../src/game/quests.ts';
import { converse, handle, party, talk, talkOwn, world, yes } from './world.ts';

test('world party membership, healing, reputation limits and mutually accepted buddies', async (t) => {
  const { add, store } = await world(t);
  const a = await add('Priest'),
    b = await add('Knight'),
    c = await add('Stranger');
  party(a, b);
  handle(c, new Writer(In.PartyCreate).u8(3).i32(a.social.party(a)!.id));
  assert(!a.social.party(c));
  Object.assign(a.c, {
    level: 40,
    job: 230,
    mp: 500,
    maxMp: 500,
    hp: 100,
    maxHp: 500,
    skills: { 2301002: 1 },
  });
  b.c.hp = c.c.hp = 1;
  handle(a, new Writer(In.SkillUse).i32(2301002).u8(1));
  assert.equal(a.c.hp, 125);
  assert.equal(a.c.mp, 488);
  assert(b.c.hp > 1);
  assert.equal(c.c.hp, 1);
  assert.equal(store.list(b.c.account, 0)[0]!.hp, b.c.hp);
  handle(a, new Writer(In.RemoteModifyFame).i32(b.c.id).bool(true));
  handle(a, new Writer(In.RemoteModifyFame).i32(b.c.id).bool(true));
  assert.equal(store.list(b.c.account, 0)[0]!.fame, 1);
  handle(a, new Writer(In.Buddy).u8(1).string(b.c.name));
  assert.equal(store.contacts(a.c.id)[0]!.accepted, 0);
  handle(b, new Writer(In.Buddy).u8(2).i32(a.c.id));
  assert.equal(store.contacts(a.c.id)[0]!.accepted, 1);
  handle(b, new Writer(In.PartyCreate).u8(5).i32(a.c.id));
  assert.equal(a.social.members(a).length, 2);
  a.leave();
  assert(!b.social.party(b));
});
test('Mai counts only the monsters she asks for, and the finished quest survives relog without replay', async (t) => {
  const { add, store } = await world(t);
  const p = await add('Apprentice');
  p.warp(50000);
  talk(p, 12100);
  converse(p, /Mai's Training/);
  assert.equal(store.list(p.c.account, 0)[0]!.quests[1016], 0);
  // Snails, Blue Snails and Shrooms count; a Stump does not.
  for (const mob of [100100, 100101, 120100]) for (let i = 0; i < 12; i++) onKill(p, mob);
  onKill(p, 130100);
  assert.deepEqual(p.c.questKills?.[1016], { 100100: 10, 100101: 10, 120100: 10 });
  const exp = p.c.exp + p.c.level * 100000;
  talk(p, 12100);
  converse(p, /Mai's Training/);
  assert(p.c.exp + p.c.level * 100000 > exp);
  talk(p, 12100);
  assert(
    !converse(p).some((t) => t.includes("Mai's Training")),
    'a finished quest is not offered again',
  );
  p.leave();
  const saved = store.list(p.c.account, 0)[0]!;
  assert(saved.completed[1016]);
  assert.equal(saved.quests[1016], undefined);
  assert.equal(saved.questKills?.[1016], undefined);
  // Her final training follows straight on.
  assert.equal(saved.quests[1017], 0);
});
test('upgrade only a matching item, then preserve its ID and bonuses across drop, pickup and storage', async (t) => {
  const { add, store } = await world(t);
  const p = await add('Smith');
  p.give(2043000, 1);
  const use = (n: number) => handle(p, new Writer(In.InventoryUseScrollOnItem).i16(1).i16(n));
  use(-5);
  assert(find(p.c, 2, 1));
  use(-11);
  assert(!find(p.c, 2, 1));
  const sword = find(p.c, 1, -11)!;
  assert.equal(sword.slots, 6);
  assert.equal(sword.bonus?.WeaponAttack, 1);
  const move = (from: number, to: number) =>
    handle(p, new Writer(In.InventoryChangeSlot).u8(1).i16(from).i16(to).i16(1));
  move(-11, 1);
  move(1, 0);
  const d = [...p.field.drops.values()][0]!;
  handle(p, new Writer(In.DropPickup).point(d.position).i32(d.oid));
  assert.equal(find(p.c, 1, 1)?.uid, sword.uid);
  p.money(500);
  p.warp(101000000);
  talk(p, 1032006);
  handle(p, new Writer(In.NpcStorage).u8(4).i16(1).i32(sword.id).i16(1));
  handle(p, new Writer(In.NpcStorage).u8(3).u8(1).u8(0));
  const restored = find(store.list(p.c.account, 0)[0]!, 1, 1)!;
  assert.equal(restored.uid, sword.uid);
  assert.equal(restored.bonus?.WeaponAttack, 1);
});
test('scheduled boarding and landing use the channel clock', async (t) => {
  let now = 600000;
  const { add, channel } = await world(t, ':memory:', () => now);
  const p = await add('Sailor');
  p.warp(101000300);
  p.money(1000);
  talk(p, 1032007);
  yes(p);
  talk(p, 1032008);
  assert.equal(p.c.map, 101000301);
  now += 300000;
  channel.tick(now);
  assert.equal(p.c.map, 200090010);
  now += 300000;
  channel.tick(now);
  assert.equal(p.c.map, 200000100);
  assert.equal(p.c.meso, 0);
  assert(!p.inTransit);
});
test('Kerning party plays through five isolated stages and cleans up the bonus map', async (t) => {
  let now = 1000;
  const { add, channel } = await world(
    t,
    ':memory:',
    () => now,
    () => 0,
  );
  const a = await add('Leader'),
    b = await add('Second'),
    c = await add('Third'),
    d = await add('Fourth');
  const group = [a, b, c, d];
  for (const p of group) {
    p.c.level = 21;
    p.warp(103000000);
  }
  party(a, b, c, d);
  // Two of the four share a guild, which earns points when they clear it.
  a.money(guildRules.createCost);
  assert(a.social.guilds.create(a, 'Clearers').ok);
  assert(a.social.guilds.invite(a, b).ok && a.social.guilds.accept(b).ok);
  const clearers = a.social.guilds.of(a)!;
  talk(a, 9020000);
  yes(a);
  assert.equal(a.c.map, 103000800);
  assert.notEqual(a.field, channel.field(103000800));
  assert(!b.warp(100000000));
  for (const q of [b, c, d]) {
    for (const mob of [...q.field.mobs.values()].slice(0, 3)) damageMob(q, mob, mob.hp);
    talk(q, 9020001);
  }
  talk(a, 9020001);
  assert.equal(a.c.map, 103000801);
  talk(a, 9020001);
  assert.equal(a.c.map, 103000801);
  const puzzles = [
    [
      [-719, -50],
      [-584, -50],
      [-481, -50],
    ],
    [
      [1030, -135],
      [942, -195],
      [764, -195],
    ],
    [
      [860, -130],
      [928, -130],
      [997, -130],
    ],
  ];
  for (const points of puzzles) {
    points.forEach(([x, y], i) => (group[i + 1]!.body.position = { x: x!, y: y! }));
    talk(a, 9020001);
  }
  assert.equal(a.c.map, 103000804);
  for (const mob of a.field.mobs.values()) damageMob(a, mob, mob.hp);
  talk(a, 9020001);
  assert.equal(a.c.map, 103000805);
  assert(group.every((q) => q.c.flags.kerning === 1));
  assert.equal(clearers.points, 2 * guildRules.partyQuestPoints);
  now += 61000;
  channel.tick(now);
  assert(group.every((q) => !q.instance && q.c.map === 103000890));
  assert.equal(channel.instances.size, 0);
});
test('pet items and timed summons use separate state', async (t) => {
  const { add, packets } = await world(t);
  const p = await add('Ranger');
  assert(p.give(5000000, 1));
  handle(p, new Writer(In.PetEnterField).i16(1));
  assert(packets.some((w) => w[0] === Out.PetEnter));
  p.c.skills[3111002] = 1;
  p.c.job = 311;
  p.c.mp = p.c.maxMp = 100;
  handle(p, new Writer(In.SkillUse).i32(3111002).u8(1));
  assert(packets.some((w) => w[0] === Out.SummonEnter));
  p.tick(Date.now() + 120000);
  assert(packets.some((w) => w[0] === Out.SummonLeaveField));
});

test('shop charges once, persists gifts, and preserves serial numbers across locker transfers', async (t) => {
  const { add, store } = await world(t);
  const p = await add('Customer'),
    q = await add('Receiver');
  p.money(600000);
  shopCommand(p, 'exchange', '5500');
  // A Brown Kitty, then a 90-day Megaphone, both for the receiver.
  shopCommand(p, 'gift', '60000000', q.c.name);
  assert.equal(store.wallet(0, p.c.account).points, 600);
  const gift = store.wallet(0, q.c.account).items[0]!;
  assert.equal(gift.id, 5000000);
  shopCommand(q, 'claim', '1');
  assert.equal(store.wallet(0, q.c.account).items.length, 0);
  const pet = find(q.c, 5, 1)!;
  assert.equal(pet.serial, gift.serial);
  assert(pet.pet);
  const action = (w: Writer) =>
    shopAction(store, q.data, q.c, In.ShopAction, new Reader(w.build()))[0]!.build()[1];
  const deposit = new Writer().u8(11).i64(BigInt(gift.serial!)).u8(5);
  assert.equal(action(deposit), 49);
  assert.equal(action(deposit), 33);
  assert.equal(store.wallet(0, q.c.account).items.length, 1);
  const withdraw = new Writer().u8(10).i64(BigInt(gift.serial!)).u8(5).i16(1);
  assert.equal(action(withdraw), 47);
  assert.equal(action(withdraw), 33);
  assert.equal(store.wallet(0, q.c.account).items.length, 0);
  assert.equal(store.list(q.c.account, 0)[0]!.items.filter((i) => i.serial === gift.serial).length, 1);
  shopCommand(p, 'gift', '30100000', q.c.name);
  assert.equal(store.wallet(0, p.c.account).points, 300);
  const megaphone = store.wallet(0, q.c.account).items[0]!;
  assert(megaphone.expires);
  shopCommand(q, 'claim', '1');
  assert(q.c.items.some((i) => i.serial === megaphone.serial));
  q.tick(megaphone.expires + 1);
  assert(!q.c.items.some((i) => i.serial === megaphone.serial));
});
test('second advancement trials isolate spawns and issue proof once', async (t) => {
  let now = 10000;
  const { add, channel } = await world(t, ':memory:', () => now);
  const p = await add('Candidate');
  p.c.level = 30;
  p.c.job = 100;
  p.warp(102020300);
  talk(p, 1072000);
  yes(p);
  assert(p.instance);
  assert.notEqual(p.field, channel.field(108000300));
  for (let round = 0; round < 30; round++) {
    const m = [...p.field.mobs.values()][0]!;
    damageMob(p, m, m.hp);
    now += 10000;
    channel.tick(now);
  }
  talk(p, 1072004);
  assert.equal(p.c.flags.secondTrial, 1);
  assert.equal(p.c.map, 102020300);
  assert(!p.instance);
});
test('two parties cannot share private fields, and disconnect ends only its own run', async (t) => {
  let now = 1000;
  const { add, channel } = await world(t, ':memory:', () => now);
  const leaders = [];
  for (let i = 0; i < 2; i++) {
    const team = [];
    for (let j = 0; j < 4; j++) {
      const q = await add('Party' + i + j);
      q.c.level = 23;
      q.warp(103000000);
      team.push(q);
    }
    const leader = team[0]!;
    party(leader, ...team.slice(1));
    talk(leader, 9020000);
    yes(leader);
    leaders.push(leader);
  }
  assert.equal(channel.instances.size, 2);
  assert.notEqual(leaders[0]!.field, leaders[1]!.field);
  leaders[0]!.leave();
  assert.equal(channel.instances.size, 1);
  now += 1800001;
  channel.tick(now);
  assert.equal(channel.instances.size, 0);
  assert([...channel.online.values()].every((p) => p.c.map === 103000890));
});
test('bad script reload retains the registry and an in-flight conversation', async (t) => {
  const { add } = await world(t);
  const p = await add('Reader');
  talk(p, 9900000);
  assert.throws(() => replaceScripts(new Map([['levelUP', 3]])));
  assert(scripts.has('levelUP'));
  yes(p);
  assert.equal(find(p.c, 2, 1)?.quantity, 5);
});

test('train from level one to Fighter through attacks, AP spending and instructor prompts', async (t) => {
  let now = 10000;
  const { add, store, channel, packets } = await world(
    t,
    ':memory:',
    () => now,
    () => 0.9,
  );
  channel.world.ExperienceRate = 100;
  const p = await add('Squire');
  function train(level: number) {
    assert(p.warp(40000));
    for (let i = 0; p.c.level < level && i < 3000; i++) {
      now += 1000;
      if (!p.field.mobs.size) {
        now += 30000;
        channel.tick(now);
      }
      const mob = p.field.mobs.values().next().value!;
      p.body.position = mob.position;
      handle(
        p,
        new Writer(In.AttackMelee)
          .u8(17)
          .i32(0)
          .u8(2)
          .u8(1)
          .u8(0)
          .i32(mob.oid)
          .zeros(14)
          .u32(9)
          .point(mob.position),
      );
      const points = p.c.ap;
      for (let j = 0; j < points; j++) handle(p, new Writer(In.DistributeAp).i32(64));
      packets.length = 0;
    }
    assert.equal(p.c.level, level);
    assert(p.warp(102000003));
    talkOwn(p, 1022000);
  }
  train(10);
  yes(p);
  assert.equal(p.c.job, 100);
  train(30);
  handle(p, new Writer(In.NpcChat).u8(4).u8(1).i32(0));
  yes(p);
  p.leave();
  const saved = store.list(p.c.account, 0)[0]!;
  assert.equal(saved.job, 110);
  assert.equal(saved.level, 30);
  assert.equal(saved.ap, 0);
  assert(saved.kills > 100);
});
test('temporary party bonuses expire, clamp on recovery and clear before channel transfer', async (t) => {
  let now = 20000;
  const { add, store, packets } = await world(t, ':memory:', () => now);
  const p = await add('Spearman'),
    q = await add('Page');
  party(p, q);
  Object.assign(p.c, { level: 40, job: 130, mp: 100, maxMp: 100, skills: { 1301007: 1 } });
  Object.assign(q.c, { hp: 500, maxHp: 500, mp: 100, maxMp: 100 });
  const cast = () => handle(p, new Writer(In.SkillUse).i32(1301007).u8(1));
  cast();
  assert(packets.some((w) => w[0] === Out.SkillsGiveBuff && w.readUInt32LE(1) === 0x6000));
  assert.equal(q.buffs.maxHp, 510);
  const heal = () => handle(q, new Writer(In.HealOverTime).i32(0).i16(10).i16(2));
  heal();
  assert.equal(q.c.hp, 510);
  assert.equal(store.list(q.c.account, 0)[0]!.hp, 500);
  now += 10001;
  q.tick(now);
  assert.equal(q.c.hp, 500);
  assert.equal(q.c.mp, 100);
  cast();
  heal();
  assert.equal(q.c.hp, 510);
  q.leave(true);
  assert.equal(q.c.hp, 500);
  assert.equal(q.c.mp, 100);
});
test('the world spawn rate sets how fast killed monsters come back', async (t) => {
  let now = 1000;
  const { channel } = await world(t, ':memory:', () => now);
  const field = channel.field(40000)!;
  const count = field.mobs.size;
  assert(count > 0);
  const kill = () => {
    const mob = [...field.mobs.values()][0]!;
    field.kill(mob);
    return mob.spawn.RespawnTime || 7;
  };
  // At 0× a killed monster stays gone.
  channel.world.SpawnRate = 0;
  kill();
  now += 3600000;
  channel.tick(now);
  assert.equal(field.mobs.size, count - 1);
  // Raising the rate brings back monsters that are already waiting.
  channel.world.SpawnRate = 1;
  channel.tick(now);
  assert.equal(field.mobs.size, count);
  // At 4× a monster returns after a quarter of its usual wait, not before.
  channel.world.SpawnRate = 4;
  const wait = kill() * 1000;
  now += wait / 4 - 100;
  channel.tick(now);
  assert.equal(field.mobs.size, count - 1);
  now += 100;
  channel.tick(now);
  assert.equal(field.mobs.size, count);
});
test('a pack of cash items lands one to a slot, each with its own serial', async (t) => {
  const { add, store } = await world(t);
  const p = await add('Shouter');
  p.money(300000);
  shopCommand(p, 'exchange', '3000');
  // Eleven Megaphones for 3,000 NX: one locker entry, eleven items once taken.
  shopCommand(p, 'buy', '30100001');
  const pack = store.wallet(0, p.c.account).items[0]!;
  assert.equal(pack.quantity, 11);
  shopCommand(p, 'claim', '1');
  const megaphones = p.c.items.filter((i) => i.id === 5071000);
  assert.equal(megaphones.length, 11);
  assert.equal(new Set(megaphones.map((i) => i.serial)).size, 11);
  assert(megaphones.some((i) => i.serial === pack.serial));
});
