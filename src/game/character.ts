import { randomBytes } from 'node:crypto';
import { levelGrowth } from './ability.ts';
import type { Data } from './data.ts';
import { experience } from './experience.ts';

export interface Item {
  /**
   * This stack's own identity, for as long as it exists. It moves with the
   * item between bags, floors, storage and listings, and no two things in the
   * game ever share one: requests name items by it, never by position.
   */
  uid: number;
  /** From the Cash Shop: it can't be dropped, stored, traded or upgraded. */
  cash?: true;
  slots?: number;
  successes?: number;
  bonus?: Partial<Record<import('./data.ts').Bonus, number>>;
  expires?: number;
  pet?: { name: string; level: number; fullness: number; closeness: number };
  product?: number;
  id: number;
  slot: number;
  quantity: number;
}
export interface Storage {
  meso: number;
  items: Item[];
}
export interface Character {
  id: number;
  account: number;
  world: number;
  name: string;
  gender: number;
  skin: number;
  face: number;
  hair: number;
  level: number;
  job: number;
  str: number;
  dex: number;
  int: number;
  luk: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  ap: number;
  sp: number;
  exp: number;
  fame: number;
  meso: number;
  map: number;
  portal: number;
  rocks: number[];
  items: Item[];
  skills: Record<number, number>;
  /** Master levels books have raised fourth-job skills to. */
  masters?: Record<number, number>;
  flags: Record<string, number>;
  quests: Record<number, number>;
  completed: Record<number, number>;
  /** Monsters defeated for each quest under way that counts them. */
  questKills?: Record<number, Record<number, number>>;
  kills: number;
}
/** The parts of a character that rise and fall. */
export type Stat =
  | 'level'
  | 'job'
  | 'str'
  | 'dex'
  | 'int'
  | 'luk'
  | 'hp'
  | 'maxHp'
  | 'mp'
  | 'maxMp'
  | 'ap'
  | 'sp'
  | 'exp'
  | 'fame'
  | 'meso';
/** A fresh item identity: 53 random bits, so it stays exact as a JavaScript number. */
export const newUid = () => Number(randomBytes(8).readBigUInt64LE() >> 11n) || 1;
/** Some of a stack, to move elsewhere: all of it keeps its identity, a part becomes a new item. */
export const split = (item: Item, quantity: number): Item => ({
  ...structuredClone(item),
  uid: quantity === item.quantity ? item.uid : newUid(),
  quantity,
});
export const bagSize = 24;
export const maxMeso = 2147483647;
export const tab = (id: number) => Math.floor(id / 1000000);
export function validName(name: string, data: Data) {
  return /^[a-zA-Z0-9]{4,12}$/.test(name) && !data.forbidden.has(name.toLowerCase());
}
/** The parts of a new character's look, as the creation data lists the choices for each. */
type LookPart = 'Faces' | 'Hairs' | 'HairColors' | 'Skins' | 'Tops' | 'Bottoms' | 'Shoes' | 'Weapons';
/** A new character as its player asks for it: a name, a look and four dice. */
export interface Birth {
  name: string;
  look: Record<LookPart, number>;
  str: number;
  dex: number;
  int: number;
  luk: number;
}
/** Make the character, or nothing when the name, look or dice aren't ones the game allows. */
export function createCharacter(
  birth: Birth,
  data: Data,
  account: number,
  gender: number,
  world: number,
  map: number,
): Character | undefined {
  const { name, look, str, dex, int, luk } = birth;
  const sex = gender ? 'Female' : 'Male';
  if (
    !validName(name, data) ||
    Object.entries(look).some(([part, id]) => !data.creation[`${sex}${part as LookPart}`]?.includes(id))
  )
    return;
  if (str + dex + int + luk !== 25 || Math.min(str, dex, int, luk) < 4) return;
  const items = [look.Tops, look.Bottoms, look.Shoes, look.Weapons].map((id, i) => ({
    uid: newUid(),
    id,
    slot: [-5, -6, -7, -11][i]!,
    quantity: 1,
  }));
  if (items.some((item) => !data.items.has(item.id))) return;
  return {
    id: 0,
    account,
    world,
    name,
    gender,
    skin: look.Skins,
    face: look.Faces,
    hair: look.Hairs + look.HairColors,
    level: 1,
    job: 0,
    str,
    dex,
    int,
    luk,
    hp: 50,
    maxHp: 50,
    mp: 5,
    maxMp: 5,
    ap: 0,
    sp: 0,
    exp: 0,
    fame: 0,
    meso: 0,
    map,
    portal: 0,
    rocks: [],
    items,
    skills: {},
    flags: {},
    quests: {},
    completed: {},
    kills: 0,
  };
}
/**
 * Add experience, levelling up as it fills. Each level brings 5 AP, 3 SP once a
 * job is chosen, and the HP and MP growth that `grow` applies (a fixed middle
 * of the ranges when it isn't given).
 */
export function gainExp(
  c: Character,
  amount: number,
  multiple: boolean,
  grow: (c: Character) => void = (x) => levelGrowth(x, undefined, () => 0.5),
) {
  if (c.level >= 200) return;
  c.exp += amount;
  while (c.level < 200 && c.exp >= experience[c.level]!) {
    c.exp -= experience[c.level]!;
    c.level++;
    c.ap += 5;
    if (c.job) c.sp += 3;
    grow(c);
    c.hp = c.maxHp;
    c.mp = c.maxMp;
    if (!multiple) {
      c.exp = Math.min(c.exp, experience[c.level]! - 1);
      break;
    }
  }
  if (c.level === 200) c.exp = 0;
}
