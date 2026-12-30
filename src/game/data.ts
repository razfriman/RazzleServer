import type { Mechanics } from '../wz/mechanics.ts';
import { addOutpost } from './outpost.ts';
import { restoreQuestNpcs } from './questsites.ts';
import { translateQuests } from './questwords.ts';
import type { QuestData } from './questdata.ts';
import type { Catalogue } from '../wz/commodity.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Point {
  x: number;
  y: number;
}
export { permits, specials } from '../client/cashitems.ts';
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
  /** The client's portal type: 2 is a visible portal, 7 a scripted one, and so on. */
  Type?: number;
  /** The script a scripted portal runs, when the client names one. */
  Script?: string;
}
export interface MapInfo {
  /** Channel-specific overlays, separate from the immutable cache. */
  climbs?: import('../browser/messages.ts').Ladder[];
  additions?: import('./reactors.ts').ReactorSpawn[];
  music?: string;
  zones?: { x: number; y: number; x2: number; y2: number; kind: 'safe' | 'restricted' }[];
  FieldLimit?: number;
  IsUnableToChangeChannel?: boolean;
  IsScrollDisable?: boolean;
  IsUnableToShop?: boolean;
  /** Players may set up stalls here: the Free Market rooms. */
  IsPersonalShop?: boolean;
  HasShip?: boolean;
  TimeLimit?: number;
  ForcedReturnMapId?: number;
  DecreaseHp?: number;
  /** Worn, this item keeps the map from draining HP. */
  ProtectItem?: number;
  IsTown?: boolean;
  ReturnMapId?: number;
  Portals: Portal[];
  Npcs: Spawn[];
  SpawnPoints: Spawn[];
  /** Seats built into the map, such as benches. */
  Seats: { Position?: Coordinates }[];
  /** How many times more HP resting here gives back, as in a sauna. */
  RecoveryHp?: number;
  Footholds: { Id: number; Line: { Start: Coordinates; End: Coordinates }; DragForce?: number }[];
  /** The map's music, as Bgm00/FloralLife. */
  Bgm?: string;
  /** Rectangles party quests check players against, such as box tops. */
  Areas?: { X1: number; Y1: number; X2: number; Y2: number }[];
  /** Named rectangles, as the OX Quiz's `o` and `x` sides. */
  Zones?: Record<string, { X1: number; Y1: number; X2: number; Y2: number }>;
  /** A Monster Carnival battle field's rules. */
  Carnival?: CarnivalField;
  /**
   * Coconut Harvest's rules: hits to knock a coconut down, how many of the
   * coconuts fall, burst or stay stuck, the round's seconds and its extra time
   * on a draw, and every coconut by its object name.
   */
  /**
   * The Snowball event's rules from the map's snowBall node, as the map has
   * them: the two lanes (their y and start portal), the snowmen's x, the
   * balls' starting x and step range, and the damage, health and section numbers.
   */
  Snowball?: {
    Lanes: { Y: number; Portal: string }[];
    X: number;
    X0: number;
    XMin: number;
    XMax: number;
    Dx: number;
    Speed: number;
    DamageBall: number;
    DamageMan: number;
    DamageManCritical: number;
    Recovery: number;
    ManHp: number;
    ManWait: number;
    Sections: number[];
  };
  Coconut?: {
    Hits: number;
    Falling: number;
    Bombing: number;
    Stopped: number;
    Seconds: number;
    Extra: number;
    Nuts: { Name: string; X: number; Y: number }[];
  };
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
export interface MobSkill {
  PercentageLimitHp?: number;
  Duration?: number;
  Cooldown?: number;
  ParameterA?: number;
  ParameterB?: number;
  MpCost?: number;
  /** The chance, in percent, that it takes hold of each player in its area. */
  Chance?: number;
  Lt?: { X?: number; Y?: number };
  Rb?: { X?: number; Y?: number };
  SummonLimit?: number;
  Summons: number[];
}
/** One of a monster's attacks, from its Mob.img attackN/info. */
export interface MobAttack {
  Id: number;
  MpConsume?: number;
  PaDamage?: number;
  /** 0 a blow in front, 1 an area around a point, 2 a thrown ball, 3 and 4 wide areas. */
  Type?: number;
  ElemAttr?: string;
  RangeR?: number;
  RangeSp?: { X?: number; Y?: number };
  RangeLt?: { X?: number; Y?: number };
  RangeRb?: { X?: number; Y?: number };
  Magic?: boolean;
  /** A monster skill its blow passes on, such as stun or poison. */
  SkillId?: number;
  SkillLevel?: number;
  AttackAfter?: number;
  BulletSpeed?: number;
  IsBall?: boolean;
  /** Leaves the player with 1 HP and 1 MP. */
  IsDeadly?: boolean;
  MpBurn?: number;
  IsKnockback?: boolean;
}
export interface MobInfo {
  Level: number;
  MaxHealth: number;
  Mana?: number;
  Experience?: number;
  WeaponAttack?: number;
  DeathSummons?: number[];
  /** How it appears: 12 is a summoning that hatches into its death summons at once. */
  SummonType?: number;
  ElementAttribute?: string;
  Skills?: { MapleId: number; Level: number; Action?: number; EffectDelay?: number }[];
  Attacks?: Record<string, MobAttack>;
  MagicAttack?: number;
  MaxMana?: number;
  ManaRecovery?: number;
  /** Hurts players by touch. */
  IsBodyAttack?: boolean;
  /** Attacks players on sight, not only once hit. */
  IsFirstAttack?: boolean;
  BanMap?: number;
  /** Carnival points its killer's team earns, in the Monster Carnival. */
  CarnivalPoints?: number;
  /** Other monsters hurt it, as they do a guarded animal. */
  IsDamagedByMob?: boolean;
  /** Seconds between the items it drops by itself. */
  DropPeriod?: number;
  BanPortal?: string;
  HealthRecovery?: number;
  IsBoss?: boolean;
  /** A boss health bar's colours, for a boss whose bar the client shows above others. */
  HpBarForeColor?: number;
  HpBarBackColor?: number;
  IsNoFlip?: boolean;
  /** The least damage one blow must do to knock it back. */
  Pushed?: number;
  WeaponDefense?: number;
  MagicDefense?: number;
  Avoidability?: number;
  Accuracy?: number;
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
export type Bonus = (typeof bonuses)[number];
/** Something a pet can be told to do, for pets from one level to another. */
export interface PetCommand {
  Words: string[];
  From: number;
  To: number;
  /** The % chance it obeys, and the closeness that earns. */
  Chance: number;
  Inc: number;
  Done: { Act: string; Says: string[] }[];
  Refused: { Act: string; Says: string[] }[];
}
export type ItemInfo = Partial<Record<(typeof bonuses)[number], number>> & {
  MapleId: number;
  Meso?: number;
  /** Pets: fullness lost a minute while out. */
  PetHunger?: number;
  /** Pets: what they can be told to do. */
  PetCommands?: PetCommand[];
  /** Upgrade scrolls: the % chance they work, the % chance a failure destroys the gear, and what they add. */
  Scroll?: { Success: number; Cursed?: number; Gains: Partial<Record<Bonus, number>> };
  /** Chairs: the HP and MP ten seconds on one gives back. */
  Chair?: { Hp?: number; Mp?: number };
  /** Summoning sacks: each monster, and the % chance it comes. */
  Summons?: { MobId: number; Chance: number }[];
  /** Skill and mastery books: the skills served, master level granted, level needed and % chance. */
  Book?: { Skills: number[]; Master: number; Required: number; Success: number };
  /** Pet hats: the pets they fit. */
  PetsWorn?: number[];
  /** Pet skill pieces, such as the Meso Magnet: what they let the pet do. */
  PetSkills?: string[];
  /** Pet food: fullness it gives, and the pets that eat it. */
  PetFood?: number;
  /** A mount: 1 the Hog, 2 the Silver Mane, 3 the Red Draco. */
  Mount?: number;
  /** A saddle: the mounts it fits. */
  SaddleFor?: number[];
  /** Mount food: tiredness it takes away. */
  MountFood?: number;
  /** A catching item: the monster it takes, what it becomes, and its reach [left, top, right, bottom]. */
  Catch?: { Mob: number; Create: number; Box: [number, number, number, number] };
  /** Used as it is picked up, as the Monster Carnival's items are. */
  OnPickup?: boolean;
  /** Carnival points it gives. */
  CarnivalPoints?: number;
  /** The carnival curse it lays on the other team, by MCSkill index. */
  CarnivalCurse?: number;
  /** It works on the whole party. */
  Party?: boolean;
  PetFoodFor?: number[];
  /** For weather items, the art under Map/MapHelper.img/weather and how it drifts. */
  Weather?: string;
  WeatherFloat?: number;
  SalePrice?: number;
  MaxPerStack?: number;
  UpgradesAvailable?: number;
  RequiredFame?: number;
  IsOverall?: boolean;
  IsShield?: boolean;
  IsTwoHanded?: boolean;
  IsArrowForBow?: boolean;
  IsArrowForCrossbow?: boolean;
  AttackSpeed?: number;
  IsWeapon?: boolean;
  IsCash?: boolean;
  IsRechargeable?: boolean;
  IsArrow?: boolean;
  IsThrowingStar?: boolean;
  RequiredLevel?: number;
  /** Job families that may wear it, as bits: 1 warriors, 2 magicians, 4 bowmen, 8 thieves. */
  RequiredJob?: number;
  RequiredStrength?: number;
  RequiredDexterity?: number;
  RequiredIntelligence?: number;
  RequiredLuck?: number;
  CBuffTime?: number;
  /** The shape a potion turns its drinker into, while its buff lasts. */
  Morph?: number;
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
  Hp?: number;
  Mp?: number;
  Mastery?: number;
  CostItem?: number;
  ItemCount?: number;
  ParameterB?: number;
  Probability?: number;
  CostMp?: number;
  CostHp?: number;
  Damage?: number;
  MagicAttack?: number;
  HitCount?: number;
  CostBullet?: number;
  MobCount?: number;
  /** The area a skill reaches, relative to a caster facing left. */
  Lt?: { X: number; Y: number };
  /** Seconds before the skill can be used again. */
  Cooldown?: number;
  /** How far the skill reaches, in field units. */
  Range?: number;
  Rb?: { X: number; Y: number };
}
type Creation = Record<
  `${'Male' | 'Female'}${'Faces' | 'Hairs' | 'HairColors' | 'Skins' | 'Tops' | 'Bottoms' | 'Shoes' | 'Weapons'}`,
  number[]
> & { ForbiddenNames: string[] };

export function loadData(folder: string, { supplementMaps = true } = {}) {
  function read<T>(file: string): T {
    return JSON.parse(readFileSync(join(folder, file + '.cache'), 'utf8'));
  }
  function optional<T>(file: string): T | undefined {
    try {
      return read<T>(file);
    } catch {
      return undefined;
    }
  }
  function table<T>(file: string, entries = read<{ Data: Record<string, T> }>(file).Data) {
    return new Map(Object.entries(entries).map(([key, val]) => [Number(key), val]));
  }
  const mobSkills = read<{ Data: Record<string, Record<number, MobSkill>>; Carnival?: CarnivalTables }>(
    'MobSkills',
  );
  const skills = read<{
    Data: Record<string, Record<number, Skill>>;
    Masters?: Record<string, number>;
    Requirements?: Record<string, Record<number, number>>;
  }>('Skills');
  const creation = read<Creation>('CreationData');
  const items = table<ItemInfo>('Items');
  const names = read<{
    Items: Record<number, string>;
    Npcs: Record<number, string>;
    Mobs: Record<number, string>;
    Maps: Record<number, string>;
    Skills: Record<number, string>;
  }>('Strings');
  for (const id of [5000000, 5000001, 5000002])
    if (names.Items[id] && !items.has(id)) items.set(id, { MapleId: id, IsCash: true, MaxPerStack: 1 });
  const npcs = table<NpcInfo>('Npcs');
  // Luna's general store in Henesys also sells the minigame sets.
  const luna = npcs.get(1011100);
  if (luna)
    for (const [id, price] of [
      ...[4080000, 4080001, 4080002, 4080003, 4080004, 4080005].map((id) => [id, 25000] as const),
      [4080100, 15000] as const,
    ])
      if (items.has(id) && !luna.ShopItems.some((o) => o.MapleId === id))
        luna.ShopItems.push({ MapleId: id, Price: price });
  const maps = table<MapInfo>('Maps');
  const mobs = table<MobInfo>('Mobs');
  // Archive comparisons use the unmodified map table.
  if (supplementMaps) {
    restoreQuestNpcs(maps, npcs);
    addOutpost(maps, npcs, mobs, names.Maps);
  }
  return {
    mechanics: optional<Mechanics>('Mechanics'),
    styles:
      read<Record<'Skins' | 'MaleHairs' | 'FemaleHairs' | 'MaleFaces' | 'FemaleFaces', number[]>>(
        'AvailableStyles',
      ),
    looks: optional<{ Data: { Faces: number[]; Hairs: number[] } }>('Looks')?.Data ?? {
      Faces: [],
      Hairs: [],
    },
    maps,
    npcs,
    items,
    mobs,
    mobSkills: table('MobSkills', mobSkills.Data),
    carnival: mobSkills.Carnival ?? { Curses: [], Guardians: [] },
    skills: table('Skills', skills.Data),
    skillMasters: new Map(Object.entries(skills.Masters ?? {}).map(([k, v]) => [Number(k), v])),
    skillReqs: new Map(Object.entries(skills.Requirements ?? {}).map(([k, v]) => [Number(k), v])),
    creation,
    forbidden: new Set(creation.ForbiddenNames.map((x) => x.toLowerCase())),
    names,
    /** The client's Cash Shop catalogue and tabs, from Etc; empty for a client without them. */
    cashShop: optional<{ Data: Catalogue }>('CashShop')?.Data ?? { products: [], categories: [] },
    /** The client's quests, from Quest.wz; none for a client without them. */
    quests: translateQuests(
      new Map(
        Object.entries(optional<{ Data: Record<string, QuestData> }>('Quests')?.Data ?? {}).map(
          ([k, v]) => [Number(k), v],
        ),
      ),
    ),
  };
}
export type Data = ReturnType<typeof loadData>;

export interface CarnivalSpot {
  X: number;
  Y: number;
  Foothold?: number;
  /** Which team's side, on a divided field. */
  Team?: number;
}
export interface CarnivalField {
  /** The monsters a team may send, with their cost in carnival points. */
  Mobs: { Id: number; Cost: number; Respawn: number }[];
  MobSpots: CarnivalSpot[];
  /** How many monsters each team may send. */
  MobMax?: number;
  /** The curses on offer, as indexes into the carnival's curse table. */
  Curses: number[];
  /** The guardians on offer, as indexes into the guardian table. */
  Guardians: number[];
  GuardianSpots: CarnivalSpot[];
  GuardianMax?: number;
  Divided?: boolean;
  /** Carnival points lost on dying. */
  DeathCost?: number;
  /** Seconds a match lasts, and the extra time a draw adds. */
  Seconds?: number;
  Extra?: number;
  /** Seconds the result shows before the teams leave. */
  Finish?: number;
  WinMap?: number;
  LoseMap?: number;
  ReactorRed?: number;
  ReactorBlue?: number;
  /** Points differences that change the drop odds, and how much. */
  Gaps: number[];
  Climax?: number;
  Odds: Record<string, number>[];
}
export interface CarnivalSkill {
  Skill?: number;
  Level?: number;
  Cost: number;
  /** 1 one player, 2 the whole team. */
  Target?: number;
  Name?: string;
  Description?: string;
}
export interface CarnivalTables {
  Curses: CarnivalSkill[];
  Guardians: CarnivalSkill[];
}
