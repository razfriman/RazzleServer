import assert from 'node:assert/strict';
import test from 'node:test';
import { achievements, recordClear, recordFieldBoss } from '../src/game/achievements.ts';
import { party, world } from './world.ts';

test('historical clears, personal bests and milestones survive the next commit without leaking other flags', async (t) => {
  const { add, store } = await world(t);
  const p = await add('Records');
  p.c.flags = { kerning: 8, pq_henesys: 1, secretStoryFlag: 12345 };
  p.c.kills = 1700;
  p.c.completed = { 1000: 1, 1100: 2 };
  recordClear(p, 'kerning', 95000);
  recordClear(p, 'kerning', 125000);
  assert.equal(p.c.flags.best_kerning, 95000);
  recordClear(p, 'kerning', 82003);
  store.commit();
  const view = achievements(store.savedCharacter(p.c.id)!);
  assert.deepEqual(
    view.party.find((row) => row.name === 'Kerning City'),
    { name: 'Kerning City', clears: 11, best: 82003 },
  );
  assert.equal(view.milestones.find((row) => row.name === 'Helping hand')!.value, 2);
  assert.equal(view.milestones.find((row) => row.name === 'Team player')!.value, 12);
  assert.equal(view.milestones.find((row) => row.name === 'Party tour')!.value, 2);
  assert.equal(view.milestones.find((row) => row.name === 'Monster hunter')!.value, 1700);
  assert(!JSON.stringify(view).includes('secretStoryFlag'));
});

test('field bosses credit the solo owner or living nearby party only, once per final form', async (t) => {
  const { add } = await world(t);
  const lead = await add('Leader');
  recordFieldBoss(lead, 8800000);
  recordFieldBoss(lead, 8800001);
  assert.equal(lead.c.flags.boss_zakum, undefined);
  recordFieldBoss(lead, 8800002);
  assert.equal(lead.c.flags.boss_zakum, 1);
  const ally = await add('Friend'),
    away = await add('Away'),
    fallen = await add('Fallen');
  party(lead, ally, away, fallen);
  away.warp(100000000);
  fallen.c.hp = 0;
  recordFieldBoss(lead, 8510000);
  recordFieldBoss(lead, 8520000);
  assert.equal(lead.c.flags.boss_pianus, 2);
  assert.equal(ally.c.flags.boss_pianus, 2);
  assert.equal(away.c.flags.boss_pianus, undefined);
  assert.equal(fallen.c.flags.boss_pianus, undefined);
});
