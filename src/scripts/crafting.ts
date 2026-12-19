// Crafters and refiners: each lists what they make in groups, shows the
// materials and fee, and makes it once the player has everything.
import { choose, confirm, numberInput, say, type Script } from './dialogue.ts';
import { exchange, held } from './exchange.ts';
import { recipes, type Recipe } from './recipes.ts';
import type { Player } from '../game/player.ts';

const categories: [number, string][] = [
  [100, 'Hats'],
  [107, 'Shoes'],
  [108, 'Gloves'],
  [109, 'Shields'],
  [133, 'Daggers'],
  [137, 'Wands'],
  [138, 'Staffs'],
  [145, 'Bows'],
  [146, 'Crossbows'],
  [147, 'Claws'],
  [206, 'Arrows'],
  [400, 'Crystals'],
  [401, 'Plates and stones'],
  [402, 'Jewels'],
];
/** Which class an item suits, from the stat it requires. */
function family(p: Player, id: number) {
  const ref = p.data.items.get(id) as Record<string, number | undefined> | undefined;
  if (!ref || id >= 2000000) return '';
  if (ref.RequiredIntelligence) return 'Magician';
  if (ref.RequiredLuck) return 'Thief';
  const str = ref.RequiredStrength ?? 0,
    dex = ref.RequiredDexterity ?? 0;
  return str || dex ? (str >= dex ? 'Warrior' : 'Bowman') : '';
}
/** What kind of thing an item is, for menu labels. */
function kind(id: number) {
  if (Math.floor(id / 1000) === 4003) return 'Wood and screws';
  const k = Math.floor(id / 10000);
  if ((k >= 130 && k <= 132) || (k >= 140 && k <= 144)) return 'Weapons';
  return categories.find(([c]) => c === k)?.[1] ?? 'Goods';
}
/** A short menu label for a group, from what it makes and for whom. */
export function label(p: Player, group: Recipe[]) {
  const kinds = [...new Set(group.map(([id]) => kind(id)))];
  const name = kinds.slice(0, 2).join(' and ');
  const cls = new Set(group.map(([id]) => family(p, id)).filter(Boolean));
  const upgrade = group.some(([, , mats]) => mats.some(([m]) => m < 2000000));
  return `${cls.size === 1 ? [...cls][0] + ' ' + name.toLowerCase() : name}${upgrade ? ' upgrades' : ''}`;
}

export function crafting(p: Player, npc: number): Script | undefined {
  const groups = recipes[npc];
  if (!groups) return;
  const name = (id: number) => p.data.names.Items[id] ?? `item ${id}`;
  return function* () {
    const labels = groups.map((g) => label(p, g));
    // Two groups with the same label get numbered, so every choice is distinct.
    const counted = labels.map((l, i) =>
      labels.filter((x) => x === l).length > 1
        ? `${l} (${labels.slice(0, i + 1).filter((x) => x === l).length})`
        : l,
    );
    const group = groups[yield choose('What shall I make for you?', counted)];
    if (!group) return;
    const recipe =
      group[
        yield choose(
          'Pick one, and I will tell you what I need.',
          group.map(([id, made]) => (made > 1 ? `${made} ${name(id)}` : name(id))),
        )
      ];
    if (!recipe) return;
    const [id, made, materials, meso] = recipe;
    const lines = materials.map(([m, n]) => `#b${n} ${name(m)}#k (you have ${held(p, m)})`);
    if (meso) lines.push(`#b${meso.toLocaleString('en-US')} mesos#k`);
    const stackable = Math.floor(id / 1000000) !== 1;
    const most = Math.min(
      ...materials.map(([m, n]) => Math.floor(held(p, m) / n)),
      meso ? Math.floor(p.c.meso / meso) : 100,
      100,
    );
    const intro = `To make ${made > 1 ? made + ' ' : ''}#b${name(id)}#k I need:\r\n${lines.join('\r\n')}`;
    if (most < 1) {
      yield say(intro + '\r\n\r\nCome back when you have everything.');
      return;
    }
    let times = 1;
    if (stackable && most > 1)
      times = yield numberInput(`${intro}\r\n\r\nHow many sets? You have enough for ${most}.`, 1, most);
    else if (!(yield confirm(`${intro}\r\n\r\nShall I make it?`))) return;
    times = Math.max(1, Math.min(most, Math.floor(times)));
    if (p.c.meso < meso * times) return;
    if (
      !exchange(
        p,
        materials.map(([m, n]) => [m, n * times]),
        [[id, made * times]],
      )
    ) {
      yield say('Make some room in your inventory first.');
      return;
    }
    if (meso) p.money(-meso * times);
    yield say(
      `All done. Here ${made * times > 1 ? 'are' : 'is'} your ${made * times > 1 ? made * times + ' ' : ''}#b${name(id)}#k.`,
    );
  };
}
