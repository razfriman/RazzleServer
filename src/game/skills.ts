import { cancels, guardianFactor } from './guardian.ts';
import { damageMob, shielded } from './combat.ts';
import type { Player } from './player.ts';
import { mobGuard } from './mobai.ts';
import { near, type Mob } from './field.ts';
import type { Item } from './character.ts';
import type { Skill } from './data.ts';
import { equipped } from './equipment.ts';
import { remove } from './inventory.ts';
import { requirements } from './ability.ts';
import { charges, Effect, mapleWarriors } from './buffs.ts';
import { dismount, monsterRider, mount } from './mounts.ts';

/** Whether the skills the client lists before this one are high enough. */
export function prerequisite(p: Player, id: number) {
  return requirements(p.data, id).every(([req, need]) => (p.c.skills[req] ?? 0) >= need);
}
export const summons = new Set([
  2311006, 3111002, 3211002, 3111005, 3211005,
  // Fourth job: Elquines, Ifrit, Bahamut, Phoenix and Frostprey, and the Dark Knight's Beholder.
  2121005, 2221005, 2321003, 3121006, 3221005, 1321007,
]);
/** Panic and Coma, for a sword (0) or an axe (1): they spend the combo orbs. */
const finishers: Record<number, number> = { 1111003: 0, 1111004: 1, 1111005: 0, 1111006: 1 };
export const chargedBlow = 1211002;
/** Buffs whose client data gives a damage figure for the blows they strengthen: never attacks themselves. */
export const damageBuffs = new Set([1111002, ...Object.keys(charges).map(Number)]);
/** A Marksman's Snipe: one shot for near the most damage a hit can do. */
export const snipe = 3221007;
const magnets = new Set([1121001, 1221001, 1321001]);
const taunts = new Set([4121003, 4221003]);
export const smokescreen = 4221006;
/** Seconds until a skill may be used again; 0 when it is ready. */
export function cooldown(p: Player, id: number) {
  return Math.max(0, Math.ceil(((p.cooldowns.get(id) ?? 0) - p.channel.now()) / 1000));
}
/** Refuse a skill still cooling down, with a word to the player. */
export function cooling(p: Player, id: number) {
  const left = cooldown(p, id);
  if (left) p.notice(`${p.data.names.Skills[id] ?? 'That skill'} is ready again in ${left} s.`);
  return left > 0;
}
export function startCooldown(p: Player, id: number, s: Skill | undefined) {
  if (s?.Cooldown) p.cooldowns.set(id, p.channel.now() + s.Cooldown * 1000);
}
/** Why an attack skill can't be used right now, if it can't. */
export function attackRefusal(p: Player, id: number) {
  const weapon = p.c.items.find((i) => i.slot === -11);
  const kind = weapon ? Math.trunc(weapon.id / 10000) % 10 : -1;
  const finisher = finishers[id];
  if (finisher !== undefined) {
    if (p.buffs.value(Effect.combo) < 2) return 'You need at least one combo orb.';
    if (kind !== finisher) return finisher ? 'This skill needs an axe.' : 'This skill needs a sword.';
  }
  if (id === chargedBlow && !p.buffs.value(Effect.charge)) return 'Charge your weapon first.';
}
/** The monster nearest ahead of the player, within reach and a little above or below. */
function ahead(p: Player, reach: number, pick: (m: Mob) => boolean = () => true) {
  const at = p.body.position,
    left = (p.body.stance & 1) === 1;
  let best: Mob | undefined,
    distance = Infinity;
  for (const m of p.field.mobs.values()) {
    const dx = (m.position.x - at.x) * (left ? -1 : 1);
    if (m.hp <= 0 || m.friendly || dx < -20 || dx > reach || Math.abs(m.position.y - at.y) > 150)
      continue;
    if (dx < distance && pick(m)) {
      best = m;
      distance = dx;
    }
  }
  return best;
}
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
  // Monster Rider mounts up, or gets down again.
  if (id === monsterRider && s && level && c.skills[id] === level) {
    if (p.buffs.active(monsterRider)) dismount(p);
    else {
      const refusal = mount(p, (s.BuffTime ?? 2100000) * 1000);
      if (refusal) p.notice(refusal);
    }
    return p.stats();
  }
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
  if (s.CostItem && !reagent) {
    p.notice(
      'You need ' + (s.ItemCount ?? 1) + ' ' + (p.data.names.Items[s.CostItem] ?? 'skill item') + '.',
    );
    return p.stats();
  }
  if (cooling(p, id)) return p.stats();
  if (!p.ready('skill', 300)) return p.stats();
  const now = p.channel.now();
  if (id === 1000) {
    // Three Snails uses the level's shell, not the equipped weapon's ammo.
    const target = ahead(p, 400, (m) => !shielded(p.field, m));
    if (!target || p.field.zone(p.body.position, 'restricted')) return p.stats();
    const amount = [0, 10, 25, 40][level];
    if (!amount) return p.stats();
    // Pay before a killing blow so a level-up never leaves the caller
    // holding a reference to a stack from an earlier inventory snapshot.
    if (reagent) remove(c, reagent, s.ItemCount ?? 1);
    if (!infinite) c.mp -= s.CostMp ?? 0;
    p.stats('mp');
    const damage = cancels(target, false, now) ? 1 : amount;
    p.field.broadcast({
      type: 'strike',
      id: c.id,
      left: (p.body.stance & 1) === 1,
      skill: id,
      targets: [{ at: { ...target.position }, damage }],
    });
    damageMob(p, target, damage);
    return;
  } else if (id === 1005 && s.Lt && s.Rb) {
    const origin = p.body.position;
    for (const member of p.field.players.values()) {
      const dx = member.body.position.x - origin.x,
        dy = member.body.position.y - origin.y;
      if (member.c.hp && dx >= s.Lt.X && dx <= s.Rb.X && dy >= s.Lt.Y && dy <= s.Rb.Y)
        member.buffs.cast(id, level);
    }
  } else if (id === 2301002 && s.Hp) {
    const members = targets(p);
    for (const q of members) {
      const healed = Math.max(1, Math.floor((q.buffs.maxHp * s.Hp) / (100 * members.length)));
      q.c.hp = Math.min(q.buffs.maxHp, q.c.hp + healed);
      q.stats('hp');
      if (q !== p) q.flush();
    }
  } else if (herosWill.has(id)) {
    // Hero's Will frees the player from every monster's hold.
    p.cure();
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
    // Dispel lifts seals, darkness, weakness, curses, poison and slows, not a stun or seduction.
    for (const q of targets(p)) q.cure([120, 121, 122, 124, 125, 126]);
  } else if (magnets.has(id)) {
    // Monster Magnet pulls the nearest monster ahead, bosses excepted, up to the caster.
    const m = ahead(p, s.Range ?? 200, (m) => !m.info.IsBoss);
    if (m && p.channel.random() * 100 < (s.Probability ?? 100)) {
      const left = (p.body.stance & 1) === 1;
      m.position = { x: p.body.position.x + (left ? -40 : 40), y: p.body.position.y };
      m.foothold = p.body.foothold;
    }
  } else if (taunts.has(id)) {
    // Taunt provokes the monster ahead: tougher, but worth more EXP and drops.
    const m = ahead(p, 400);
    if (m) {
      m.tauntUntil = now + (s.BuffTime ?? 60) * 1000;
      m.taunt = s.ParameterA ?? 0;
    }
  } else if (id === smokescreen && s.Lt && s.Rb) {
    const at = p.body.position;
    p.field.mists.set(c.id, {
      x: at.x,
      y: at.y,
      left: s.Lt.X,
      top: s.Lt.Y,
      right: s.Rb.X,
      bottom: s.Rb.Y,
      until: now + (s.BuffTime ?? 30) * 1000,
      party: p.social.party(p)?.id,
    });
  } else if (id === 2311002) {
    if (!p.companions.openDoor(s.BuffTime ?? 30)) return p.stats();
  } else if (summons.has(id)) {
    p.companions.spawn(id, level, s);
  } else {
    if (!p.buffs.cast(id, level)) return p.stats();
    if (partyBuffs.has(id)) for (const q of targets(p)) if (q !== p) q.buffs.cast(id, level);
  }
  startCooldown(p, id, s);
  if (reagent) remove(c, reagent, s.ItemCount ?? 1);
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
  // Snipe ignores accuracy and defence alike.
  if (id === snipe) return 199999;
  const str = p.buffs.stat(c.str) + equipped(p, 'Strength'),
    dex = p.buffs.stat(c.dex) + equipped(p, 'Dexterity'),
    luk = p.buffs.stat(c.luk) + equipped(p, 'Luck'),
    int = p.buffs.stat(c.int) + equipped(p, 'Intelligence');
  const accuracy =
    dex * 0.8 + luk * 0.5 + equipped(p, 'Accuracy') + p.buffs.value(16) + (skill?.MagicAttack ? int : 0);
  const needed =
    (m.info.Avoidability ?? 0) *
    guardianFactor(m, 155) *
    (1 + Math.max(0, m.info.Level - c.level) * 0.04);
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
  const taunted = (m.tauntUntil ?? 0) > p.channel.now() ? 1 + (m.taunt ?? 0) / 100 : 1;
  const defense =
    ((skill?.MagicAttack ? m.info.MagicDefense : m.info.WeaponDefense) ?? 0) *
    guardianFactor(m, skill?.MagicAttack ? 153 : 151);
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
  const charge = p.buffs.source(Effect.charge);
  const element = elements[id] ?? (charge && !skill?.MagicAttack ? charges[charge] : undefined),
    attr = m.info.ElementAttribute ?? '';
  const resistance = element && attr.includes(element) ? attr[attr.indexOf(element) + 1] : undefined;
  const factor = resistance === '1' ? 0 : resistance === '2' ? 0.5 : resistance === '3' ? 1.5 : 1;
  if (cancels(m, !!skill?.MagicAttack, p.channel.now())) return 1;
  // A monster's defence power-up lets through only its share.
  const guarded = mobGuard(m, !!skill?.MagicAttack, p.channel.now());
  return Math.ceil(
    Math.max(1, base * multi * damageBonus(p, id) * guarded - defense * taunted * 0.25) * factor,
  );
}
/**
 * What the warriors' own powers add to a blow, as a multiplier: the combo
 * counter (the skill's damage, plus a share for each orb after the first, by
 * the skill's level), an elemental charge, Advanced Charge's stronger Charged
 * Blow, and Berserk when the Dark Knight's HP is low.
 */
