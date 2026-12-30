// Build the server's game data straight from a client: maps with their portals,
// footholds, seats and life; monsters; items and equipment; NPCs; skills; monster
// skills; and every name. It reads the single Data.wz of v40 and the split files
// of later clients such as GMS v55 alike, so a newer client brings its content
// with it. What the client never held (shops, storage fees, drop tables, quizzes,
// character creation) is carried over from an existing data folder.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isCanvas, isProps, isVector, type Props, type Value, type WzSource } from './archive.ts';
import { collectMechanics, type Mechanics } from './mechanics.ts';
import { readQuests } from './quests.ts';
import { readCatalogue } from './commodity.ts';

type Json = Record<string, unknown>;
const props = (v: Value | undefined): Props => (isProps(v) ? v : isCanvas(v) ? v.children : new Map());
/** A number from a property that may be stored as an int, float or string. */
function num(p: Props, key: string): number | undefined {
  const v = p.get(key);
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
  return undefined;
}
const flag = (p: Props, key: string) => (num(p, key) ?? 0) !== 0;
const text = (p: Props, key: string) => {
  const v = p.get(key);
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : undefined;
};
/** Drop unset fields, and false and empty values the server treats as absent. */
function clean<T extends Json>(o: T): T {
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (v === undefined || v === false || v === 0) delete o[k];
  }
  return o;
}
const xy = (x?: number, y?: number) => clean({ X: x || undefined, Y: y || undefined }) as Json;
/** A position, left out when it is the origin as the shipped data does. */
const at = (x?: number, y?: number) => (x || y ? xy(x, y) : undefined);
/** Numbered children in numeric order. */
const numbered = (p: Props) =>
  [...p]
    .filter(([k]) => /^\d+$/.test(k))
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([, v]) => props(v));
/** Numbered children with their numbers, in the order the client stores them. */
const stored = (p: Props) =>
  [...p].filter(([k]) => /^\d+$/.test(k)).map(([k, v]) => [Number(k), props(v)] as const);
/** A point, or undefined when it is the origin. */
const point = (v: Value | undefined) => {
  if (!isVector(v) || (!v.x && !v.y)) return undefined;
  return xy(v.x, v.y);
};
const idOf = (image: string) => Number.parseInt(image.replace('.img', ''), 10);

export interface Extracted {
  Maps: Json;
  Mobs: Json;
  Items: Json;
  Npcs: Json;
  Skills: Json;
  MobSkills: Json;
  Strings: Json;
  Looks: Json;
  Quests: Json;
  CashShop: Json;
}

// ---- Names ----
function strings(a: WzSource) {
  const out = {
    Items: {} as Record<number, string>,
    Npcs: {} as Record<number, string>,
    Mobs: {} as Record<number, string>,
    Maps: {} as Record<number, string>,
    Skills: {} as Record<number, string>,
  };
  const named = (into: Record<number, string>, p: Props) => {
    for (const [k, v] of p) {
      const name = text(props(v), 'name');
      if (/^\d+$/.test(k) && name !== undefined) into[Number(k)] = name;
    }
  };
  // Items: v40 keeps them all in Item.img; later clients split them by kind.
  const item = a.image('String/Item.img');
  const sources: Props[] = [];
  if (item) for (const v of item.values()) sources.push(props(v));
  for (const file of ['Consume', 'Ins', 'Cash', 'Pet']) {
    const img = a.image(`String/${file}.img`);
    if (img) sources.push(img);
  }
  const etc = a.image('String/Etc.img');
  if (etc) sources.push(props(etc.get('Etc')).size ? props(etc.get('Etc')) : etc);
  const eqp = a.image('String/Eqp.img');
  if (eqp) sources.push(props(eqp.get('Eqp')));
  for (const s of sources) {
    named(out.Items, s);
    // Equipment is grouped one level deeper, by slot.
    for (const v of s.values()) {
      const inner = props(v);
      if (!text(inner, 'name')) named(out.Items, inner);
    }
  }
  const pet = a.image('String/Pet.img');
  if (pet) named(out.Items, pet);
  for (const [file, into] of [
    ['Npc', out.Npcs],
    ['Mob', out.Mobs],
    ['Skill', out.Skills],
  ] as const) {
    const img = a.image(`String/${file}.img`);
    if (img) named(into, img);
  }
  const maps = a.image('String/Map.img');
  if (maps)
    for (const region of maps.values())
      for (const [k, v] of props(region)) {
        const p = props(v);
        const street = text(p, 'streetName') ?? '',
          name = text(p, 'mapName') ?? '';
        if (/^\d+$/.test(k))
          out.Maps[Number(k)] = street && name ? `${street} - ${name}` : street || name;
      }
  return out;
}

