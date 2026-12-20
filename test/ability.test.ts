import assert from 'node:assert/strict';
import test from 'node:test';
import { apGrowth, apRange, levelGrowth, requirements, skillRefusal } from '../src/game/ability.ts';
import { gainExp } from '../src/game/character.ts';
import { canLearn } from '../src/game/jobs.ts';
import { statBits } from '../src/protocol/character.ts';
import { In } from '../src/protocol/opcodes.ts';
import { Writer } from '../src/protocol/packet.ts';
import { character, data, handle, world } from './world.ts';

test('levels grow HP, MP, AP and SP by the job', () => {
  const low = () => 0,
    high = () => 0.999999;
  const grow = (job: number, random: () => number) => {
    const c = character('Grower');
    c.job = job;
    c.int = 40;
    const [hp, mp] = [c.maxHp, c.maxMp];
    levelGrowth(c, data, random);
    return [c.maxHp - hp, c.maxMp - mp];
  };
  // Beginner, warrior, magician, bowman and thief ranges; INT / 10 more MP.
  assert.deepEqual(grow(0, low), [12, 14]);
  assert.deepEqual(grow(0, high), [16, 16]);
  assert.deepEqual(grow(100, low), [24, 8]);
  assert.deepEqual(grow(100, high), [28, 10]);
  assert.deepEqual(grow(200, low), [10, 26]);
  assert.deepEqual(grow(230, high), [14, 28]);
  assert.deepEqual(grow(300, low), [20, 18]);
  assert.deepEqual(grow(410, high), [24, 20]);

  // Improving Max HP Increase adds its x at each level and its y per AP.
  const w = character('Fighter');
  w.job = 100;
  w.skills[1000001] = 10;
  const [hp] = [w.maxHp];
  levelGrowth(w, data, low);
  assert.equal(w.maxHp - hp, 24 + 40);
  assert.equal(apGrowth(w, data, 'maxHp', low), 20 + 30);
  assert.deepEqual(apRange(w, data, 'maxHp'), [50, 54]);
  assert.deepEqual(apRange(w, data, 'maxMp'), [2, 4]);

  // 5 AP a level, and 3 SP once a job is chosen. v40 has no beginner skills, so beginners get none.
  const b = character('Beginner');
  gainExp(b, 1000, false);
  assert.equal(b.ap, 5);
  assert.equal(b.sp, 0);
  b.job = 200;
  gainExp(b, 100000, false);
  assert.equal(b.ap, 10);
  assert.equal(b.sp, 3);
});

test('skills open in the order the client lists', () => {
  // Read from the client's req nodes.
  assert.deepEqual(requirements(data, 4201004), [[4201003, 5]]);
  assert.deepEqual(requirements(data, 1000002), [[1000001, 3]]);
  assert.deepEqual(requirements(data, 4201005), []);
  const c = character('Bandit');
  c.job = 420;
  c.sp = 10;
  const known = (id: number) => canLearn(c, id);
  assert.equal(skillRefusal(c, data, 4201004, known), 'Raise Haste to level 5 first.');
  c.skills[4201003] = 5;
  assert.equal(skillRefusal(c, data, 4201004, known), undefined);
  // Another job's skills are not in the book.
  assert.equal(skillRefusal(c, data, 2001002, known), "That skill isn't in your skill book.");
  c.skills[4201003] = 20;
  assert.equal(skillRefusal(c, data, 4201003, known), 'That skill is already mastered.');
  c.sp = 0;
  assert.equal(skillRefusal(c, data, 4201004, known), 'You have no skill points.');
});

test('players spend AP and SP through the game packets', async (t) => {
  const { add } = await world(t, ':memory:', Date.now, () => 0);
  const p = await add('Spender');
  const { c } = p;
  Object.assign(c, { job: 200, ap: 3, sp: 2, maxMp: 100, str: 998 });
  const ap = (key: keyof typeof statBits) => handle(p, new Writer(In.DistributeAp).i32(statBits[key]));
  ap('maxMp');
  assert.equal(c.maxMp, 118, 'a magician gains 18 to 20 MP');
  ap('str');
  ap('str');
  assert.equal(c.str, 999, 'stats stop at 999');
  assert.equal(c.ap, 1);
  const int = c.int;
  ap('int');
  ap('int');
  assert.equal(c.int, int + 1, 'nothing is spent without AP');
  assert.equal(c.ap, 0);

  const sp = (id: number) => handle(p, new Writer(In.DistributeSp).i32(id));
  sp(2001005); // Magic Claw needs Energy Bolt first.
  assert.equal(c.skills[2001005], undefined);
  assert.equal(c.sp, 2);
  sp(2001004);
  sp(2001005);
  assert.equal(c.skills[2001004], 1);
  assert.equal(c.skills[2001005], 1);
  assert.equal(c.sp, 0);
});