export function damageBonus(p: Player, id: number) {
  const c = p.c;
  let x = 1;
  const counter = p.buffs.value(Effect.combo);
  if (counter) {
    const combo = learned(p, 1111002),
      advanced = learned(p, 1120003);
    const damage = (advanced ?? combo)?.Damage ?? 100;
    x *= (damage + Math.floor(((counter - 1) * (c.skills[1111002] ?? 0)) / 6)) / 100;
  }
  const charge = p.buffs.source(Effect.charge);
  if (charge) x *= (learned(p, charge)?.Damage ?? 100) / 100;
  if (id === chargedBlow) {
    const advanced = learned(p, 1220010),
      blow = learned(p, chargedBlow);
    if (advanced?.Damage && blow?.Damage) x *= advanced.Damage / blow.Damage;
  }
  const berserk = c.job === 132 ? learned(p, 1320006) : undefined;
  if (berserk && c.hp * 100 <= p.buffs.maxHp * (berserk.ParameterA ?? 0))
    x *= (100 + (berserk.Damage ?? 0)) / 100;
  return x;
}
/** The Beholder's mastery, as a share added to the low end of a hit, while it is out. */
export function beholderMastery(p: Player) {
  return p.companions.summonId === 1321007 ? (learned(p, 1321007)?.Mastery ?? 0) * 0.05 : 0;
}
/**
 * After a melee or ranged attack lands: the combo counter grows (two at a
 * time by Advanced Combo's chance) or a finisher spends it, and Charged Blow
 * uses up the charge unless Advanced Charge keeps it.
 */