// ---- Maps ----
function map(id: number, img: Props): Json {
  const info = props(img.get('info'));
  const footholds: Json[] = [];
  for (const layer of props(img.get('foothold')).values())
    for (const group of props(layer).values())
      for (const [fid, f] of props(group)) {
        const p = props(f);
        footholds.push({
          Id: Number(fid),
          Line: { Start: xy(num(p, 'x1'), num(p, 'y1')), End: xy(num(p, 'x2'), num(p, 'y2')) },
          DragForce: num(p, 'force') || undefined,
        });
      }
  const portals = stored(props(img.get('portal'))).map(([i, p]) =>
    clean({
      Id: i,
      Label: text(p, 'pn') ?? '',
      DestinationMapId: num(p, 'tm') ?? 999999999,
      DestinationLabel: text(p, 'tn') ?? '',
      Position: at(num(p, 'x'), num(p, 'y')),
      Type: num(p, 'pt') || undefined,
      Script: text(p, 'script') || undefined,
    }),
  );
  const npcs: Json[] = [];
  const spawns: Json[] = [];
  for (const [, p] of stored(props(img.get('life')))) {
    const type = text(p, 'type');
    const life = clean({
      MapleId: Number(text(p, 'id') ?? 0),
      Foothold: num(p, 'fh') || undefined,
      FacesLeft: flag(p, 'f') || undefined,
      MinimumClickX: num(p, 'rx0') || undefined,
      MaximumClickX: num(p, 'rx1') || undefined,
      Type: type === 'm' ? 1 : undefined,
      RespawnTime: num(p, 'mobTime'),
      Position: at(num(p, 'x'), num(p, 'y')),
    });
    if (flag(p, 'hide')) continue;
    if (type === 'n') npcs.push(life);
    else if (type === 'm') spawns.push(life);
  }
  const seats = [...props(img.get('seat'))]
    .filter(([k]) => /^\d+$/.test(k))
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([k, v]) =>
      clean({ Id: Number(k) || undefined, Position: isVector(v) ? at(v.x, v.y) : undefined }),
    );
  // Named rectangles party quests check players against, such as box tops.
  const areas = [...props(img.get('area'))]
    .filter(([k]) => /^\d+$/.test(k))
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([, v]) => {
      const r = props(v);
      return {
        X1: num(r, 'x1') ?? 0,
        Y1: num(r, 'y1') ?? 0,
        X2: num(r, 'x2') ?? 0,
        Y2: num(r, 'y2') ?? 0,
      };
    });
  // Named ones too, as the OX Quiz's O and X sides.
  const zones = Object.fromEntries(
    [...props(img.get('area'))]
      .filter(([k]) => !/^\d+$/.test(k))
      .map(([k, v]) => {
        const r = props(v);
        return [
          k,
          { X1: num(r, 'x1') ?? 0, Y1: num(r, 'y1') ?? 0, X2: num(r, 'x2') ?? 0, Y2: num(r, 'y2') ?? 0 },
        ];
      }),
  );
  return clean({
    MapleId: id,
    ReturnMapId: num(info, 'returnMap') ?? 999999999,
    ForcedReturnMapId: num(info, 'forcedReturn') ?? 999999999,
    SpawnRate: num(info, 'mobRate'),
    IsTown: flag(info, 'town'),
    FieldLimit: num(info, 'fieldLimit') || undefined,
    FieldType: num(info, 'fieldType') || undefined,
    VrLeft: num(info, 'VRLeft'),
    VrTop: num(info, 'VRTop'),
    VrRight: num(info, 'VRRight'),
    VrBottom: num(info, 'VRBottom'),
    TimeLimit: num(info, 'timeLimit') || undefined,
    DecreaseHp: num(info, 'decHP') || undefined,
    ProtectItem: num(info, 'protectItem') || undefined,
    RecoveryHp: num(info, 'recovery') || undefined,
    IsPersonalShop: flag(info, 'personalShop'),
    IsEverlastDrops: flag(info, 'everlast'),
    HasClock: img.has('clock'),
    HasShip: img.has('shipObj'),
    IsUnableToShop: flag(info, 'bUnableToShop'),
    IsUnableToChangeChannel: flag(info, 'bUnableToChangeChannel'),
    IsScrollDisable: flag(info, 'scrollDisable') || undefined,
    Bgm: text(info, 'bgm') || undefined,
    OnFirstUserEnter: text(info, 'onFirstUserEnter') || undefined,
    OnUserEnter: text(info, 'onUserEnter') || undefined,
    Footholds: footholds,
    Portals: portals,
    Seats: seats,
    SpawnPoints: spawns,
    Npcs: npcs,
    Areas: areas.length ? areas : undefined,
    Zones: Object.keys(zones).length ? zones : undefined,
    Carnival: carnival(props(img.get('monsterCarnival'))),
    Coconut: coconut(img),
    Snowball: snowball(props(img.get('snowBall'))),
  });
}

