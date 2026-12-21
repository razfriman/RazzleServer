// Item details for the browser's tooltips: what an item is, what it needs,
// what it gives and what it sells for. Static per item, so the browser
// fetches each once from /item/<id>.json and caches it.
import { bonuses, type Bonus, type Data, type ItemInfo } from '../game/data.ts';
import type { ClientAssets } from '../wz/assets.ts';

export const bonusNames: Record<Bonus, string> = {
  Strength: 'STR',
  Dexterity: 'DEX',
  Intelligence: 'INT',
  Luck: 'LUK',
  Health: 'Max HP',
  Mana: 'Max MP',
  WeaponAttack: 'Weapon attack',
  MagicAttack: 'Magic attack',
  WeaponDefense: 'Weapon defense',
  MagicDefense: 'Magic defense',
  Accuracy: 'Accuracy',
  Avoidability: 'Avoidability',
  Agility: 'Hands',
  Speed: 'Speed',
  Jump: 'Jump',
};
const kinds: Record<number, string> = {
  100: 'Hat',
  101: 'Face accessory',
  102: 'Eye accessory',
  103: 'Earrings',
  104: 'Top',
  105: 'Overall',
  106: 'Bottom',
  107: 'Shoes',
  108: 'Gloves',
  109: 'Shield',
  110: 'Cape',
  111: 'Ring',
  130: 'One-handed sword',
  131: 'One-handed axe',
  132: 'One-handed blunt weapon',
  133: 'Dagger',
  137: 'Wand',
  138: 'Staff',
  140: 'Two-handed sword',
  141: 'Two-handed axe',
  142: 'Two-handed blunt weapon',
  143: 'Spear',
  144: 'Polearm',
  145: 'Bow',
  146: 'Crossbow',
  147: 'Claw',
};
const tabs = ['', 'Equipment', 'Use', 'Setup', 'Etc', 'Cash'];
function speedName(n: number) {
  return n <= 3 ? 'Faster' : n <= 5 ? 'Fast' : n === 6 ? 'Normal' : n <= 8 ? 'Slow' : 'Slower';
}

export interface ItemDetail {
  id: number;
  name: string;
  kind: string;
  desc?: string;
  /** Base equipment stats, in the client's order. */
  stats: [string, number][];
  req: { level?: number; str?: number; dex?: number; int?: number; luk?: number; fame?: number };
  upgrades?: number;
  speed?: string;
  effects: string[];
  /** The words a pet knows, with the pet levels that know them. */
  commands?: { word: string; from: number; to: number }[];
  price?: number;
  stack?: number;
  cash?: boolean;
}

export function itemDetail(
  data: Data,
  client: ClientAssets | undefined,
  id: number,
): ItemDetail | undefined {
  const info = data.items.get(id);
  const name = data.names.Items[id];
  if (!info && !name) return;
  const tab = Math.floor(id / 1000000);
  const group = Math.floor(id / 10000);
  const stats: [string, number][] = [];
  for (const b of bonuses) if (info?.[b]) stats.push([bonusNames[b], info[b]!]);
  const effects: string[] = [];
  if (info?.CHealth) effects.push('Recovers ' + info.CHealth + ' HP');
  if (info?.CMana) effects.push('Recovers ' + info.CMana + ' MP');
  if (info?.CHealthPercentage) effects.push('Recovers ' + info.CHealthPercentage + '% of max HP');
  if (info?.CManaPercentage) effects.push('Recovers ' + info.CManaPercentage + '% of max MP');
  const buffs: [keyof ItemInfo, string][] = [
    ['CWeaponAttack', 'Weapon attack'],
    ['CMagicAttack', 'Magic attack'],
    ['CWeaponDefense', 'Weapon defense'],
    ['CAccuracy', 'Accuracy'],
    ['CAvoidability', 'Avoidability'],
    ['CSpeed', 'Speed'],
  ];
  const seconds = info?.CBuffTime ? Math.round(info.CBuffTime / 1000) : 0;
  for (const [key, label] of buffs) {
    const v = info?.[key] as number | undefined;
    if (v) effects.push(label + ' +' + v + (seconds ? ' for ' + seconds + ' s' : ''));
  }
  if (info?.CMoveTo)
    effects.push('Takes you to ' + (data.names.Maps[info.CMoveTo] ?? 'the nearest town'));
  if (info?.Scroll) {
    const { Success, Cursed, Gains } = info.Scroll;
    effects.push(`Works ${Success}% of the time`);
    if (Cursed) effects.push(`Destroys the item ${Cursed}% of the times it fails`);
    for (const b of bonuses) if (Gains[b]) effects.push(`${bonusNames[b]} +${Gains[b]}`);
  }
  if (info?.Chair?.Hp) effects.push(`Recovers ${info.Chair.Hp} HP every 10 s`);
  if (info?.Chair?.Mp) effects.push(`Recovers ${info.Chair.Mp} MP every 10 s`);
  if (info?.Summons?.length) {
    const kinds = new Set(info.Summons.map((m) => data.names.Mobs[m.MobId] ?? 'Monsters'));
    effects.push('Summons ' + [...kinds].join(', '));
  }
  const req = {
    ...(info?.RequiredLevel && { level: info.RequiredLevel }),
    ...(info?.RequiredStrength && { str: info.RequiredStrength }),
    ...(info?.RequiredDexterity && { dex: info.RequiredDexterity }),
    ...(info?.RequiredIntelligence && { int: info.RequiredIntelligence }),
    ...(info?.RequiredLuck && { luk: info.RequiredLuck }),
    ...(info?.RequiredFame && { fame: info.RequiredFame }),
  };
  return {
    id,
    name: name ?? 'Item ' + id,
    kind:
      tab === 1
        ? (kinds[group] ?? 'Equipment') + (info?.IsTwoHanded && group < 140 ? ' (two-handed)' : '')
        : info?.IsThrowingStar
          ? 'Throwing star'
          : info?.IsArrow
            ? 'Arrows'
            : (tabs[tab] ?? 'Item'),
    ...(client?.itemDesc(id) && { desc: client.itemDesc(id) }),
    stats,
    req,
    ...(tab === 1 && info?.UpgradesAvailable !== undefined && { upgrades: info.UpgradesAvailable }),
    ...(info?.AttackSpeed && { speed: speedName(info.AttackSpeed) }),
    effects,
    ...(info?.PetCommands && {
      commands: info.PetCommands.map((c) => ({ word: c.Words[0]!, from: c.From, to: c.To })),
    }),
    ...(info?.SalePrice && { price: info.SalePrice }),
    ...(tab > 1 && info?.MaxPerStack && { stack: info.MaxPerStack }),
    ...(info?.IsCash && { cash: true }),
  };
}
