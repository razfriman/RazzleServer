import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import WebSocket from 'ws';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Runtime } from '../src/server/runtime.ts';
import { connect, player } from './web.ts';

test(
  'administrators mute, broadcast, ban and see it all in the audit log',
  { timeout: 20000 },
  async (t) => {
    const runtime = await new Runtime(
      settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
    ).start();
    const host = await startBrowser(runtime, 0);
    const open: WebSocket[] = [];
    t.after(async () => {
      for (const ws of open) ws.close();
      await host.close();
      await runtime.close();
    });
    const first = await player(host.port, 'Warden', true);
    first.ws.close();
    await once(first.ws, 'close');
    assert(runtime.store.configureAccount('Warden', 0, true));
    const mod = await player(host.port, 'Warden', false);
    const rowdy = await player(host.port, 'Rowdy', true);
    open.push(mod.ws, rowdy.ws);

    // Only administrators moderate.
    rowdy.send({ type: 'mod', op: 'kick', name: 'Warden' });
    await rowdy.read('notice', (n) => n.text === 'Only administrators can do that.');
    mod.send({ type: 'mod', op: 'list' });
    const list = await mod.read('moderation');
    assert.deepEqual(
      list.players.map((p) => p.name),
      ['Rowdy', 'Warden'],
    );

    // A mute blocks chat until lifted; commands still work.
    mod.send({ type: 'mod', op: 'mute', name: 'rowdy', minutes: 5 });
    await mod.read('notice', (n) => n.text === 'Muted Rowdy for 5 minutes.');
    await rowdy.read('notice', (n) => n.text === 'An administrator muted you for 5 minutes.');
    rowdy.send({ type: 'chat', text: 'hello' });
    await rowdy.read('notice', (n) => n.text === 'You are muted for 5 more minutes.');
    mod.send({ type: 'mod', op: 'unmute', name: 'Rowdy' });
    await rowdy.read('notice', (n) => n.text === 'You can chat again.');
    await sleep(300);
    rowdy.send({ type: 'chat', text: 'hello again' });
    await mod.read('chat', (c) => c.text === 'hello again');

    // Announcements reach everyone; chat commands do the same as the window.
    mod.send({ type: 'chat', text: '!notice Server restarts at noon' });
    await rowdy.read('broadcast', (b) => b.text === 'Server restarts at noon');

    // Reports list until resolved.
    runtime.store.addReport(rowdy.id, mod.id, 1, 'Testing reports');
    mod.send({ type: 'mod', op: 'list' });
    const reports = (await mod.read('moderation')).reports;
    assert.equal(reports[0]?.description, 'Testing reports');
    assert.equal(reports[0]?.author, 'Rowdy');
    mod.send({ type: 'mod', op: 'resolve', id: reports[0]!.id });
    assert.equal((await mod.read('moderation')).reports.length, 0);

    // A ban disconnects the player and refuses sign-in until lifted.
    mod.send({ type: 'mod', op: 'ban', name: 'Rowdy', minutes: 60, text: 'spamming' });
    await rowdy.read('kicked');
    await once(rowdy.ws, 'close');
    const back = connect(host.port);
    open.push(back.ws);
    await back.read('hello');
    back.send({ type: 'login', name: 'Rowdy', password: 'testing', register: false });
    const refused = await back.read('error');
    assert.match(refused.text, /^This account is banned until .+ UTC: spamming$/);
    mod.send({ type: 'mod', op: 'unban', name: 'Rowdy' });
    await mod.read('notice', (n) => n.text === 'Lifted the ban on Rowdy.');
    back.send({ type: 'login', name: 'Rowdy', password: 'testing', register: false });
    await back.read('roster');

    // Every action is in the audit log, newest first.
    mod.send({ type: 'mod', op: 'list' });
    const { audit } = await mod.read('moderation');
    assert.deepEqual(
      audit.map((a) => a.action),
      ['unban', 'ban', 'resolve', 'broadcast', 'unmute', 'mute'],
    );
    assert(audit.every((a) => a.actor === 'Warden'));
    assert.equal(audit[1]!.detail, 'Rowdy (Rowdy) for 1 hour: spamming');
  },
);
