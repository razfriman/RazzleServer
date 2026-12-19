import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import WebSocket from 'ws';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Runtime } from '../src/server/runtime.ts';
import { guildRules } from '../src/game/guilds.ts';
import { player } from './web.ts';

test(
  'browser players found a guild, chat in it, rank members and use its board',
  { timeout: 30000 },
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
    // Gil is an administrator, to give himself the level and mesos a guild takes.
    const first = await player(host.port, 'Gilbert', true);
    first.ws.close();
    await once(first.ws, 'close');
    assert(runtime.store.configureAccount('Gilbert', 0, true));
    const gil = await player(host.port, 'Gilbert', false);
    const mae = await player(host.port, 'Maeve', true);
    const tom = await player(host.port, 'Tomas', true);
    open.push(gil.ws, mae.ws, tom.ws);
    await gil.read('community', (c) => c.founding?.cost === guildRules.createCost);

    // Founding needs level 10 and the fee.
    gil.send({ type: 'guild', op: 'create', name: 'Mapleteers' });
    await gil.read('notice', (n) => n.text === 'You must be level 10 to found a guild.');
    gil.send({ type: 'admin', op: 'level', value: 30 });
    gil.send({ type: 'admin', op: 'meso', value: 10_000_000 });
    await gil.read('stats', (s) => s.level === 30 && s.meso === 10_000_000);
    gil.send({ type: 'guild', op: 'create', name: 'no spaces' });
    await gil.read('notice', (n) => n.text === 'A guild name is 4 to 12 letters or digits.');
    gil.send({ type: 'guild', op: 'create', name: 'Mapleteers' });
    await gil.read('notice', (n) => n.text === 'You founded the guild Mapleteers.');
    await gil.read('stats', (s) => s.meso === 10_000_000 - guildRules.createCost);
    const founded = await gil.read('community', (c) => c.guild?.name === 'Mapleteers');
    assert.equal(founded.guild!.rank, 1);
    assert.equal(founded.guild!.capacity, 10);
    assert.deepEqual(founded.guild!.titles, ['Master', 'Jr. Master', 'Member', 'Member', 'Member']);
    // The name is the world's, whatever its case.
    assert.equal(runtime.store.createGuild(0, 'MAPLETEERS', mae.id, ['a', 'b', 'c', 'd', 'e']), 0);

    // An invitation reaches Maeve; she joins and the roster shows her online.
    gil.send({ type: 'guild', op: 'invite', name: 'maeve' });
    await gil.read('notice', (n) => n.text === 'Invited Maeve to Mapleteers.');
    await mae.read(
      'community',
      (c) => c.guildInvite?.guild === 'Mapleteers' && c.guildInvite.from === 'Gilbert',
    );
    mae.send({ type: 'guild', op: 'accept' });
    await mae.read('notice', (n) => n.text === 'You joined Mapleteers.');
    await gil.read('notice', (n) => n.text === 'Maeve joined the guild.');
    const roster = await gil.read('community', (c) => c.guild?.members.length === 2);
    assert(roster.guild!.members.every((m) => m.online));
    // Others on the map see the guild under Maeve's name.
    await tom.read('frame', (f) =>
      f.players.some((q) => q.id === mae.id && q.guild?.[0] === 'Mapleteers'),
    );

    // Members cannot invite; a junior master can.
    mae.send({ type: 'guild', op: 'invite', name: 'Tomas' });
    await mae.read('notice', (n) => n.text === 'Only the master and junior masters can invite.');
    gil.send({ type: 'guild', op: 'rank', id: mae.id, rank: 2 });
    await mae.read('notice', (n) => n.text === 'Maeve is now Jr. Master.');
    mae.send({ type: 'guild', op: 'invite', name: 'Tomas' });
    await tom.read('community', (c) => c.guildInvite?.guild === 'Mapleteers');
    tom.send({ type: 'guild', op: 'decline' });
    await mae.read('notice', (n) => n.text === 'Tomas declined the guild invitation.');

    // Guild chat reaches members only.
    mae.send({ type: 'chat', text: 'hello guild', to: 'guild' });
    await gil.read(
      'chat',
      (c) => c.channel === 'guild' && c.name === 'Maeve' && c.text === 'hello guild',
    );
    await mae.read('chat', (c) => c.channel === 'guild' && c.text === 'hello guild');
    tom.send({ type: 'chat', text: 'hi?', to: 'guild' });
    await tom.read('notice', (n) => n.text === 'You are not in a guild.');
    // Whispers find their player and echo back to the sender.
    await new Promise((r) => setTimeout(r, 300));
    tom.send({ type: 'chat', text: 'psst', to: 'whisper', name: 'gilbert' });
    await gil.read('chat', (c) => c.channel === 'whispered' && c.name === 'Tomas' && c.text === 'psst');
    await tom.read('chat', (c) => c.channel === 'whisper' && c.name === 'gilbert' && c.text === 'psst');
    await new Promise((r) => setTimeout(r, 300));
    tom.send({ type: 'chat', text: 'hello', to: 'whisper', name: 'Nobody' });
    await tom.read('notice', (n) => n.text === 'Nobody is not online.');

    // The master writes the notice, renames ranks, buys room and an emblem.
    gil.send({ type: 'guild', op: 'notice', text: 'Zakum on Friday' });
    await mae.read('community', (c) => c.guild?.notice === 'Zakum on Friday');
    gil.send({
      type: 'guild',
      op: 'titles',
      titles: ['Captain', 'Mate', 'Sailor', 'Deckhand', 'Recruit'],
    });
    await gil.read('notice', (n) => n.text === 'Rank names saved.');
    gil.send({ type: 'guild', op: 'expand' });
    await gil.read('community', (c) => c.guild?.capacity === 15 && c.guild.costs.expand === 1_000_000);
    gil.send({
      type: 'guild',
      op: 'emblem',
      emblem: { shape: 2, back: '#204080', mark: 5, color: '#FFD040' },
    });
    await mae.read('community', (c) => c.guild?.emblem?.color === '#ffd040');
    await tom.read('frame', (f) =>
      f.players.some((q) => q.id === gil.id && q.guild?.[1] === 2 && q.guild[3] === 5),
    );
    const spent = guildRules.createCost + 500_000 + guildRules.emblemCost;
    await gil.read('stats', (s) => s.meso === 10_000_000 - spent);

    // The board: a notice and a thread, replies, edits and deletes.
    mae.send({ type: 'guild', op: 'post', title: 'Rules', text: 'Be kind.', notice: true, icon: 1 });
    const rules = await mae.read('board', (b) => 'post' in b && b.post.title === 'Rules');
    assert('post' in rules && rules.post.notice);
    tom.send({ type: 'guild', op: 'board' });
    await tom.read('notice', (n) => n.text === 'You are not in a guild.');
    gil.send({ type: 'guild', op: 'post', title: 'Hunting', text: 'Who is up for Sleepywood?' });
    const hunting = await gil.read('board', (b) => 'post' in b && b.post.title === 'Hunting');
    assert('post' in hunting);
    mae.send({ type: 'guild', op: 'reply', id: hunting.post.id, text: 'Me!' });
    await mae.read('board', (b) => 'post' in b && b.post.replies.some((r) => r.body === 'Me!'));
    mae.send({ type: 'guild', op: 'board' });
    const page = await mae.read('board', (b) => 'threads' in b);
    assert('threads' in page);
    assert.deepEqual(
      page.threads.map((x) => [x.title, x.notice, x.replies]),
      [
        ['Rules', true, 0],
        ['Hunting', false, 1],
      ],
    );
    // Only the author edits; a junior master may delete anyone's thread.
    mae.send({ type: 'guild', op: 'edit', id: hunting.post.id, title: 'Mine', text: 'now' });
    await mae.read('notice', (n) => n.text === 'Only its author can edit a post.');
    mae.send({ type: 'guild', op: 'remove', id: hunting.post.id });
    await mae.read('board', (b) => 'threads' in b && b.threads.length === 1);

    // The roster survives a restart of the guild directory, from the database.
    const fresh = runtime.store.guilds(0);
    assert.deepEqual(
      fresh.map((g) => [g.name, g.capacity, g.members.map((m) => [m.name, m.rank])]),
      [
        [
          'Mapleteers',
          15,
          [
            ['Gilbert', 1],
            ['Maeve', 2],
          ],
        ],
      ],
    );

    // A master cannot walk away from members; handing over first lets him leave.
    gil.send({ type: 'guild', op: 'leave' });
    await gil.read(
      'notice',
      (n) => n.text === 'Hand the guild to another member, or disband it, before leaving.',
    );
    gil.send({ type: 'guild', op: 'transfer', id: mae.id });
    await mae.read('community', (c) => c.guild?.leader === mae.id && c.guild.rank === 1);
    gil.send({ type: 'guild', op: 'leave' });
    await gil.read('community', (c) => !c.guild && !!c.founding);
    mae.send({ type: 'guild', op: 'disband' });
    await mae.read('notice', (n) => n.text === 'You disbanded Mapleteers.');
    assert.equal(runtime.store.guilds(0).length, 0);
  },
);