export function afterAttack(p: Player, id: number) {
  const counter = p.buffs.value(Effect.combo);
  if (counter) {
    if (finishers[id] !== undefined) p.buffs.set(Effect.combo, 1);
    else {
      const combo = learned(p, 1111002),
        advanced = learned(p, 1120003);
      const top = ((advanced ?? combo)?.ParameterA ?? 5) + 1;
      const gain = advanced && p.channel.random() * 100 < (advanced.Probability ?? 0) ? 2 : 1;
      p.buffs.set(Effect.combo, Math.min(top, counter + gain));
    }
  }
  if (id === chargedBlow) {
    const advanced = learned(p, 1220010);
    const charge = p.buffs.source(Effect.charge);
    if (charge && !(advanced && p.channel.random() * 100 < (advanced.ParameterA ?? 0)))
      p.buffs.cancel(charge);
  }
}
/**
 * What a blow does to the monster it lands on besides damage: Hamstring
 * slows it and Blind blinds it by their chance, and an ice charge freezes it.
 */
export function onHit(p: Player, m: Mob) {
  if (m.info.IsBoss) return;
  const now = p.channel.now();
  const hamstring = p.buffs.value(Effect.hamstring) ? learned(p, 3121007) : undefined;
  if (hamstring && p.channel.random() * 100 < (hamstring.Probability ?? 0)) {
    m.slowUntil = now + (hamstring.ParameterB ?? 10) * 1000;
    m.slowness = Math.max(0, 100 + (hamstring.ParameterA ?? 0));
  }
  const blind = p.buffs.value(Effect.blind) ? learned(p, 3221006) : undefined;
  if (blind && p.channel.random() * 100 < (blind.Probability ?? 0)) {
    m.blindUntil = now + (blind.ParameterB ?? 10) * 1000;
    m.blindness = blind.ParameterA ?? 0;
  }
  const charge = p.buffs.source(Effect.charge);
  if (charge && charges[charge] === 'I')
    m.frozenUntil = Math.max(m.frozenUntil ?? 0, now + (learned(p, charge)?.ParameterB ?? 1) * 1000);
}
export function inflict(p: Player, m: Mob, id: number, skill: Skill | undefined) {
  if (!skill?.BuffTime || m.info.IsBoss || p.channel.random() * 100 >= (skill.Probability ?? 100))
    return;
  const until = p.channel.now() + skill.BuffTime * 1000;
  // Freezing and paralysing skills, the fourth job's Ice Demon, Blizzard and Paralyze among them.
  if ([2201004, 2211002, 3211003, 3101005, 4201004, 2221003, 2221007, 2121006].includes(id))
    m.frozenUntil = until;
  // Coma and Charged Blow stun.
  if ([1111005, 1111006, chargedBlow].includes(id)) m.frozenUntil = until;
  // Panic's dark power blinds, as strongly as a Marksman's Blind at its best.
  if (id === 1111003 || id === 1111004) {
    m.blindUntil = until;
    m.blindness = 30;
  }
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