/** The Snowball event's rules: its two lanes, the snowballs' and snowmen's numbers, and the warning sections. */
function snowball(s: Props): Json | undefined {
  if (!s.size) return undefined;
  const lanes = ['0', '1'].map((k) => {
    const lane = props(s.get(k));
    return { Y: num(lane, 'y') ?? 0, Portal: text(lane, 'portal') ?? '' };
  });
  return {
    Lanes: lanes,
    X: num(s, 'x') ?? 0,
    X0: num(s, 'x0') ?? 0,
    XMin: num(s, 'xMin') ?? 0,
    XMax: num(s, 'xMax') ?? 0,
    Dx: num(s, 'dx') ?? 1,
    Speed: num(s, 'speed') ?? 0,
    DamageBall: num(s, 'damageSnowBall') ?? 0,
    DamageMan: num(s, 'damageSnowMan0') ?? 0,
    DamageManCritical: num(s, 'damageSnowMan1') ?? 0,
    Recovery: num(s, 'recoveryAmount') ?? 0,
    ManHp: num(s, 'snowManHP') ?? 0,
    ManWait: num(s, 'snowManWait') ?? 0,
    Sections: [num(s, 'section1') ?? 0, num(s, 'section2') ?? 0, num(s, 'section3') ?? 0],
  };
}

/** Coconut Harvest's rules, and every coconut the map's objects name, from its coconut node. */
function coconut(img: Props): Json | undefined {
  const rules = props(img.get('coconut'));
  if (!rules.size) return undefined;
  const nuts: Json[] = [];
  for (let layer = 0; layer < 8; layer++)
    for (const v of props(props(img.get(String(layer))).get('obj')).values()) {
      const o = props(v);
      const name = String(o.get('name') ?? '');
      if (text(o, 'l1') === 'coconut' && name)
        nuts.push({ Name: name, X: num(o, 'x') ?? 0, Y: num(o, 'y') ?? 0 });
    }
  return {
    Hits: num(rules, 'countHit') ?? 5,
    Falling: num(rules, 'countFalling') ?? 0,
    Bombing: num(rules, 'countBombing') ?? 0,
    Stopped: num(rules, 'countStopped') ?? 0,
    Seconds: num(rules, 'timeDefault') ?? 300,
    Extra: num(rules, 'timeExpand') ?? 120,
    Nuts: nuts,
  };
}

/** A Monster Carnival battle field's rules, from its map's monsterCarnival node. */
function carnival(mc: Props): Json | undefined {
  if (!mc.size) return undefined;
  const spots = (node: Props) =>
    numbered(node).map((s) =>
      clean({ X: num(s, 'x') ?? 0, Y: num(s, 'y') ?? 0, Foothold: num(s, 'fh'), Team: num(s, 'team') }),
    );
  const list = (node: Props) =>
    [...node]
      .filter(([k]) => /^\d+$/.test(k))
      .sort(([x], [y]) => Number(x) - Number(y))
      .map(([, v]) => Number(v));
  const reward = props(mc.get('reward'));
  return clean({
    Mobs: numbered(props(mc.get('mob'))).map((m) => ({
      Id: num(m, 'id') ?? 0,
      Cost: num(m, 'spendCP') ?? 0,
      Respawn: num(m, 'mobTime') ?? 0,
    })),
    MobSpots: spots(props(mc.get('mobGenPos'))),
    MobMax: num(mc, 'mobGenMax'),
    Curses: list(props(mc.get('skill'))),
    Guardians: list(props(mc.get('guardian'))),
    GuardianSpots: spots(props(mc.get('guardianGenPos'))),
    GuardianMax: num(mc, 'guardianGenMax'),
    Divided: flag(mc, 'mapDivided') || undefined,
    DeathCost: num(mc, 'deathCP'),
    Seconds: num(mc, 'timeDefault'),
    Extra: num(mc, 'timeExpand'),
    Finish: num(mc, 'timeFinish'),
    WinMap: num(mc, 'rewardMapWin'),
    LoseMap: num(mc, 'rewardMapLose'),
    ReactorRed: num(mc, 'reactorRed'),
    ReactorBlue: num(mc, 'reactorBlue'),
    Gaps: list(props(reward.get('cpDiff'))),
    Climax: num(reward, 'climax'),
    Odds: numbered(props(reward.get('probChange'))).map((o) =>
      Object.fromEntries([...o].map(([k, v]) => [k, Number(v)])),
    ),
  });
}

