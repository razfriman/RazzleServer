import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { Adventure } from '../src/browser/adventure.ts';
import type { Event } from '../src/browser/messages.ts';
import { recovery } from '../src/game/ability.ts';
import { In } from '../src/protocol/opcodes.ts';
import { Writer } from '../src/protocol/packet.ts';
import { Player } from '../src/game/player.ts';
import { character, config, data, handle, world } from './world.ts';

/** A player in the game through the browser's side of the server, as the host sets one up. */
async function enter(t: TestContext, name: string, send: (e: Event) => void) {
  const { store, channel } = await world(t);
  const account = await store.login(name, 'testing', true);
  assert(typeof account !== 'number');
  const c = character(name, account.id);
  assert(store.create(c));
  const p: Player = new Player({
    character: c,
    store,
    channel,
    config,
    admin: false,
    send: (packet) => game.receive(packet),
    lookup: () => undefined,
  });
  const game: Adventure = new Adventure(p, send);
  p.join();
  return { p, game };
}

test('Haste quickens the player, shows its time and can be ended early', async (t) => {
  const events: Event[] = [];
  const { p, game } = await enter(t, 'Runner', (e) => events.push(e));
  const timers = () => events.findLast((e) => e.type === 'timers');
  const run = () => {
    game.input({ type: 'walk', dir: 1 });
    const from = p.body.position.x;
    for (let i = 0; i < 30; i++) game.step(Date.now());
    const far = p.body.position.x - from;
    game.input({ type: 'walk', dir: -1 });
    for (let i = 0; i < 30; i++) game.step(Date.now());
    return far;
  };
  run();
  const plain = run();
  const haste = 4101004;
  p.c.job = 410;
  p.c.skills[haste] = 20;
  p.c.mp = p.c.maxMp = 500;
  handle(p, new Writer(In.SkillUse).i32(haste).u8(20));
  const quick = run();
  assert(quick > plain * 1.3 && quick < plain * 1.5, `${plain} then ${quick}`);
  game.snapshot();
  const shown = timers()!.buffs[0]!;
  assert.equal(shown.id, haste);
  assert.equal(shown.total, data.skills.get(haste)![20]!.BuffTime! * 1000);
  assert(shown.left <= shown.total && shown.left > shown.total - 5000);
  game.input({ type: 'unbuff', id: haste });
  game.snapshot();
  assert.deepEqual(timers()!.buffs, []);
  assert(Math.abs(run() - plain) < 20);
});

test('standing still for ten seconds gives back HP and MP; walking does not', async (t) => {
  const { p, game } = await enter(t, 'Rester', () => {});
  p.c.hp = p.c.mp = 1;
  const start = Date.now();
  const pass = (from: number, to: number) => {
    for (let s = from; s <= to; s++) game.step(start + s * 1000);
  };
  pass(0, 9);
  assert.deepEqual([p.c.hp, p.c.mp], [1, 1]);
  pass(10, 11);
  assert.deepEqual([p.c.hp, p.c.mp], [11, 4]);
  game.input({ type: 'walk', dir: 1 });
  pass(12, 40);
  assert.deepEqual([p.c.hp, p.c.mp], [11, 4]);
  // Improved HP Recovery and Improved MP Recovery add to it.
  p.c.skills[1000000] = 16;
  p.c.skills[2000000] = 16;
  p.c.level = 30;
  assert.deepEqual(recovery(p.c, data), { hp: 10 + data.skills.get(1000000)![16]!.Hp!, mp: 3 + 48 });
});
