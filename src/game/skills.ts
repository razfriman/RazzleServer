import type { Player } from './player.ts';
import { near, type Mob } from './field.ts';
import type { Item } from './character.ts';
import type { Skill } from './data.ts';
import { equipped } from './equipment.ts';
import { remove } from './inventory.ts';

const prerequisites = new Map<number, [number, number]>([
  [1000001, [1000000, 5]],
  [1001005, [1001004, 1]],
  [2000001, [2000000, 5]],
  [2001005, [2001004, 1]],
  [3001005, [3001004, 1]],
  [4001003, [4001002, 3]],
  [2301003, [2301002, 5]],
  [2301004, [2301003, 5]],
  [3101004, [3101002, 5]],
  [3201004, [3201002, 5]],
  [4100001, [4100000, 3]],
  [4201005, [4200000, 1]],
]);
export function prerequisite(p: Player, id: number) {
  const req = prerequisites.get(id);
  return !req || (p.c.skills[req[0]] ?? 0) >= req[1];
}
export const summons = new Set([2311006, 3111002, 3211002, 3111005, 3211005]);
export const partyBuffs = new Set([2301004, 2311003, 4101004, 4201003, 1301007]);
export function targets(p: Player) {
  return [
    p,
    ...p.social.nearby(p).filter((q) => q !== p && near(q.body.position, p.body.position, 350)),
  ];
}
export function cast(p: Player, id: number, level: number) {
  const c = p.c,
    s = p.data.skills.get(id)?.[level];
  if (
    !s ||
    !level ||
    c.skills[id] !== level ||
    c.mp < (s.CostMp ?? 0) ||
    c.hp <= (s.CostHp ?? 0) ||
    p.silencedUntil > p.channel.now()
  )
    return p.stats();
  const reagent =
    s.CostItem &&
    c.items.find((i) => i.id === s.CostItem && i.slot > 0 && i.quantity >= (s.ItemCount ?? 1));
  if (s.CostItem && !reagent) return p.stats();
  if (!p.ready('skill', 300)) return p.stats();
  if (id === 2301002 && s.Hp) {
    const members = targets(p);
    for (const q of members) {
      const healed = Math.max(1, Math.floor((q.buffs.maxHp * s.Hp) / (100 * members.length)));
      q.c.hp = Math.min(q.buffs.maxHp, q.c.hp + healed);
      q.stats('hp');
      if (q !== p) q.flush();
    }
  } else if (id === 2311001) {
    for (const q of targets(p)) {
      q.silencedUntil = 0;
      q.blindUntil = 0;
      q.poisonUntil = 0;
    }
  } else if (id === 2311002) {
    if (!p.companions.openDoor(s.BuffTime ?? 30)) return p.stats();
  } else if (summons.has(id)) {
    p.companions.spawn(id, level, s);
  } else {
    if (!p.buffs.cast(id, level)) return p.stats();
    if (partyBuffs.has(id)) for (const q of targets(p)) if (q !== p) q.buffs.cast(id, level);
  }
  if (reagent) p.send(remove(c, reagent, s.ItemCount ?? 1));
  c.mp -= s.CostMp ?? 0;
  c.hp -= s.CostHp ?? 0;
  p.stats('hp', 'mp');
}

const mastery: Record<number, number> = {
  131: 1100001,
  132: 1200001,
  133: 4200000,
  141: 1100001,
  142: 1200001,
  143: 1300000,
  144: 1300001,
  145: 3100000,
  146: 3200000,
  147: 4100000,
};
const elements: Record<number, string> = {
  2101004: 'F',
  2111002: 'F',
  3111003: 'F',
  2201004: 'I',
  2211002: 'I',
  3211003: 'I',
  2201005: 'L',
  2301005: 'H',
  2101005: 'S',
};
function learned(p: Player, id: number) {
  return p.data.skills.get(id)?.[p.c.skills[id] ?? 0];
}
// The v40 client rolls hits. Compute a server-side envelope for each target,
// using the equipped instances, active effects and the target's defenses.
export function attackLimit(
  p: Player,
  weapon: Item,
  id: number,
  skill: Skill | undefined,
  m: Mob,
  critical: boolean,
) {
  const c = p.c,
    kind = Math.floor(weapon.id / 10000);
  const str = c.str + equipped(p, 'Strength'),
    dex = c.dex + equipped(p, 'Dexterity'),
    luk = c.luk + equipped(p, 'Luck'),
    int = c.int + equipped(p, 'Intelligence');
  const accuracy =
    dex * 0.8 + luk * 0.5 + equipped(p, 'Accuracy') + p.buffs.value(16) + (skill?.MagicAttack ? int : 0);
  const needed = (m.info.Avoidability ?? 0) * (1 + Math.max(0, m.info.Level - c.level) * 0.04);
  if (
    (p.blindUntil > p.channel.now() && p.channel.random() < 0.5) ||
    (needed > accuracy && p.channel.random() > accuracy / needed)
  )
    return 0;
  const attack = Math.max(1, equipped(p, 'WeaponAttack') + p.buffs.value(1));
  const main =
    c.job === 0
      ? (str + dex + luk + int) * 2
      : kind === 145 || kind === 146
        ? dex * 3.6 + str
        : kind === 147 || kind === 133
          ? luk * 3.6 + dex + str
          : str * (kind >= 140 ? 4.6 : 4) + dex;
  const passive = learned(p, mastery[kind] ?? (c.job >= 120 ? 1200000 : 1100000));
  const magic = int + equipped(p, 'MagicAttack') + p.buffs.value(4);
  const defense = skill?.MagicAttack ? m.info.MagicDefense : m.info.WeaponDefense;
  const base = skill?.MagicAttack
    ? ((magic * 1.2 + int * 0.5) * skill.MagicAttack) / 100
    : ((main * attack) / 100 + (passive?.Mastery ?? 0)) *
      ((skill?.Damage ?? (id === 3101005 ? skill?.ParameterA : undefined) ?? 100) / 100);
  const crit = learned(p, kind === 147 ? 4100001 : 3000001);
  const multi =
    critical && crit?.Probability && kind >= 145 && kind <= 147 ? (crit.Damage ?? 100) / 100 : 1;
  const element = elements[id],
    attr = m.info.ElementAttribute ?? '';
  const resistance = element && attr.includes(element) ? attr[attr.indexOf(element) + 1] : undefined;
  const factor = resistance === '1' ? 0 : resistance === '2' ? 0.5 : resistance === '3' ? 1.5 : 1;
  if ((m.guardUntil ?? 0) > p.channel.now() && m.guard === (skill?.MagicAttack ? 141 : 140)) return 1;
  return Math.ceil(Math.max(1, base * multi - (defense ?? 0) * 0.25) * factor);
}
export function inflict(p: Player, m: Mob, id: number, skill: Skill | undefined) {
  if (!skill?.BuffTime || m.info.IsBoss || p.channel.random() * 100 >= (skill.Probability ?? 100))
    return;
  const until = p.channel.now() + skill.BuffTime * 1000;
  if ([2201004, 2211002, 3211003, 3101005, 4201004].includes(id)) m.frozenUntil = until;
  if (id === 2101005 || id === 2111003) {
    m.poisonUntil = until;
    m.poisonDamage = Math.max(1, Math.floor(m.info.MaxHealth / 40));
  }
}
