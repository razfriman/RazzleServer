import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const specials = new Set([
  2080000,
  2081000,
  2082000,
  2140000,
  2140001,
  2140002,
  2150000,
  2170000,
  2180000,
  ...Array.from({ length: 9 }, (_, i) => 2090000 + i),
]);
interface Coordinates {
  X?: number;
  Y?: number;
}
export const point = (value?: Coordinates) => ({ x: value?.X ?? 0, y: value?.Y ?? 0 });
export interface Spawn {
  MapleId: number;
  Position?: Coordinates;
  Foothold?: number;
  FacesLeft?: boolean;
  MinimumClickX?: number;
  MaximumClickX?: number;
  RespawnTime?: number;
}
export interface Portal {
  Id?: number;
  Label: string;
  DestinationMapId?: number;
  DestinationLabel: string;
  Position?: Coordinates;
}
export interface MapInfo {
  FieldLimit?: number;
  ReturnMapId?: number;
  Portals: Portal[];
  Npcs: Spawn[];
  SpawnPoints: Spawn[];
  Seats: unknown[];
  Footholds: { Id: number; Line: { Start: Coordinates; End: Coordinates } }[];
}
export interface Offer {
  MapleId: number;
  Price?: number;
  Stock?: number;
  UnitRechargeRate?: number;
}
export interface NpcInfo {
  MapleId: number;
  Script?: string;
  StorageCost?: number;
  ShopItems: Offer[];
}
export interface MobInfo {
  Level: number;
  MaxHealth: number;
  Mana?: number;
  Experience?: number;
  WeaponAttack?: number;
}
export const bonuses = [
  'Strength',
  'Dexterity',
  'Intelligence',
  'Luck',
  'Health',
  'Mana',
  'WeaponAttack',
  'MagicAttack',
  'WeaponDefense',
  'MagicDefense',
  'Accuracy',
  'Avoidability',
  'Agility',
  'Speed',
  'Jump',
] as const;
export type ItemInfo = Partial<Record<(typeof bonuses)[number], number>> & {
  MapleId: number;
  Meso?: number;
  SalePrice?: number;
  MaxPerStack?: number;
  UpgradesAvailable?: number;
  IsArrowForBow?: boolean;
  IsArrowForCrossbow?: boolean;
  IsWeapon?: boolean;
  IsCash?: boolean;
  IsRechargeable?: boolean;
  IsArrow?: boolean;
  IsThrowingStar?: boolean;
  RequiredLevel?: number;
  RequiredStrength?: number;
  RequiredDexterity?: number;
  RequiredIntelligence?: number;
  RequiredLuck?: number;
  CBuffTime?: number;
  CWeaponAttack?: number;
  CMagicAttack?: number;
  CWeaponDefense?: number;
  CAccuracy?: number;
  CAvoidability?: number;
  CSpeed?: number;
  CHealth?: number;
  CMana?: number;
  CHealthPercentage?: number;
  CManaPercentage?: number;
  CMoveTo?: number;
};
export interface Skill {
  WeaponAttack?: number;
  MagicDefense?: number;
  Jump?: number;
  BuffTime?: number;
  ParameterA?: number;
  Accuracy?: number;
  Avoidability?: number;
  WeaponDefense?: number;
  Speed?: number;
  CostMp?: number;
  CostHp?: number;
  Damage?: number;
  MagicAttack?: number;
  HitCount?: number;
  CostBullet?: number;
  MobCount?: number;
}
type Creation = Record<
  `${'Male' | 'Female'}${'Faces' | 'Hairs' | 'HairColors' | 'Skins' | 'Tops' | 'Bottoms' | 'Shoes' | 'Weapons'}`,
  number[]
> & { ForbiddenNames: string[] };

export function loadData(folder: string) {
  function read<T>(file: string): T {
    return JSON.parse(readFileSync(join(folder, file + '.cache'), 'utf8'));
  }
  function table<T>(file: string) {
    const entries = read<{ Data: Record<string, T> }>(file).Data;
    return new Map(Object.entries(entries).map(([key, val]) => [Number(key), val]));
  }
  const creation = read<Creation>('CreationData');
  return {
    maps: table<MapInfo>('Maps'),
    npcs: table<NpcInfo>('Npcs'),
    items: table<ItemInfo>('Items'),
    mobs: table<MobInfo>('Mobs'),
    skills: table<Record<number, Skill>>('Skills'),
    creation,
    forbidden: new Set(creation.ForbiddenNames.map((x) => x.toLowerCase())),
    names: read<{
      Items: Record<number, string>;
      Npcs: Record<number, string>;
      Maps: Record<number, string>;
      Mobs: Record<number, string>;
      Skills: Record<number, string>;
    }>('Strings'),
  };
}
export type Data = ReturnType<typeof loadData>;
