import assert from 'node:assert/strict';
import test from 'node:test';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { omokSize, roomRefusal } from '../src/game/minigame.ts';
import { Runtime } from '../src/server/runtime.ts';
import { player } from './web.ts';

test('browser players play Omok and Match Cards in game rooms', { timeout: 30000 }, async (t) => {
  const runtime = await new Runtime(
    settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
  ).start();
  const host = await startBrowser(runtime, 0);
  const ada = await player(host.port, 'Adalyn', true, 30000);
  const bo = await player(host.port, 'Bonnie', true, 30000);
  t.after(async () => {
    ada.ws.close();
    bo.ws.close();
    await host.close();
    await runtime.close();
  });
  const online = runtime.channels[0]!.online;
  const a = online.get('adalyn')!,
    b = online.get('bonnie')!;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const town = 100000000;
  a.warp(town, { x: 2000, y: 334 });
  b.warp(town, { x: 2060, y: 334 });
  await ada.read('field', (f) => f.id === town);
  await bo.read('field', (f) => f.id === town);

  // Luna in Henesys sells the sets.
  const stock = runtime.data.npcs.get(1011100)!.ShopItems.map((o) => o.MapleId);
  assert(stock.includes(4080000) && stock.includes(4080100));

  // A room needs the game set.
  assert.equal(roomRefusal(a, 4080000), 'You need that game set.');
  a.give(4080000, 1);
  a.give(4080100, 1);
  assert.equal(roomRefusal(a, 4080000), undefined);
  ada.send({ type: 'game', op: 'open', id: 4080000, text: 'Omok anyone?' });
  let room = (await ada.read('community', (c) => !!c.game)).game!;
  assert.deepEqual(
    [room.kind, room.mine, room.playing, room.omok?.pieces],
    ['omok', true, false, [4030000, 4030001]],
  );

  // Bonnie sees the sign, sits down and says she is ready; Adalyn starts.
  const sign = (
    await bo.read('frame', (f) => f.companions.some((c) => c.kind === 'game'))
  ).companions.find((c) => c.kind === 'game')!;
  assert.deepEqual([sign.name, sign.template, sign.act], ['Omok anyone?', 4080000, '1']);
  bo.send({ type: 'game', op: 'visit', id: -sign.id - 1 });
  await bo.read('community', (c) => c.game?.visitor?.name === 'Bonnie');
  ada.send({ type: 'game', op: 'start' });
  await wait(100);
  assert.equal(a.game!.playing, false, 'not before the visitor is ready');
  bo.send({ type: 'game', op: 'ready' });
  await ada.read('community', (c) => !!c.game?.visitor?.ready);
  ada.send({ type: 'game', op: 'start' });
  room = (await ada.read('community', (c) => !!c.game?.playing)).game!;
  assert.equal(room.yourTurn, true);

  // Out of turn moves do nothing; a row of five wins.
  const cell = (x: number, y: number) => y * omokSize + x;
  bo.send({ type: 'game', op: 'move', index: cell(0, 0) });
  for (let i = 0; i < 5; i++) {
    ada.send({ type: 'game', op: 'move', index: cell(3 + i, 7) });
    await wait(40);
    if (i < 4) {
      bo.send({ type: 'game', op: 'move', index: cell(3 + i, 8) });
      await wait(40);
    }
  }
  room = (await ada.read('community', (c) => c.game?.result === 'won')).game!;
  assert.equal(room.omok!.board[cell(0, 0)], 0);
  assert.equal(room.omok!.board[cell(7, 7)], 1);
  assert.equal(room.omok!.board[cell(3, 8)], 2);
  assert.deepEqual([room.owner.wins, room.visitor!.losses], [1, 1]);

  // The loser moves first next game; a tie is offered and accepted.
  bo.send({ type: 'game', op: 'ready' });
  await wait(60);
  ada.send({ type: 'game', op: 'start' });
  room = (await bo.read('community', (c) => !!c.game?.playing)).game!;
  assert.equal(room.yourTurn, true);
  bo.send({ type: 'game', op: 'tie' });
  await ada.read('community', (c) => c.game?.tieOffer === 'theirs');
  ada.send({ type: 'game', op: 'tieyes' });
  room = (await ada.read('community', (c) => c.game?.result === 'tie')).game!;
  assert.equal(room.owner.ties, 1);

  // Leaving the room ends it for both.
  ada.send({ type: 'game', op: 'leave' });
  await bo.read('community', (c) => !c.game);
  assert.equal(a.field.games.size, 0);

  // Match Cards: matches score and keep the turn, misses pass it.
  ada.send({ type: 'game', op: 'open', id: 4080100, text: 'Cards', count: 12 });
  room = (await ada.read('community', (c) => c.game?.kind === 'cards')).game!;
  assert.equal(room.cards!.count, 12);
  bo.send({ type: 'game', op: 'visit', id: a.c.id });
  bo.send({ type: 'game', op: 'ready' });
  await wait(80);
  ada.send({ type: 'game', op: 'start' });
  await ada.read('community', (c) => !!c.game?.playing);
  const faces = (a.game as unknown as { faces: number[] }).faces;
  const pairOf = (i: number) => faces.findIndex((f, j) => j !== i && f === faces[i]);
  const miss = faces.findIndex((f) => f !== faces[0]);
  ada.send({ type: 'game', op: 'move', index: 0 });
  ada.send({ type: 'game', op: 'move', index: pairOf(0) });
  room = (await ada.read('community', (c) => c.game?.cards?.scores[0] === 1)).game!;
  assert.equal(room.yourTurn, true);
  assert.equal(room.cards!.faces[0], faces[0]);
  ada.send({ type: 'game', op: 'move', index: miss });
  const other = faces.findIndex(
    (f, i) => i !== miss && f !== faces[miss] && room.cards!.matched[i] === -1,
  );
  ada.send({ type: 'game', op: 'move', index: other });
  room = (await bo.read('community', (c) => !!c.game?.yourTurn)).game!;
  // The missed pair shows for a moment, then turns back.
  assert.notEqual(room.cards!.faces[miss], -1);
  await wait(1300);
  room = (await bo.read('community', (c) => c.game?.cards?.faces[miss] === -1)).game!;
  // Bonnie clears every remaining pair and wins.
  const left = faces.map((_, i) => i).filter((i) => room.cards!.matched[i] === -1);
  for (const i of left) {
    const j = pairOf(i);
    if (j < i) continue;
    bo.send({ type: 'game', op: 'move', index: i });
    bo.send({ type: 'game', op: 'move', index: j });
  }
  room = (await bo.read('community', (c) => c.game?.result === 'won')).game!;
  assert.deepEqual(room.cards!.scores, [1, 5]);
  assert.deepEqual(
    [b.c.flags['cards.wins'], a.c.flags['cards.losses'], a.c.flags['omok.wins']],
    [1, 1, 1],
  );
});
