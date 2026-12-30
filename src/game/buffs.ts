import type { ItemInfo } from './data.ts';
import type { Player } from './player.ts';

interface Effect {
  source: number;
  expires: number;
  value: number;
  /** How long it was given for, in milliseconds. */
  duration: number;
  nextHeal?: number;
}
type Bonuses = Record<number, number | undefined>;
// Weapon categories accepted by each v40 job's booster.
const boosters = new Map<number, number[]>([
  [1101004, [130, 140]],
  [1201004, [130, 140]],
  [1101005, [131, 141]],
  [1201005, [132, 142]],
  [1301004, [143]],
  [1301005, [144]],
  [2111005, [137, 138]],
  [2211005, [137, 138]],
  [3101002, [145]],
  [3201002, [146]],
  [4101003, [147]],
  [4201002, [133]],
]);
const statSkills = new Set([
  2001002, 2001003, 4001003, 2301004, 4101004, 4201003, 1101006, 1301006, 1001003,
  // Fourth job: Enrage and Concentrate.
  1121010, 3121008,
]);
/** Every fourth-job Maple Warrior: a share more of every ability stat. */
export const mapleWarriors = new Set([
  1121000, 1221000, 1321000, 2121000, 2221000, 2321000, 3121000, 3221000, 4121000, 4221000,
]);
// Effects of the fourth job's own buffs, kept by the server alone.
export const Effect = {
  // These entries are keys in the effects map, independent of legacy flags.
  recovery: 0x80000000,
  echo: 0x100000000,
  speed: 0x80,
  jump: 0x100,
  mapleWarrior: 0x8000000,
  sharpEyes: 0x20000000,
  infinity: 0x80000,
  holyShield: 0x400000,
  powerStance: 0x1000,
  shadowClaw: 0x800000,
  /** The combo counter: 1 when Combo Attack starts, one more for each orb. */
  combo: 0x200000,
  /** A White Knight's or Paladin's elemental charge; its source is the charge skill. */
  charge: 0x40000,
  powerGuard: 0x20000,
  /** Mana Reflection: its chance times 1000, plus the share it returns. */
  manaReflection: 0x40000000,
  hamstring: 0x100000,
  blind: 0x2000000,
  /** Monster Rider: which mount is ridden, 1 to 3. */
  riding: 0x10000000,
  /** A transformation potion's shape; its source is the potion, as a negative id. */
  morph: 0x40,
} as const;
/** The elemental charges, each for a sword (odd ids) or a blunt weapon (even ones). */
export const charges: Record<number, string> = {
  1211003: 'F',
  1211004: 'F',
  1211005: 'I',
  1211006: 'I',
  1211007: 'L',
  1211008: 'L',
  1221003: 'H',
  1221004: 'H',
};
export class Buffs {
  private effects = new Map<number, Effect>();
  private player: Player;
  constructor(player: Player) {
    this.player = player;
  }
  value(bit: number) {
    return this.effects.get(bit)?.value ?? 0;
  }
  /** An ability stat with Maple Warrior's share added. */
  stat(base: number) {
    return Math.floor((base * (100 + this.value(Effect.mapleWarrior))) / 100);
  }
  get maxHp() {
    return Math.min(30000, Math.floor((this.player.c.maxHp * (100 + this.value(0x2000))) / 100));
  }
  get maxMp() {
    return Math.min(30000, Math.floor((this.player.c.maxMp * (100 + this.value(0x4000))) / 100));
  }
  private clamp() {
    const { c } = this.player;
    c.hp = Math.min(c.hp, this.maxHp);
    c.mp = Math.min(c.mp, this.maxMp);
    this.player.stats('hp', 'mp');
  }
  speedBonus(kind: number) {
    const booster = this.effects.get(0x800);
    return booster && boosters.get(booster.source)?.includes(kind) ? booster.value : 0;
  }
  apply(source: number, duration: number, values: Bonuses) {
    const list = Object.entries(values).filter(([, value]) => value);
    if (!list.length) return false;
    const clamp = list.some(([key]) => Number(key) === 0x2000 || Number(key) === 0x4000);
    const expires = this.player.channel.now() + duration;
    for (const [key, value] of list)
      this.effects.set(Number(key), { source, value: value!, expires, duration });
    this.player.send({ type: 'buffs' });
    if (clamp) this.clamp();
    return true;
  }
  consume(info: ItemInfo) {
    return (
      !!info.CBuffTime &&
      this.apply(-info.MapleId, info.CBuffTime, {
        1: info.CWeaponAttack,
        2: info.CWeaponDefense,
        4: info.CMagicAttack,
        16: info.CAccuracy,
        32: info.CAvoidability,
        128: info.CSpeed,
        [Effect.morph]: info.Morph,
      })
    );
  }
  /** Every effect on, by bit: its skill (or item, as a negative id), value and seconds left. */
  list() {
    const now = this.player.channel.now();
    return [...this.effects].map(([bit, e]) => ({
      bit: '0x' + bit.toString(16),
      source: e.source,
      value: e.value,
      left: Math.round((e.expires - now) / 1000),
    }));
  }
  /** Each skill or item whose effects are on, once, with when it ends. */
  /** Everything running, for a player moving to another channel. */
  running() {
    return new Map(this.effects);
  }
  /** Carry on with what ran on the last channel. */
  carry(effects: Map<number, Effect>) {
    for (const [bit, effect] of effects) this.effects.set(bit, effect);
  }
  sources() {
    const out = new Map<number, { expires: number; duration: number }>();
    for (const { source, expires, duration } of this.effects.values())
      out.set(source, { expires, duration });
    return out;
  }
  /** Change an effect's value and keep its time, as the combo counter does. */
  set(bit: number, value: number) {
    const effect = this.effects.get(bit);
    if (effect) effect.value = value;
  }
  /** The skill an effect came from, if it is on. */
  source(bit: number) {
    return this.effects.get(bit)?.source;
  }
  active(source: number) {
    for (const effect of this.effects.values()) if (effect.source === source) return effect.value;
    return 0;
  }
  cast(id: number, level: number) {
    const p = this.player,
      s = p.data.skills.get(id)?.[level];
    if (!s?.BuffTime) return false;
    const duration = s.BuffTime * 1000;
    const kinds = boosters.get(id);
    if (kinds) {
      const weapon = p.c.items.find((i) => i.slot === -11);
      return (
        !!weapon &&
        kinds.includes(Math.trunc(weapon.id / 10000)) &&
        this.apply(id, duration, { 0x800: s.ParameterA })
      );
    }
    if (mapleWarriors.has(id)) return this.apply(id, duration, { [Effect.mapleWarrior]: s.ParameterA });
    if (charges[id]) {
      // A charge needs a sword or a blunt weapon, and replaces any other charge.
      const weapon = p.c.items.find((i) => i.slot === -11);
      const kind = weapon && Math.trunc(weapon.id / 10000) % 10;
      return kind === (id % 2 ? 0 : 2) && this.apply(id, duration, { [Effect.charge]: 1 });
    }
    switch (id) {
      case 1001:
        if (!this.apply(id, duration, { [Effect.recovery]: s.ParameterA })) return false;
        this.effects.get(Effect.recovery)!.nextHeal = p.channel.now() + 3000;
        return true;
      case 1002:
        return this.apply(id, duration, { [Effect.speed]: s.Speed });
      case 1005:
        return this.apply(id, duration, { [Effect.echo]: s.ParameterA });
      case 3121002:
      case 3221002:
        // Critical chance and the critical hit's damage percentage.
        return this.apply(id, duration, {
          [Effect.sharpEyes]: ((s.ParameterA ?? 0) << 8) | (s.ParameterB ?? 0),
        });
      case 2121004:
      case 2221004:
      case 2321004:
        return this.apply(id, duration, { [Effect.infinity]: 1 });
      case 2321005:
        return this.apply(id, duration, { [Effect.holyShield]: 1 });
      case 1121002:
      case 1221002:
      case 1321002:
        return this.apply(id, duration, { [Effect.powerStance]: s.Probability ?? 1 });
      case 4121006:
        return this.apply(id, duration, { [Effect.shadowClaw]: 1 });
      case 1111002:
        return this.apply(id, duration, { [Effect.combo]: 1 });
      case 1101007:
      case 1201007:
        return this.apply(id, duration, { [Effect.powerGuard]: s.ParameterA });
      case 2121002:
      case 2221002:
      case 2321002:
        // Its chance is read from the skill when a blow lands: only the share it returns is kept here.
        return this.apply(id, duration, { [Effect.manaReflection]: s.ParameterA ?? 0 });
      case 3121007:
        return this.apply(id, duration, { [Effect.hamstring]: level });
      case 3221006:
        return this.apply(id, duration, { [Effect.blind]: level });
      case 1320009:
        // The Beholder's Hex: its defences, attack, accuracy and avoidability.
        return this.apply(id, duration, {
          1: s.WeaponAttack,
          2: s.WeaponDefense,
          8: s.MagicDefense,
          16: s.Accuracy,
          32: s.Avoidability,
        });
      case 1301007:
        return this.apply(id, duration, { 0x2000: s.ParameterA, 0x4000: s.ParameterB });
      case 2301003:
        return this.apply(id, duration, { 0x8000: s.ParameterA });
      case 3101004:
      case 3201004:
        return this.apply(id, duration, { 0x10000: s.ParameterA });
      case 2311003:
        return this.apply(id, duration, { 0x1000000: s.ParameterA });
      case 4111002:
        return this.apply(id, duration, { 0x4000000: ((s.ParameterA ?? 0) << 8) | (s.ParameterB ?? 0) });
    }
    if (!statSkills.has(id)) return false;
    return this.apply(id, duration, {
      1: s.WeaponAttack,
      2: s.WeaponDefense,
      4: s.MagicAttack,
      8: s.MagicDefense,
      256: s.Jump,
      16: s.Accuracy,
      32: s.Avoidability,
      128: s.Speed,
      512: id === 2001002 ? s.ParameterA : 0,
      1024: id === 4001003 ? level : 0,
    });
  }
  private remove(predicate: (effect: Effect) => boolean) {
    let removed = false,
      clamp = false;
    for (const [bit, effect] of this.effects) {
      if (predicate(effect)) {
        removed = true;
        if (bit === 0x2000 || bit === 0x4000) clamp = true;
        this.effects.delete(bit);
      }
    }
    if (!removed) return;
    this.player.send({ type: 'buffs' });
    if (clamp) this.clamp();
  }
  clear() {
    this.remove(() => true);
  }
  cancel(source: number) {
    this.remove((e) => e.source === source);
  }
  tick(now: number) {
    if (!this.effects.size) return;
    const healing = this.effects.get(Effect.recovery);
    // Recover every three seconds, including the last pulse. Keep the
    // deadline with the buff when changing channels or catching up a tick.
    if (healing?.nextHeal !== undefined && now >= healing.nextHeal) {
      const pulses = Math.floor((Math.min(now, healing.expires) - healing.nextHeal) / 3000) + 1;
      healing.nextHeal += pulses * 3000;
      const c = this.player.c;
      if (c.hp > 0 && c.hp < this.maxHp && pulses > 0) {
        c.hp = Math.min(this.maxHp, c.hp + pulses * healing.value);
        this.player.stats('hp');
      }
    }
    this.remove((e) => e.expires <= now);
  }
}
