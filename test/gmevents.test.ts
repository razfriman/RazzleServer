import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EventGrounds,
  eventCommand,
  quiz,
  ScrollOfSecrets,
  TreasureScroll,
} from '../src/game/gmevents.ts';
import { held } from '../src/scripts/exchange.ts';
import type { ReactorSpawn } from '../src/game/reactors.ts';
import type { Player } from '../src/game/player.ts';
import { converse, prompt, talk, world } from './world.ts';
import type { Channel } from '../src/game/field.ts';

async function grounds(t: Parameters<typeof world>[0], n: number) {
  let now = 1_000_000;
  const w = await world(
    t,
    ':memory:',
    () => now,
    () => 0,
  );
  const players: Player[] = [];
  for (let i = 0; i < n; i++) {
    const p = await w.add('Racer' + i);
    p.c.level = 30;
    assert(p.warp(220000000));
    players.push(p);
  }
  const host = w.channel.events;
  return { ...w, players, host, advance: (ms: number) => w.channel.tick((now += ms)) };
}
const portal = (p: Player, label: string) => p.field.info.Portals.find((x) => x.Label === label)!;
const take = (p: Player, label: string) => p.channel.events.portal(p, portal(p, label));

test('Ola Ola: Tony takes players in, the gate waits for the start, one portal a tower leads on', async (t) => {
  const { players, host } = await grounds(t, 2);
  const [a, b] = players as [Player, Player];
  // No event yet: Tony has nothing to join.
  talk(a, 9000013);
  assert(!prompt(a)!.options!.some((o) => /Take me/.test(o)));
  converse(a, /Tell me/);
  assert.equal(a.c.map, 220000000);
  assert.match(eventCommand(host, 'ola'), /Opened Ola Ola/);
  for (const p of players) {
    talk(p, 9000013);
    converse(p, /Take me to Ola Ola/);
    assert.equal(p.c.map, 109030001);
  }
  // The way in stays shut until the game master starts it.
  assert.equal(take(a, 'join00'), false);
  assert.match(eventCommand(host, 'start'), /Started Ola Ola/);
  assert.equal(take(a, 'join00'), undefined);
  // With random() at 0, each tower's first top portal is the right one.
  assert.equal(take(b, 'ch01'), true);
  assert.equal(b.c.map, 109030001);
  for (const map of [109030001, 109030002, 109030003]) {
    assert.equal(a.c.map, map);
    assert.equal(take(a, 'ch00'), true);
  }
  assert.equal(a.c.map, EventGrounds.prizes);
  // Pietro gives the winner the Scroll of Secrets, once.
  talk(a, 9000002);
  converse(a);
  assert.equal(held(a, ScrollOfSecrets), 1);
  assert.equal(a.c.map, EventGrounds.exit);
  assert(a.warp(EventGrounds.prizes));
  talk(a, 9000002);
  converse(a);
  assert.equal(held(a, ScrollOfSecrets), 1);
  // The rest go home when the game master ends it.
  assert.match(eventCommand(host, 'stop'), /Ended Ola Ola/);
  assert.equal(b.c.map, EventGrounds.exit);
  assert.equal(host.phase, 'closed');
});

test('The fitness test: the lobby gate opens at the start, and time runs out on the slow', async (t) => {
  const { players, host, advance } = await grounds(t, 2);
  const [a, b] = players as [Player, Player];
  eventCommand(host, 'fitness');
  for (const p of players) assert.equal(host.join(p), undefined);
  assert.equal(take(a, 'in00'), false);
  eventCommand(host, 'start');
  assert.equal(take(a, 'in00'), undefined);
  // The last stage's portal is the finish line.
  assert(a.warp(109040004));
  assert.equal(take(a, 'in00'), true);
  assert.equal(a.c.map, EventGrounds.prizes);
  // Fifteen minutes later, the rest are sent home.
  advance(15 * 60000 + 1000);
  assert.equal(b.c.map, EventGrounds.exit);
  assert.equal(host.phase, 'closed');
});

test('The OX Quiz: questions from the game data, O on the left and X on the right', async (t) => {
  const { players, host, advance, channel } = await grounds(t, 3);
  // Ten different questions, each a statement about the game.
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const questions = quiz({ data: channel.data, loot: channel.loot, random } as Channel, 10);
  assert.equal(questions.length, 10);
  assert.equal(new Set(questions.map((q) => q.text)).size, 10);
  for (const q of questions) assert.match(q.text, /^[A-Z].+\.$/);
  eventCommand(host, 'ox');
  for (const p of players) host.join(p);
  eventCommand(host, 'start');
  const zones = channel.data.maps.get(109020001)!.Zones!;
  const stand = (p: Player, side: 'o' | 'x' | 'neither') => {
    const z = side === 'neither' ? undefined : zones[side]!;
    p.body.position = z ? { x: (z.X1 + z.X2) / 2, y: z.Y2 - 10 } : { x: -225, y: zones.o!.Y2 - 10 };
  };
  const [a, b, c] = players as [Player, Player, Player];
  // Each round: a answers right, b wrong, c not at all.
  const view = host.quizView(a)!;
  assert.equal(view.number, 1);
  const truth = (host as unknown as { questions: { answer: boolean }[] }).questions[0]!.answer;
  stand(a, truth ? 'o' : 'x');
  stand(b, truth ? 'x' : 'o');
  stand(c, 'neither');
  advance(20000);
  assert.equal(host.quizView(a)!.answer, truth);
  assert.equal(a.c.map, 109020001);
  assert.equal(b.c.map, EventGrounds.exit);
  assert.equal(c.c.map, EventGrounds.exit);
  // With one player left, the quiz ends and the survivor wins.
  advance(3000);
  assert.equal(a.c.map, EventGrounds.prizes);
  assert.equal(host.phase, 'closed');
});

test('Find the Jewel: boxes hide Treasure Scrolls, and their holders win when time is up', async (t) => {
  const { players, host, advance, channel } = await grounds(t, 2);
  const [a, b] = players as [Player, Player];
  channel.reactors = (map) =>
    map === 109010100
      ? [
          {
            kind: {
              path: 'Reactor/2202002.img',
              states: [
                { end: false, hitFrames: true, hit: 1 },
                { end: false, hitFrames: false },
              ],
              actions: [],
            },
            x: 100,
            y: 0,
            flip: false,
            layer: 0,
            name: '',
          } as ReactorSpawn,
        ]
      : [];
  eventCommand(host, 'jewel');
  for (const p of players) host.join(p);
  assert.equal(take(a, 'in00'), false);
  eventCommand(host, 'start');
  assert(a.warp(109010100));
  const box = [...a.field.reactors.list.values()][0]!;
  a.body.position = { x: box.spawn.x + 40, y: box.spawn.y };
  assert(a.field.reactors.strike(a, true, 100));
  const scroll = [...a.field.drops.values()].find((d) => d.item === TreasureScroll);
  assert(scroll, 'the box held a Treasure Scroll');
  assert(a.give(TreasureScroll, 1));
  advance(10 * 60000 + 1000);
  assert.equal(a.c.map, EventGrounds.prizes);
  assert.equal(held(a, TreasureScroll), 0);
  assert.equal(b.c.map, EventGrounds.exit);
});
