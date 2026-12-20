import assert from 'node:assert/strict';
import test from 'node:test';
import { Macros, macroCount, macroLength, same } from '../src/client/keys.ts';

test('skill macros load, repair and save per character', () => {
  const stored = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => void stored.set(k, v),
    },
  });
  const m = new Macros();
  m.load('7');
  assert.equal(m.list.length, macroCount);
  assert(m.list.every((x) => x.name === '' && !x.skills.length && !x.party));

  m.list[0]!.name = 'Bolt combo';
  m.list[0]!.skills.push(2001002, 2001003);
  m.list[0]!.party = true;
  m.save();
  const again = new Macros();
  again.load('7');
  assert.deepEqual(again.list[0], { name: 'Bolt combo', skills: [2001002, 2001003], party: true });
  // Another character's macros are their own.
  again.load('8');
  assert.equal(again.list[0]!.skills.length, 0);

  // A damaged or oversized save is cut back to shape.
  stored.set(
    'razzle.macros.v1.9',
    JSON.stringify([{ name: 'x'.repeat(40), skills: [1, 2, 3, 4, 'five'] }, null, 'junk']),
  );
  again.load('9');
  assert.equal(again.list[0]!.name.length, 16);
  assert.deepEqual(again.list[0]!.skills, [1, 2, 3].slice(0, macroLength));
  assert.equal(again.list[1]!.skills.length, 0);
  stored.set('razzle.macros.v1.10', '{not json');
  again.load('10');
  assert.equal(again.list.length, macroCount);

  // Macro bindings compare by number.
  assert(same({ t: 'macro', n: 1 }, { t: 'macro', n: 1 }));
  assert(!same({ t: 'macro', n: 1 }, { t: 'macro', n: 2 }));
  assert(same({ t: 'skill', id: 5 }, { t: 'skill', id: 5 }));
});
