import { choose, confirm, say, type Script } from './dialogue.ts';
import type { Player } from '../game/player.ts';
import { grant, remove } from '../game/inventory.ts';
import { Trial } from '../game/instance.ts';
import { award } from '../game/combat.ts';
import { catalog, shopCommand } from '../game/shop.ts';

const portals = new Map<string, number>([
  ['herb_in', 101000100],
  ['herb_out', 101000000],
  ['flower_in', 105040310],
  ['flower_out', 105040300],
  ['go_pc', 193000000],
  ['go_pcmap', 103000000],
  ['ossyria3_1', 200082100],
  ['ossyria3_2', 200080200],
  ['surfing', 104000000],
  ['florina2', 110000000],
  ['florina1', 104000000],
  ['go_xmas', 209000000],
  ['go_victoria', 101000000],
  ['go_tree1', 209000001],
  ['go_tree2', 209000002],
  ['go_tree3', 209000003],
  ['out_tree', 209000000],
  ['subway_out', 103000100],
  ['goDungeon', 211040300],
  ['goKerning', 103000000],
]);
const flowers = new Map([
  ['bush1', 4031024],
  ['bush2', 4031027],
  ['viola_pink', 4031025],
  ['viola_blue', 4031026],
  ['viola_white', 4031028],
]);
const towers = [221024400, 221022900, 221021700, 221020000];
const trials = ['change_swordman', 'change_magician', 'change_archer', 'change_rogue'];
const third = ['warrior3', 'wizard3', 'bowman3', 'thief3'];
const quiz: Script = function* (ctx) {
  const questions: [string, string[], number][] = [
    ['Which town has the thief instructor?', ['Henesys', 'Kerning City', 'Perion'], 1],
    ['Which class can learn Heal?', ['Cleric', 'Hunter', 'Bandit'], 0],
    ['Where does the Ellinia ship land?', ['Amherst', 'El Nath', 'Orbis'], 2],
  ];
  for (const [prompt, options, answer] of questions) {
    if ((yield choose(prompt, options)) !== answer) {
      yield say('Try again after your next journey.');
      return;
    }
  }
  if (!ctx.flag('quiz') && ctx.give(2000002, 5)) ctx.setFlag('quiz', 1);
  yield say('All three correct!');
};
function refine(p: Player): Script {
  return function* () {
    const ids = [4010000, 4010001, 4010002, 4010003, 4010004, 4010005, 4010006];
    const id =
      ids[
        yield choose(
          'Refine ten ores for 500 mesos.',
          ids.map((id) => p.data.names.Items[id]!),
        )
      ]!;
    const copy = structuredClone(p.c);
    const ore = copy.items.find((i) => i.id === id && i.quantity >= 10);
    if (!ore || copy.meso < 500) {
      yield say('Bring ten ores in one stack and 500 mesos.');
      return;
    }
    const taken = remove(copy, ore, 10);
    const added = grant(copy, p.data, id + 1000, 1);
    if (!added) {
      yield say('Make room in your inventory.');
      return;
    }
    copy.meso -= 500;
    p.store.save(copy);
    Object.assign(p.c, copy);
    p.send(taken);
    for (const w of added) p.send(w);
    p.stats('meso');
    yield say('The plate is ready.');
  };
}
function makeover(p: Player, key: string): Script {
  return function* () {
    const kind = key.startsWith('hair') ? 'hair' : key.startsWith('skin') ? 'skin' : 'face';
    const styles = p.data.styles;
    const options =
      kind === 'skin'
        ? styles.Skins
        : kind === 'hair'
          ? p.c.gender
            ? styles.FemaleHairs
            : styles.MaleHairs
          : p.c.gender
            ? styles.FemaleFaces
            : styles.MaleFaces;
    const ids = options.filter((id) => id !== p.c[kind]).slice(0, 20);
    const value =
      ids[
        yield choose(
          'Choose a style for 2000 mesos. Changes apply on your next login.',
          ids.map((i) => 'Style ' + i),
        )
      ]!;
    if (!p.money(-2000)) {
      yield say('You need 2000 mesos.');
      return;
    }
    p.c[kind] = value;
    yield say('All done. Reconnect to refresh your look.');
  };
}
export function service(p: Player, key: string): Script | undefined {
  if (key === 'crack')
    return function* () {
      if (p.c.level < 70 || !p.c.job || p.c.job % 10 !== 0 || p.c.job % 100 === 0) {
        yield say('Only a second job adventurer of level 70 or higher can enter.');
        return;
      }
      if (yield confirm('Face your double for the third job trial?')) new Trial(p, true);
    };
  if (key === 'desc_tree')
    return function* () {
      yield say('Choose a snowman to visit a tree. Speak to the guide at the tree to come back.');
    };
  if (key === 'hotel1')
    return function* () {
      if (yield confirm('Restore your HP and MP for 300 mesos?')) {
        if (!p.money(-300)) {
          yield say('You need 300 mesos.');
          return;
        }
        p.c.hp = p.c.maxHp;
        p.c.mp = p.c.maxMp;
        p.stats('hp', 'mp');
      }
    };
  if (key === 'cakePrize') return quiz;
  if (flowers.has(key))
    return function* () {
      const id = flowers.get(key)!;
      if (!p.ready(key, 60000) || !p.give(id, 1)) {
        yield say('Make room in your bag and let the flowers regrow for one minute.');
        return;
      }
      yield say('You collected ' + p.data.names.Items[id] + '.');
    };
  if (/^ludi1[4-7]$/.test(key))
    return function* () {
      const map =
        towers[
          yield choose(
            'Choose an Eos Tower floor for 500 mesos.',
            towers.map((id) => p.data.names.Maps[id]!),
          )
        ]!;
      if (p.money(-500)) p.warp(map);
      else yield say('You need 500 mesos.');
    };
  const destination = portals.get(key);
  if (destination !== undefined && p.data.maps.has(destination))
    return function* () {
      // A few routes keep their fares and gates from the client's day.
      const fare = key === 'florina2' ? 1500 : 0;
      const level = key === 'goDungeon' ? 50 : 0;
      if (p.c.level < level) {
        yield say(`Only the strongest pass here. Come back at level ${level}.`);
        return;
      }
      const where = p.data.names.Maps[destination];
      if (
        !(yield confirm(
          fare ? `Travel to ${where} for ${fare.toLocaleString('en-US')} mesos?` : `Travel to ${where}?`,
        ))
      )
        return;
      if (fare && !p.money(-fare)) yield say(`The fare is ${fare.toLocaleString('en-US')} mesos.`);
      else p.warp(destination);
    };
  if (key.startsWith('inside_') || key === '3jobExit')
    return function* () {
      if (p.instance instanceof Trial) {
        if (!p.instance.finish())
          yield say('You still have enemies to defeat. Type !leave to abandon the trial.');
      } else p.warp(100000000);
    };
  const family = Math.floor(p.c.job / 100);
  const second = trials.indexOf(key) === family - 1 && family > 0;
  const senior = third.indexOf(key) === family - 1 && family > 0;
  if (
    (second && p.c.job % 100 === 0 && p.c.level >= 30 && !p.c.flags.secondTrial) ||
    (senior && p.c.job % 100 !== 0 && p.c.job % 10 === 0 && p.c.level >= 70 && !p.c.flags.thirdTrial)
  )
    return function* () {
      if (yield confirm('Take a private fifteen-minute advancement trial?')) new Trial(p, senior);
    };
  if (key.startsWith('refine_') || key.startsWith('make_')) return refine(p);
  if (/^(skin|face|hair)_/.test(key)) return makeover(p, key);
  if (key === 'minigame00') return quiz;
  if (key === 'begin7')
    return function* () {
      if (
        !(yield confirm(
          "Sail from Southperry to Victoria Island for 150 mesos? You can't come back to Maple Island.",
        ))
      )
        return;
      if (p.c.level < 7)
        yield say('Train until level 7 first. Victoria Island is no place for beginners.');
      else if (!p.money(-150)) yield say('The fare is 150 mesos.');
      else p.warp(104000000);
    };
  if (key === 'subway_in' || key === 'subway_ticket')
    return function* () {
      const i = yield choose('Subway construction sites. Admission costs 500 mesos.', [
        'B1',
        'B2',
        'B3',
      ]);
      if (p.money(-500)) p.warp([103000900, 103000903, 103000906][i]!);
      else yield say('You need 500 mesos.');
    };
  if (key.startsWith('subway_get'))
    return function* () {
      if (!p.c.flags[key]) {
        p.c.flags[key] = 1;
        award(p, 1000);
      }
      p.warp(103000100);
    };
  if (key.startsWith('pet') || key.startsWith('gachapon') || key.startsWith('neko'))
    return function* () {
      const products = [...catalog.entries()].filter(
        ([, v]) => !key.startsWith('pet') || v.item >= 5000000,
      );
      const i = yield choose(
        'Shop points. Use !exchange 1 to exchange 1000 mesos for a point.',
        products.map(([, v]) => p.data.names.Items[v.item] + ' (' + v.cost + ')'),
      );
      shopCommand(p, 'buy', String(products[i]![0]));
      yield say('Use !claim 1 to take the first item from your locker.');
    };
  if (key.startsWith('Event') || key === 'ludiEvent')
    return function* (ctx) {
      if ((yield choose('What would you like to play?', ['Quiz', 'Coconut Season'])) === 0)
        yield* quiz(ctx);
      else p.warp(109080000);
    };
}