// ---- Monsters ----
function mob(id: number, img: Props, linked?: Props): Json {
  const info = props(img.get('info'));
  const skills = numbered(props(info.get('skill'))).map((s) =>
    clean({
      MapleId: num(s, 'skill') ?? 0,
      Level: num(s, 'level') ?? 1,
      Action: num(s, 'action'),
      EffectDelay: num(s, 'effectAfter'),
    }),
  );
  const attacks: Json = {};
  for (const [name, v] of linked ?? img) {
    const m = /^attack(\d+)$/.exec(name);
    if (!m) continue;
    const a = props(props(v).get('info'));
    const range = props(a.get('range'));
    attacks[m[1]!] = clean({
      Id: Number(m[1]),
      MpConsume: num(a, 'conMP'),
      PaDamage: num(a, 'PADamage'),
      Type: num(a, 'type'),
      ElemAttr: text(a, 'elemAttr'),
      RangeR: num(range, 'r'),
      RangeSp: point(range.get('sp')),
      RangeLt: point(range.get('lt')),
      RangeRb: point(range.get('rb')),
      Magic: flag(a, 'magic'),
      // One v55 monster spells it 'desease'.
      SkillId: num(a, 'disease') ?? num(a, 'desease'),
      SkillLevel: (num(a, 'disease') ?? num(a, 'desease')) ? num(a, 'level') : undefined,
      // When the blow lands after the attack starts, and how fast its ball flies.
      AttackAfter: num(a, 'attackAfter'),
      BulletSpeed: num(a, 'bulletSpeed'),
      IsBall: a.has('ball') || undefined,
      IsDeadly: flag(a, 'deadlyAttack') || undefined,
      MpBurn: num(a, 'mpBurn'),
      IsKnockback: flag(a, 'knockback') || undefined,
    });
  }
  const banMap = props(props(props(info.get('ban')).get('banMap')).get('0'));
  const carnivalPoints = num(info, 'getCP');
  const revive = [...props(info.get('revive'))]
    .filter(([k]) => /^\d+$/.test(k))
    .sort(([x], [y]) => Number(x) - Number(y))
    .map(([, v]) => v);
  return clean({
    Attacks: attacks,
    MapleId: id,
    Loots: [],
    Skills: skills,
    Buffs: [],
    DeathSummons: revive.filter((v): v is number => typeof v === 'number'),
    Level: num(info, 'level') ?? 1,
    Health: num(info, 'maxHP') ?? 1,
    Mana: num(info, 'maxMP') || undefined,
    MaxHealth: num(info, 'maxHP') ?? 1,
    MaxMana: num(info, 'maxMP') || undefined,
    Experience: num(info, 'exp') || undefined,
    SummonType: num(info, 'summonType'),
    Traction: num(info, 'fs'),
    WeaponAttack: num(info, 'PADamage') || undefined,
    WeaponDefense: num(info, 'PDDamage') || undefined,
    MagicAttack: num(info, 'MADamage') || undefined,
    MagicDefense: num(info, 'MDDamage') || undefined,
    Accuracy: num(info, 'acc') || undefined,
    Avoidability: num(info, 'eva') || undefined,
    Speed: num(info, 'speed') ?? num(info, 'flySpeed'),
    ElementAttribute: text(info, 'elemAttr') || undefined,
    HealthRecovery: num(info, 'hpRecovery') || undefined,
    ManaRecovery: num(info, 'mpRecovery') || undefined,
    Link: num(info, 'link') || undefined,
    IsBodyAttack: flag(info, 'bodyAttack'),
    IsPushed: flag(info, 'pushed'),
    // The least damage one blow must do to knock the monster back.
    Pushed: num(info, 'pushed'),
    IsUndead: flag(info, 'undead'),
    IsFlies: img.has('fly') || info.has('flySpeed'),
    IsFirstAttack: flag(info, 'firstAttack'),
    // Banish sends players here.
    BanMap: num(banMap, 'field'),
    CarnivalPoints: carnivalPoints,
    // Hurt by other monsters, and dropping its item every so many seconds, as a guarded animal is.
    IsDamagedByMob: flag(info, 'damagedByMob') || undefined,
    DropPeriod: num(info, 'dropItemPeriod'),
    BanPortal: text(banMap, 'portal') || undefined,
    IsSelfDestruction: info.has('selfDestruction'),
    IsBoss: flag(info, 'boss'),
    IsNoRegen: flag(info, 'noregen'),
    IsNoFlip: flag(info, 'noFlip'),
    IsPublicReward: flag(info, 'publicReward'),
    IsInvincible: flag(info, 'invincible'),
    HpBarForeColor: num(info, 'hpTagColor') || undefined,
    HpBarBackColor: num(info, 'hpTagBgcolor') || undefined,
  });
}

