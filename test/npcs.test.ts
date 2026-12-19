import test from 'node:test';
import assert from 'node:assert/strict';
import { In } from '../src/protocol/opcodes.ts';
import { Writer } from '../src/protocol/packet.ts';
import { held } from '../src/scripts/exchange.ts';
import { recipes } from '../src/scripts/recipes.ts';
import { label } from '../src/scripts/crafting.ts';
import { Grounds } from '../src/scripts/gatherings.ts';
import { advance } from '../src/game/jobs.ts';
import { config, data, handle, talk, world, yes } from './world.ts';
import type { Player } from '../src/game/player.ts';

const pick = (p: Player, i: number) => handle(p, new Writer(In.NpcChat).u8(4).u8(1).i32(i));
const amount = (p: Player, n: number) => handle(p, new Writer(In.NpcChat).u8(3).u8(1).i32(n));
const next = (p: Player) => handle(p, new Writer(In.NpcChat).u8(0).u8(1));
/** Warp to the first map that places an NPC, then talk to it. */
function visit(p: Player, npc: number) {
  const map = [...data.maps].find(([, m]) => m.Npcs.some((n) => n.MapleId === npc))![0];
  if (p.c.map !== map) p.warp(map);
  talk(p, npc);
}

test('Maple Island errands: Sera’s mirror, Roger’s apple, Maria’s letter and Peter’s send-off', async (t) => {
  const { add } = await world(t);
  const p = await add('Islander');
  p.warp(0);
  visit(p, 2101);
  next(p);
  yes(p);
  visit(p, 2100);
  assert.equal(held(p, 4031003), 1);
  next(p);
  const exp = p.c.exp;
  visit(p, 2101);
  assert.equal(held(p, 4031003), 0);
  assert(p.c.exp > exp);
  next(p);

  visit(p, 2000);
  yes(p);
  assert.equal(held(p, 2010000), 3);
  assert.equal(p.c.hp, Math.floor(p.c.maxHp / 2));
  next(p);
  p.c.hp = p.c.maxHp;
  visit(p, 2000);
  assert.equal(held(p, 2000000), 3);
  next(p);

  visit(p, 2103);
  yes(p);
  next(p);
  assert.equal(held(p, 4031000), 1);
  visit(p, 12000);
  assert.equal(held(p, 4031001), 1, 'Lucas answers the letter before his own quests');
  next(p);
  visit(p, 2103);
  assert.equal(held(p, 4031001), 0);
  next(p);

  visit(p, 2002);
  yes(p);
  assert.equal(p.c.map, 40000);
});

test('crafters show grouped menus and make goods only from what the player brings', async (t) => {
  const { add } = await world(t);
  const p = await add('Crafter');
  for (const [npc, groups] of Object.entries(recipes))
    for (const g of groups) assert(label(p, g).length > 2, `${npc} has a label for every group`);
  // Vicious: Processed Wood from Tree Branches, several sets at once.
  visit(p, 1012002);
  pick(p, 0);
  pick(p, 0);
  next(p);
  assert.equal(held(p, 4003001), 0, 'nothing is made without materials');
  p.give(4000003, 35);
  visit(p, 1012002);
  pick(p, 0);
  pick(p, 0);
  amount(p, 3);
  next(p);
  assert.equal(held(p, 4003001), 3);
  assert.equal(held(p, 4000003), 5);
  // A War Bow costs materials and mesos.
  p.give(4003001, 2);
  p.give(4000000, 30);
  p.money(800);
  const meso = p.c.meso;
  visit(p, 1012002);
  pick(p, 1);
  pick(p, 0);
  yes(p);
  next(p);
  assert.equal(held(p, 1452002), 1);
  assert.equal(p.c.meso, meso - 800);
  assert.equal(held(p, 4003001), 0);
});

test('event hosts send players to Coconut Season and Pietra brings them back', async (t) => {
  const { add } = await world(t);
  const p = await add('Partygoer');
  visit(p, 9000001);
  const from = p.c.map;
  pick(p, 0);
  yes(p);
  assert.equal(p.c.map, Grounds.coconut);
  p.warp(Grounds.exit);
  visit(p, 9000010);
  yes(p);
  assert.equal(p.c.map, from);
});

test('the Holy Stone’s Necklace of Wisdom is needed for the third job when trials are on', async (t) => {
  const { add } = await world(t);
  const p = await add('Seeker');
  p.c.job = 110;
  p.c.level = 70;
  p.c.flags.thirdTrial = 1;
  const trials = config.RequireJobTrials;
  config.RequireJobTrials = true;
  t.after(() => (config.RequireJobTrials = trials));
  assert.equal(advance(p, 111), false, 'no necklace yet');
  visit(p, 2030006);
  next(p);
  p.give(4005004, 1);
  visit(p, 2030006);
  yes(p);
  // Answer each question correctly by reading the options the stone offers.
  const answers: Record<string, string> = {
    'Which town is home to the thieves?': 'Kerning City',
    'Where do bowmen take their first job?': 'Henesys',
    'What level must you reach for your first job as a magician?': '8',
    'Which town floats among the clouds?': 'Orbis',
    'What does a Return Scroll do?': 'Returns you to town',
    'Which monster guards the Dead Mine altar?': 'Zakum',
    'Where does the ship from Ellinia sail?': 'Orbis',
    'What is the name of the town of toys?': 'Ludibrium',
    'Which stat do warriors raise most?': 'STR',
    'Who sells hair styles in Henesys?': 'Natalie',
  };
  for (let i = 0; i < 5; i++) {
    const prompt = (p as unknown as { dialogue: { prompt?: { text: string; options?: string[] } } })
      .dialogue.prompt;
    assert(prompt?.options, 'a question is waiting');
    pick(p, prompt.options.indexOf(answers[prompt.text]!));
  }
  assert.equal(held(p, 4031058), 1);
  next(p);
  assert.equal(advance(p, 111), true);
  assert.equal(held(p, 4031058), 0, 'the necklace is handed in');
});
