import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partyBoard } from '../src/game/partyboard.ts';
import { Kerning } from '../src/game/instance.ts';
import { converse, talk, world } from './world.ts';

async function setup(t: Parameters<typeof world>[0]) {
  let now = 1000000;
  const w = await world(t, ':memory:', () => now);
  const member = async (name: string, level = 26) => {
    const p = await w.add(name);
    p.c.level = level;
    p.warp(103000000);
    return p;
  };
  const notices = () =>
    w.signals
      .splice(0)
      .flatMap((s) => (s.type === 'notice' ? [s.text] : []))
      .join('\n');
  return { member, notices, advance: (ms: number) => (now += ms) };
}

test('Four regular players match, check gathering progress and enter with Lakelis', async (t) => {
  const { member, notices } = await setup(t);
  const a = await member('Scout'),
    b = await member('Beacon'),
    c = await member('Harbor'),
    d = await member('Delta'),
    e = await member('Autumn');
  a.chat(a.config.CommandIndicator + 'party match kerning');
  b.chat(b.config.CommandIndicator + 'party list');
  assert.match(notices(), /kerning · Scout · 1\/4/);
  partyBoard(b, 'join', 'sCoUt');
  partyBoard(c, 'match', 'kerning');
  d.warp(100000000);
  partyBoard(d, 'join', 'Scout');
  partyBoard(b, 'status');
  assert.match(notices(), /3\/4 ready/);
  assert(!Kerning.start(a));
  d.warp(103000000);
  partyBoard(e, 'join', 'Scout');
  assert.equal(e.social.party(e), undefined);
  assert.equal(a.social.party(a)?.members.size, 4);
  partyBoard(a, 'status');
  assert.match(notices(), /4\/4 ready/);
  talk(a, 9020000);
  converse(a);
  assert(a.instance instanceof Kerning);
  assert.equal(d.instance, a.instance);
  partyBoard(b, 'status');
  assert.match(notices(), /coupons/);
});

test('Board rechecks current party, eligibility, invitation, removal, close and expiration', async (t) => {
  const { member, advance } = await setup(t);
  const a = await member('Ember'),
    b = await member('Willow', 31),
    c = await member('Rain');
  const join = () => partyBoard(b, 'join', 'Ember');
  partyBoard(a, 'host', 'kerning');
  join();
  assert(!b.social.party(b));
  b.c.level = 26;
  c.social.startParty(c);
  c.social.inviteToParty(c, b);
  join();
  assert.equal(b.social.invitation(b)?.from, c.c.name);
  b.social.declineParty(b);
  join();
  assert.equal(b.social.party(b)?.leader, a.c.id);
  a.social.kickFromParty(a, b.c.id);
  join();
  assert(!b.social.party(b));
  partyBoard(a, 'close');
  assert(a.social.party(a));
  partyBoard(a, 'host', 'kerning');
  advance(600000);
  join();
  assert(!b.social.party(b));
  partyBoard(a, 'host', 'kerning');
  a.social.leaveParty(a);
  a.social.startParty(a);
  join();
  assert(!b.social.party(b));
});

test('Guides and guild instructions are available outside the level range, without starting a party', async (t) => {
  const { member, notices } = await setup(t);
  const a = await member('Violet', 15);
  partyBoard(a, 'guide', 'trials');
  assert.match(notices(), /Lv. 120–200/);
  partyBoard(a, 'host', 'guild');
  assert.match(notices(), /Shuang/);
  partyBoard(a, 'match', 'orbis');
  assert(!a.social.party(a));
});