// ---- Items ----
const equipStats: [string, string][] = [
  ['incSTR', 'Strength'],
  ['incDEX', 'Dexterity'],
  ['incINT', 'Intelligence'],
  ['incLUK', 'Luck'],
  ['incMHP', 'Health'],
  ['incMMP', 'Mana'],
  ['incPAD', 'WeaponAttack'],
  ['incMAD', 'MagicAttack'],
  ['incPDD', 'WeaponDefense'],
  ['incMDD', 'MagicDefense'],
  ['incACC', 'Accuracy'],
  ['incEVA', 'Avoidability'],
  ['incSpeed', 'Speed'],
  ['incJump', 'Jump'],
];
const consumeStats: [string, string][] = [
  ['hp', 'CHealth'],
  ['mp', 'CMana'],
  ['hpR', 'CHealthPercentage'],
  ['mpR', 'CManaPercentage'],
  ['time', 'CBuffTime'],
  ['pad', 'CWeaponAttack'],
  ['mad', 'CMagicAttack'],
  ['pdd', 'CWeaponDefense'],
  ['acc', 'CAccuracy'],
  ['eva', 'CAvoidability'],
  ['speed', 'CSpeed'],
  ['moveTo', 'CMoveTo'],
  ['morph', 'Morph'],
];
function equip(id: number, info: Props): Json {
  const kind = Math.floor(id / 10000);
  const weapon = kind >= 130 && kind < 150;
  const out: Json = {
    MapleId: id,
    SalePrice: num(info, 'price'),
    UpgradesAvailable: num(info, 'tuc') || undefined,
    RequiredLevel: num(info, 'reqLevel') || undefined,
    RequiredStrength: num(info, 'reqSTR') || undefined,
    RequiredDexterity: num(info, 'reqDEX') || undefined,
    RequiredIntelligence: num(info, 'reqINT') || undefined,
    RequiredLuck: num(info, 'reqLUK') || undefined,
    RequiredFame: num(info, 'reqPOP') || undefined,
    // Which job families may wear it: 1 warriors, 2 magicians, 4 bowmen, 8 thieves; none for everyone.
    RequiredJob: num(info, 'reqJob') || undefined,
    AttackSpeed: num(info, 'attackSpeed'),
    MaxPerStack: 1,
    Summons: [],
    IsCash: flag(info, 'cash'),
    IsWeapon: weapon,
    // Two-handed weapons, and the bows, crossbows and claws that take both hands too.
    IsTwoHanded: kind >= 140 && kind < 150,
    IsShield: kind === 109,
    IsOverall: kind === 105,
  };
  for (const [from, to] of equipStats) out[to] = num(info, from) || undefined;
  return clean(out);
}
/** The equipment stats an item adds, by the names the game uses. */
function gains(info: Props) {
  const out: Record<string, number> = {};
  for (const [from, to] of equipStats) {
    const n = num(info, from);
    if (n) out[to] = n;
  }
  return out;
}
/**
 * What a pet can be told to do: the words that ask for it, the pet levels that
 * know it, its chance and the closeness it earns, and how the pet answers.
 */
