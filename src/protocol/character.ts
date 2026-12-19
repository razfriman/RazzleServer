import { randomBytes } from 'node:crypto';
import { bagSize, tab, type Character, type Item } from '../game/character.ts';
import { bonuses, type Data } from '../game/data.ts';
import { Writer, type Point } from './packet.ts';
import { Out } from './opcodes.ts';

export const permanent = BigInt(Date.UTC(2079, 0, 1, 12) - Date.UTC(1970, 0, 1, 11));
export const statBits = {
  level: 0x10,
  job: 0x20,
  str: 0x40,
  dex: 0x80,
  int: 0x100,
  luk: 0x200,
  hp: 0x400,
  maxHp: 0x800,
  mp: 0x1000,
  maxMp: 0x2000,
  ap: 0x4000,
  sp: 0x8000,
  exp: 0x10000,
  fame: 0x20000,
  meso: 0x40000,
} as const;
export type Stat = keyof typeof statBits;
const statOrder = Object.keys(statBits) as Stat[];
export function update(c: Character, ...fields: Stat[]) {
  const mask = fields.reduce((bits, f) => bits | statBits[f], 0);
  const w = new Writer(Out.StatsChanged).bool(true).i32(mask);
  for (const key of statOrder) {
    if (!(mask & statBits[key])) continue;
    if (key === 'level') w.u8(c[key]);
    else if (key === 'exp' || key === 'meso') w.i32(c[key]);
    else w.i16(c[key]);
  }
  return w;
}
function statistics(w: Writer, c: Character) {
  return w
    .i32(c.id)
    .string(c.name, 13)
    .u8(c.gender)
    .u8(c.skin)
    .i32(c.face)
    .i32(c.hair)
    .zeros(8)
    .u8(c.level)
    .i16(c.job)
    .i16(c.str)
    .i16(c.dex)
    .i16(c.int)
    .i16(c.luk)
    .i16(c.hp)
    .i16(c.maxHp)
    .i16(c.mp)
    .i16(c.maxMp)
    .i16(c.ap)
    .i16(c.sp)
    .i32(c.exp)
    .i16(c.fame)
    .i32(c.map)
    .u8(c.portal)
    .zeros(16);
}
export function appearance(w: Writer, c: Character) {
  for (const i of c.items) if (i.slot < 0) w.u8(-i.slot).i32(i.id);
  return w.u8(0).u8(0);
}
export function summary(w: Writer, c: Character) {
  return appearance(statistics(w, c), c).bool(false);
}
export function itemData(w: Writer, i: Item, data: Data) {
  const ref = data.items.get(i.id)!;
  w.i32(i.id).bool(!!i.serial);
  if (i.serial) w.i64(BigInt(i.serial));
  w.i64(i.expires ? BigInt(i.expires) : permanent);
  if (i.pet)
    return w
      .string(i.pet.name, 13)
      .u8(i.pet.level)
      .i16(i.pet.closeness)
      .u8(i.pet.fullness)
      .i64(i.expires ? BigInt(i.expires) : permanent);
  if (tab(i.id) === 1) {
    w.u8(i.slots ?? ref.UpgradesAvailable ?? 0).u8(i.successes ?? 0);
    for (const key of bonuses) w.i16((ref[key] ?? 0) + (i.bonus?.[key] ?? 0));
  } else {
    w.i16(i.quantity);
    if (ref.IsRechargeable) w.zeros(8);
  }
  return w;
}
function characterData(w: Writer, c: Character, data: Data, shop = false) {
  statistics(w.u16(0xffff), c).u8(20).i32(c.meso);
  for (const i of c.items) if (i.slot < 0) itemData(w.u8(-i.slot), i, data);
  w.zeros(2); // Normal and cash equipment terminators
  for (let type = 1; type <= 5; type++) {
    w.u8(bagSize);
    for (const i of c.items) if (i.slot > 0 && tab(i.id) === type) itemData(w.u8(i.slot), i, data);
    w.u8(0);
  }
  const skills = Object.entries(c.skills);
  w.i16(skills.length);
  for (const [id, level] of skills) w.i32(Number(id)).i32(level);
  if (!shop) {
    const active = Object.entries(c.quests);
    w.i16(active.length);
    for (const [id, n] of active) w.i32(Number(id)).string(String(n).padStart(3, '0'));
  }
  w.i16(0).i16(0); // Minigames and rings
  for (let i = 0; i < 5; i++) w.i32(c.rocks[i] ?? 999999999);
  return w;
}
export function enter(c: Character, data: Data, channel: number, sequence: number, initial: boolean) {
  const w = new Writer(Out.SetField, initial ? 512 : 16).i32(channel).u8(sequence).bool(initial);
  if (!initial) return w.i32(c.map).u8(c.portal).i16(c.hp);
  const seeds = randomBytes(12);
  return characterData(w.bytes(seeds).bytes(seeds.subarray(8)), c, data).zeros(48);
}
export function shopPackets(c: Character, data: Data) {
  const w = characterData(new Writer(Out.SetFieldCashShop, 1536), c, data, true)
    .bool(true)
    .string(c.name)
    .i16(0);
  for (let category = 1; category <= 8; category++) {
    for (let i = 0; i < 10; i++)
      w.i32(category)
        .i32(i < 5 ? 0 : 1)
        .i32(0);
  }
  return [w.i16(0).zeros(72)];
}

export interface Body {
  position: Point;
  stance: number;
  foothold: number;
}
export function remote(c: Character, body: Body) {
  const w = new Writer(Out.RemotePlayerEnterField, 96).i32(c.id).string(c.name).i32(0).i16(c.job);
  return appearance(w, c).zeros(12).point(body.position).u8(body.stance).i16(body.foothold).zeros(6);
}
