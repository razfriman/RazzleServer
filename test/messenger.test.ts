import assert from 'node:assert/strict';
import test from 'node:test';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Trade } from '../src/game/trade.ts';
import { Runtime } from '../src/server/runtime.ts';
import { player } from './web.ts';

test('the messenger lets three browser players chat across channels', { timeout: 30000 }, async (t) => {
  const runtime = await new Runtime(
    settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 2 }] }),
  ).start();
  const host = await startBrowser(runtime, 0);
  const ada = await player(host.port, 'Adalyn', true, 30000);
  const bo = await player(host.port, 'Bonnie', true, 30000, 1);
  const cy = await player(host.port, 'Cyrus', true, 30000);
  const dee = await player(host.port, 'Deedee', true, 30000, 1);
  t.after(async () => {
    for (const c of [ada, bo, cy, dee]) c.ws.close();
    await host.close();
    await runtime.close();
  });

  // Adalyn opens the messenger and asks Bonnie, who is on channel 2.
  ada.send({ type: 'messenger', op: 'open' });
  let room = (await ada.read('community', (c) => !!c.messenger)).messenger!;
  assert.deepEqual(
    room.members.map((m) => [m.name, m.channel, m.me]),
    [['Adalyn', 1, true]],
  );
  ada.send({ type: 'messenger', op: 'invite', name: 'bonnie' });
  await ada.read('notice', (n) => n.text === 'Invited Bonnie to chat.');
  const invite = (await bo.read('community', (c) => !!c.messengerInvite)).messengerInvite!;
  assert.equal(invite.from, 'Adalyn');

  // She accepts, and both see each other.
  bo.send({ type: 'messenger', op: 'accept' });
  room = (await ada.read('community', (c) => c.messenger?.members.length === 2)).messenger!;
  assert.deepEqual(
    room.members.map((m) => [m.name, m.channel]),
    [
      ['Adalyn', 1],
      ['Bonnie', 2],
    ],
  );
  assert.deepEqual(room.lines, ['Bonnie joined.']);

  // What one says, the other reads.
  bo.send({ type: 'messenger', op: 'say', text: 'Hi from channel 2!' });
  await ada.read('community', (c) => !!c.messenger?.lines.includes('Bonnie : Hi from channel 2!'));

  // Cyrus makes three, even while he is in a trade; a fourth is turned away.
  const trade = new Trade(runtime.channels[0]!.online.get('cyrus')!);
  ada.send({ type: 'messenger', op: 'invite', name: 'Cyrus' });
  await cy.read('community', (c) => !!c.messengerInvite);
  cy.send({ type: 'messenger', op: 'accept' });
  await bo.read('community', (c) => c.messenger?.members.length === 3);
  trade.close();
  ada.send({ type: 'messenger', op: 'invite', name: 'Deedee' });
  await ada.read('notice', (n) => n.text === 'The messenger holds three people.');

  // Leaving tells the others; declining clears the card.
  bo.send({ type: 'messenger', op: 'leave' });
  await bo.read('community', (c) => !c.messenger);
  room = (await ada.read('community', (c) => c.messenger?.members.length === 2)).messenger!;
  assert.equal(room.lines.at(-1), 'Bonnie left.');
  ada.send({ type: 'messenger', op: 'invite', name: 'Deedee' });
  await dee.read('community', (c) => !!c.messengerInvite);
  dee.send({ type: 'messenger', op: 'decline' });
  await dee.read('community', (c) => !c.messengerInvite);
});