function petCommands(node: Props, words: Props) {
  return numbered(node).flatMap((c) => {
    const said = text(words, text(c, 'command') ?? '');
    if (!said) return [];
    const answers = (key: string) =>
      numbered(props(c.get(key))).map((a) => ({
        Act: text(a, 'act') ?? 'stand0',
        Says: [...a].filter(([k]) => /^\d+$/.test(k)).flatMap(([, v]) => text(words, String(v)) ?? []),
      }));
    return [
      {
        Words: said.split('|').map((w) => w.trim()),
        From: num(c, 'l0') ?? 1,
        To: num(c, 'l1') ?? 30,
        Chance: num(c, 'prob') ?? 0,
        Inc: num(c, 'inc') ?? 0,
        Done: answers('success'),
        Refused: answers('fail'),
      },
    ];
  });
}
function item(id: number, node: Props): Json {
  const info = props(node.get('info')),
    spec = props(node.get('spec'));
  const kind = Math.floor(id / 10000);
  const out: Json = {
    MapleId: id,
    SalePrice: num(info, 'price'),
    MaxPerStack: num(info, 'slotMax') ?? (Math.floor(id / 1000000) === 5 ? 1 : 100),
    Summons: numbered(props(node.get('mob'))).map((m) => ({
      MobId: num(m, 'id'),
      Chance: num(m, 'prob'),
    })),
    IsCash: flag(info, 'cash'),
    RequiredLevel: num(info, 'reqLevel') || undefined,
    Meso: num(info, 'meso') || undefined,
    IsConsumable: kind >= 200 && kind <= 203,
    IsRechargeable: kind === 207 || kind === 233 || undefined,
    IsThrowingStar: kind === 207 || undefined,
    IsArrow: kind === 206 || undefined,
    IsArrowForBow: (kind === 206 && id < 2061000) || undefined,
    IsArrowForCrossbow: (kind === 206 && id >= 2061000) || undefined,
    IsTownScroll: kind === 203 || undefined,
  };
  // Weather items name the art that falls over the map and how it drifts.
  const weather = text(info, 'path')?.match(/MapHelper\.img\/weather\/(\w+)$/)?.[1];
  if (weather) {
    out.Weather = weather;
    out.WeatherFloat = num(info, 'floatType') || undefined;
  }
  // Skill and mastery books: the skills they serve, the master level they
  // grant, the level the skill must have reached, and the chance they work.
  if (kind === 228 || kind === 229) {
    const skills = [...props(info.get('skill')).values()].map(Number).filter(Boolean);
    if (skills.length)
      out.Book = {
        Skills: skills,
        Master: num(info, 'masterLevel') ?? 0,
        Required: num(info, 'reqSkillLevel') ?? 0,
        Success: num(info, 'success') ?? 100,
      };
  }
  // Upgrade scrolls: the chance they work, the chance a failure destroys the
  // equipment, and what they add.
  if (kind === 204)
    out.Scroll = clean({
      Success: num(info, 'success') ?? 100,
      Cursed: num(info, 'cursed') || undefined,
      Gains: gains(info),
    });
  // Chairs: what ten seconds on one gives back.
  if (kind === 301)
    out.Chair = clean({
      Hp: num(info, 'recoveryHP') || undefined,
      Mp: num(info, 'recoveryMP') || undefined,
    });
  // Mount food: how much tiredness it takes away.
  if (kind === 226) out.MountFood = -(num(spec, 'incFatigue') ?? 0) || undefined;
  // A catching item: the monster it takes, the item it turns into, and its reach.
  if (num(info, 'mob') && kind === 227)
    out.Catch = {
      Mob: num(info, 'mob'),
      Create: num(info, 'create') ?? 0,
      Box: [
        num(info, 'left') ?? -100,
        num(info, 'top') ?? -100,
        num(info, 'right') ?? 100,
        num(info, 'bottom') ?? 50,
      ],
    };
  // Monster Carnival items, used as they are picked up: carnival points, a
  // curse on the other team (its MCSkill index), or a cure for one's party.
  if (flag(spec, 'consumeOnPickup')) {
    out.OnPickup = true;
    out.CarnivalPoints = num(spec, 'cp') || undefined;
    out.CarnivalCurse = num(spec, 'nuffSkill') ?? undefined;
    out.Party = flag(spec, 'party') || undefined;
  }
  // Pet food: how much it fills, and which pets eat it.
  if (kind === 212) {
    out.PetFood = num(spec, 'inc');
    const pets = [...spec.entries()].filter(([k]) => /^\d+$/.test(k)).map(([, v]) => Number(v));
    if (pets.length) out.PetFoodFor = pets;
  }
  for (const [from, to] of consumeStats) out[to] = num(spec, from) ?? undefined;
  if (out.CMoveTo === undefined && kind === 203) out.CMoveTo = num(spec, 'moveTo');
  // The ailments a potion cures, as the server's bit flags.
  const cures = [
    ['poison', 1],
    ['weakness', 2],
    ['seal', 4],
    ['darkness', 8],
    ['curse', 16],
  ] as const;
  out.Cures = cures.reduce((n, [c, bit]) => (flag(spec, c) ? n | bit : n), 0);
  if (!(out.Summons as unknown[]).length) out.Summons = [];
  return clean(out);
}
const petSkills = [
  'pickupMeso',
  'pickupItem',
  'consumeHP',
  'consumeMP',
  'sweepForDrop',
  'longRange',
  'pickupOthers',
] as const;
function items(a: WzSource) {
  const out: Record<number, Json> = {};
  // Equipment lives under Character, one image per piece.
  for (const dir of a.list('Character')?.dirs ?? []) {
    if (['Afterimage', 'Face', 'Hair'].includes(dir)) continue;
    for (const image of a.list('Character/' + dir)?.images ?? []) {
      const id = idOf(image);
      const info = props(a.get(`Character/${dir}/${image}/info`));
      if (id < 1000000) continue;
      out[id] = equip(id, info);
      // A mount names which of the three it is; a saddle lists the mounts it fits.
      if (dir === 'TamingMob') {
        const fits = [...(a.image(`Character/${dir}/${image}`) ?? [])]
          .map(([k]) => k)
          .filter((k) => /^\d+$/.test(k))
          .map(Number);
        out[id] = clean({
          ...out[id],
          Mount: num(info, 'tamingMob') || undefined,
          SaddleFor: fits.length ? fits : undefined,
        });
      }
      // Pet equipment: a hat names the pets it fits; the 181 pieces are the
      // pet's own skills, such as picking up mesos.
      if (dir === 'PetEquip') {
        const pets = [...(a.image(`Character/${dir}/${image}`) ?? [])]
          .map(([k]) => k)
          .filter((k) => /^\d+$/.test(k))
          .map(Number);
        const skills = petSkills.filter((k) => flag(info, k));
        out[id] = clean({
          ...out[id],
          PetsWorn: pets.length ? pets : undefined,
          PetSkills: skills.length ? skills : undefined,
        });
      }
    }
  }
  // Use, set-up, etc and cash items share images of a hundred or so each.
  for (const dir of a.list('Item')?.dirs ?? []) {
    if (dir === 'Pet') continue;
    for (const image of a.list('Item/' + dir)?.images ?? []) {
      const img = a.image(`Item/${dir}/${image}`);
      if (!img) continue;
      for (const [k, v] of img) if (/^\d+$/.test(k)) out[Number(k)] = item(Number(k), props(v));
    }
  }
  for (const image of a.list('Item/Pet')?.images ?? []) {
    const id = idOf(image);
    const info = props(a.get(`Item/Pet/${image}/info`));
    const commands = petCommands(
      props(a.get(`Item/Pet/${image}/interact`)),
      props(a.get(`String/Pet.img/${id}`)),
    );
    out[id] = clean({
      MapleId: id,
      IsCash: true,
      MaxPerStack: 1,
      Summons: [],
      SalePrice: num(info, 'price'),
      // Fullness lost a minute while out.
      PetHunger: num(info, 'hungry'),
      PetCommands: commands.length ? commands : undefined,
    });
  }
  return out;
}

