import type { Player } from './player.ts';
import { near, type Mob } from './field.ts';
import type { Item } from './character.ts';
import type { Skill } from './data.ts';
import { equipped } from './equipment.ts';
import { remove } from './inventory.ts';
import { requirements } from './ability.ts';
import { Effect, mapleWarriors } from './buffs.ts';

/** Whether the skills the client lists before this one are high enough. */
export function prerequisite(p: Player, id: number) {
  return requirements(p.data, id).every(([req, need]) => (p.c.skills[req] ?? 0) >= need);
}
export const summons = new Set([
  2311006, 3111002, 3211002, 3111005, 3211005,
  // Fourth job: Elquines, Ifrit, Bahamut, Phoenix and Frostprey.
  2121005, 2221005, 2321003, 3121006, 3221005,
]);
export const partyBuffs = new Set([
  2301004,
  2311003,
  4101004,
  4201003,
  1301007,
  ...mapleWarriors,
  3121002,
  3221002,
  2321005,
]);
/** Hero's Will, for every fourth job: it cures its caster's ailments. */
const herosWill = new Set([
  1121011, 1221012, 1321010, 2121008, 2221008, 2321009, 3121009, 3221008, 4121009, 4221008,
]);
export function targets(p: Player) {
  return [
    p,
    ...p.social.nearby(p).filter((q) => q !== p && near(q.body.position, p.body.position, 350)),
  ];
}
export function cast(p: Player, id: number, level: number) {
  const c = p.c,
    s = p.data.skills.get(id)?.[level];
  const infinite = p.buffs.value(Effect.infinity) > 0;
  if (
    !s ||
    !level ||
    c.skills[id] !== level ||
    (!infinite && c.mp < (s.CostMp ?? 0)) ||
    c.hp <= (s.CostHp ?? 0) ||
    // Hero's Will is the one skill a seal can't stop.
    (p.silencedUntil > p.channel.now() && !herosWill.has(id))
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
  } else if (herosWill.has(id)) {
    p.silencedUntil = 0;
    p.blindUntil = 0;
    p.poisonUntil = 0;
  } else if (id === 2321006) {
    // Resurrection brings back a fallen party member close by.
    const fallen = p.social
      .nearby(p)
      .find((q) => !q.c.hp && near(q.body.position, p.body.position, 350));
    if (!fallen) return p.stats();
    fallen.c.hp = fallen.buffs.maxHp;
    fallen.stats('hp');
    fallen.flush();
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
  if (!infinite) c.mp -= s.CostMp ?? 0;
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
  const str = p.buffs.stat(c.str) + equipped(p, 'Strength'),
    dex = p.buffs.stat(c.dex) + equipped(p, 'Dexterity'),
    luk = p.buffs.stat(c.luk) + equipped(p, 'Luck'),
    int = p.buffs.stat(c.int) + equipped(p, 'Intelligence');
  const accuracy =
    dex * 0.8 + luk * 0.5 + equipped(p, 'Accuracy') + p.buffs.value(16) + (skill?.MagicAttack ? int : 0);
  const needed = (m.info.Avoidability ?? 0) * (1 + Math.max(0, m.info.Level - c.level) * 0.04);
  if (
    (p.blindUntil > p.channel.now() && p.channel.random() < 0.5) ||
    (needed > accuracy && p.channel.random() > accuracy / needed)
  )
    return 0;
  // Bow Expert and Marksman Boost: more attack, and their own mastery.
  const expert = kind === 145 ? learned(p, 3120005) : kind === 146 ? learned(p, 3220004) : undefined;
  const attack = Math.max(1, equipped(p, 'WeaponAttack') + p.buffs.value(1) + (expert?.ParameterA ?? 0));
  const main =
    c.job === 0
      ? (str + dex + luk + int) * 2
      : kind === 145 || kind === 146
        ? dex * 3.6 + str
        : kind === 147 || kind === 133
          ? luk * 3.6 + dex + str
          : str * (kind >= 140 ? 4.6 : 4) + dex;
  const passive = expert ?? learned(p, mastery[kind] ?? (c.job >= 120 ? 1200000 : 1100000));
  const magic = int + equipped(p, 'MagicAttack') + p.buffs.value(4);
  const defense = skill?.MagicAttack ? m.info.MagicDefense : m.info.WeaponDefense;
  const base = skill?.MagicAttack
    ? ((magic * 1.2 + int * 0.5) * skill.MagicAttack) / 100
    : ((main * attack) / 100 + (passive?.Mastery ?? 0)) *
      ((skill?.Damage ?? (id === 3101005 ? skill?.ParameterA : undefined) ?? 100) / 100);
  const crit = learned(p, kind === 147 ? 4100001 : 3000001);
  const sharp = p.buffs.value(Effect.sharpEyes) & 255;
  const multi = critical
    ? Math.max(
        crit?.Probability && kind >= 145 && kind <= 147 ? (crit.Damage ?? 100) / 100 : 1,
        sharp / 100,
      )
    : 1;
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
  // Freezing and paralysing skills, the fourth job's Ice Demon, Blizzard and Paralyze among them.
  if ([2201004, 2211002, 3211003, 3101005, 4201004, 2221003, 2221007, 2121006].includes(id))
    m.frozenUntil = until;
  // Poisoning and burning ones, with Fire Demon and Ninja Ambush.
  if ([2101005, 2111003, 2121003, 4121004, 4221004].includes(id)) {
    m.poisonUntil = until;
    m.poisonDamage = Math.max(1, Math.floor(m.info.MaxHealth / 40));
  }
}
/**
 * Venomous Star and Venomous Stab: a Night Lord's claw or a Shadower's dagger
 * sometimes poisons what it hits, whatever the attack.
 */
export function venom(p: Player, m: Mob, kind: number) {
  const skill = kind === 147 ? learned(p, 4120005) : kind === 133 ? learned(p, 4220005) : undefined;
  if (!skill?.BuffTime || m.info.IsBoss || p.channel.random() * 100 >= (skill.Probability ?? 0)) return;
  m.poisonUntil = p.channel.now() + skill.BuffTime * 1000;
  m.poisonDamage = Math.max(m.poisonDamage ?? 0, Math.max(1, Math.floor(m.info.MaxHealth / 40)));
}