// ---- Skills ----
const skillStats: [string, string][] = [
  ['hp', 'Hp'],
  ['mp', 'Mp'],
  ['x', 'ParameterA'],
  ['y', 'ParameterB'],
  ['z', 'ParameterC'],
  ['time', 'BuffTime'],
  ['mpCon', 'CostMp'],
  ['hpCon', 'CostHp'],
  ['pdd', 'WeaponDefense'],
  ['mdd', 'MagicDefense'],
  ['pad', 'WeaponAttack'],
  ['mad', 'MagicAttack'],
  ['damage', 'Damage'],
  ['mobCount', 'MobCount'],
  ['range', 'Range'],
  ['mastery', 'Mastery'],
  ['prop', 'Probability'],
  ['attackCount', 'HitCount'],
  ['acc', 'Accuracy'],
  ['eva', 'Avoidability'],
  ['itemCon', 'CostItem'],
  ['itemConNo', 'ItemCount'],
  ['bulletConsume', 'CostBullet'],
  ['bulletCount', 'CostBullet'],
  ['speed', 'Speed'],
  ['jump', 'Jump'],
  ['moneyCon', 'CostMeso'],
  ['cooltime', 'Cooldown'],
];
/** Each skill's prerequisites from its req node: skill id to the level it needs. */
function skillRequirements(a: WzSource) {
  const out: Record<number, Record<number, number>> = {};
  for (const image of a.list('Skill')?.images ?? []) {
    if (!/^\d+\.img$/.test(image)) continue;
    for (const [k, v] of props(a.image('Skill/' + image)?.get('skill'))) {
      const req = props(props(v).get('req'));
      if (!req?.size) continue;
      const need: Record<number, number> = {};
      for (const [id, level] of req) if (Number(level) > 0) need[Number(id)] = Number(level);
      if (Object.keys(need).length) out[Number(k)] = need;
    }
  }
  return out;
}
/**
 * Fourth-job skills that start capped: a master level the job begins with, or
 * 0 for ones a skill book must teach first. Others go to their last level.
 */
function skillMasters(a: WzSource) {
  const out: Record<number, number> = {};
  for (const image of a.list('Skill')?.images ?? []) {
    if (!/^\d+\.img$/.test(image)) continue;
    for (const [k, v] of props(a.image('Skill/' + image)?.get('skill'))) {
      const s = props(v);
      if (flag(s, 'invisible')) out[Number(k)] = 0;
      else if (num(s, 'masterLevel')) out[Number(k)] = num(s, 'masterLevel')!;
    }
  }
  return out;
}
function skills(a: WzSource) {
  const out: Record<number, Json> = {};
  for (const image of a.list('Skill')?.images ?? []) {
    if (!/^\d+\.img$/.test(image)) continue;
    const img = a.image('Skill/' + image);
    for (const [k, v] of props(img?.get('skill'))) {
      const id = Number(k);
      const levels: Json = {};
      for (const [lv, l] of props(props(v).get('level'))) {
        const p = props(l);
        const row: Json = { MapleId: id, Level: Number(lv) };
        for (const [from, to] of skillStats) row[to] ??= num(p, from) || undefined;
        const lt = p.get('lt'),
          rb = p.get('rb');
        if (isVector(lt)) row.Lt = xy(lt.x, lt.y);
        if (isVector(rb)) row.Rb = xy(rb.x, rb.y);
        levels[lv] = clean(row);
      }
      if (Object.keys(levels).length) out[id] = levels;
    }
  }
  return out;
}
/** The Monster Carnival's curses and guardians, each a monster skill at a cost in carnival points. */
function carnivalTables(a: WzSource) {
  const table = (path: string) =>
    numbered(props(a.image(path))).map((s) =>
      clean({
        Skill: num(s, 'mobSkillID'),
        Level: num(s, 'level'),
        Cost: num(s, 'spendCP') ?? 0,
        // 1 one player, 2 the whole team.
        Target: num(s, 'target'),
        Name: text(s, 'name')?.trim(),
        Description: text(s, 'desc')?.trim(),
      }),
    );
  return { Curses: table('Skill/MCSkill.img'), Guardians: table('Skill/MCGuardian.img') };
}
function mobSkills(a: WzSource) {
  const out: Record<number, Json> = {};
  for (const [k, v] of a.image('Skill/MobSkill.img') ?? []) {
    const levels: Json = {};
    for (const [lv, l] of props(props(v).get('level'))) {
      const p = props(l);
      const summons = [...p]
        .filter(([key, value]) => /^\d+$/.test(key) && typeof value === 'number')
        .map(([, value]) => value as number);
      levels[lv] = clean({
        Summons: summons,
        Duration: num(p, 'time'),
        MpCost: num(p, 'mpCon'),
        ParameterA: num(p, 'x'),
        ParameterB: num(p, 'y'),
        Cooldown: num(p, 'interval'),
        PercentageLimitHp: num(p, 'hp'),
        Chance: num(p, 'prop'),
        SummonEffect: num(p, 'summonEffect'),
        SummonLimit: num(p, 'limit'),
        Lt: isVector(p.get('lt'))
          ? xy((p.get('lt') as { x: number }).x, (p.get('lt') as { y: number }).y)
          : undefined,
        Rb: isVector(p.get('rb'))
          ? xy((p.get('rb') as { x: number }).x, (p.get('rb') as { y: number }).y)
          : undefined,
      });
    }
    if (Object.keys(levels).length) out[Number(k)] = levels;
  }
  return out;
}

// ---- Faces and hair the client can draw, for salons ----
function looks(a: WzSource) {
  const ids = (folder: string) =>
    (a.list(folder)?.images ?? [])
      .map(idOf)
      .filter(Number.isFinite)
      .sort((x, y) => x - y);
  return { Faces: ids('Character/Face'), Hairs: ids('Character/Hair') };
}

// ---- NPCs ----
function npcs(a: WzSource, base: Record<string, Json>) {
  const out: Record<number, Json> = {};
  for (const image of a.list('Npc')?.images ?? []) {
    const id = idOf(image);
    const info = props(a.get(`Npc/${image}/info`));
    // v40 names the script in info/quest; later clients in info/script/0/script.
    const script = text(info, 'quest') ?? text(props(numbered(props(info.get('script')))[0]), 'script');
    const old = base[String(id)] ?? {};
    out[id] = clean({
      ShopItems: [],
      Variables: {},
      ...old,
      MapleId: id,
      Script: script || (old.Script as string | undefined),
      SpeakLineCount: props(info.get('speak')).size || undefined,
    });
  }
  return out;
}

/** Read every table from a client. Tables the client lacks come from base. */
export function extract(a: WzSource, baseFolder?: string, mechanics?: Mechanics): Extracted {
  const base = (file: string) => {
    if (!baseFolder) return {};
    try {
      return (JSON.parse(readFileSync(join(baseFolder, file + '.cache'), 'utf8')).Data ?? {}) as Record<
        string,
        Json
      >;
    } catch {
      return {};
    }
  };
  const maps: Record<number, Json> = {};
  for (const group of a.list('Map/Map')?.dirs ?? [])
    for (const image of a.list('Map/Map/' + group)?.images ?? []) {
      const img = a.image(`Map/Map/${group}/${image}`);
      if (img) {
        maps[idOf(image)] = map(idOf(image), img);
        if (mechanics) collectMechanics(a, mechanics, idOf(image), img);
      }
    }
  const mobs: Record<number, Json> = {};
  for (const image of a.list('Mob')?.images ?? []) {
    const img = a.image('Mob/' + image);
    if (!img) continue;
    const link = num(props(img.get('info')), 'link');
    const linked = link ? a.image(`Mob/${String(link).padStart(7, '0')}.img`) : undefined;
    mobs[idOf(image)] = mob(idOf(image), img, linked);
  }
  return {
    Maps: { Data: maps },
    Mobs: { Data: mobs },
    Items: { Data: items(a) },
    Npcs: { Data: npcs(a, base('Npcs')) },
    Skills: { Data: skills(a), Requirements: skillRequirements(a), Masters: skillMasters(a) },
    MobSkills: { Data: mobSkills(a), Carnival: carnivalTables(a) },
    Strings: strings(a),
    Looks: { Data: looks(a) },
    Quests: { Data: readQuests(a) },
    CashShop: { Data: readCatalogue(a) },
  };
}

/** Files the client never holds, copied as they are from the base folder. */
export const carried = ['Loot', 'Quizzes', 'CreationData', 'AvailableStyles'] as const;

/**
 * Write a complete data folder: tables from the client, the rest from base.
 * A table's other top-level fields in base (such as Items' WizetItemIds) are kept.
 */
export function writeData(a: WzSource, out: string, baseFolder: string) {
  const mechanics: Mechanics = { maps: {}, templates: {} };
  const data = extract(a, baseFolder, mechanics);
  const read = (name: string) => {
    try {
      return JSON.parse(readFileSync(join(baseFolder, name + '.cache'), 'utf8')) as Json;
    } catch {
      return undefined;
    }
  };
  const tables: Record<string, Json> = {};
  // Carried files are copied byte for byte.
  const raw = new Map<string, Buffer>();
  for (const name of carried) {
    try {
      raw.set(name, readFileSync(join(baseFolder, name + '.cache')));
    } catch {
      raw.set(name, Buffer.from('{"Data":{}}'));
    }
  }
  for (const [name, table] of Object.entries(data)) {
    const old = name === 'Strings' ? undefined : read(name);
    tables[name] = {
      ...Object.fromEntries(Object.entries(old ?? {}).filter(([k]) => k !== 'Data')),
      ...table,
    };
  }
  mkdirSync(out, { recursive: true });
  for (const [name, table] of Object.entries(tables))
    writeFileSync(join(out, name + '.cache'), JSON.stringify(table));
  writeFileSync(join(out, 'Mechanics.cache'), JSON.stringify(mechanics));
  for (const [name, bytes] of raw) writeFileSync(join(out, name + '.cache'), bytes);
  return data;
}
