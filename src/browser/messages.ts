import type { CarnivalView } from '../game/carnival.ts';
import type { CoconutView, QuizView, SnowballView } from '../game/gmevents.ts';
import type { achievements } from '../game/achievements.ts';
import type { inbox } from '../game/mail.ts';
import type { marketView } from '../game/market.ts';
import type { MobShow } from '../game/mobai.ts';
import type { journal } from '../game/quests.ts';
import type { Bonus } from '../game/data.ts';
import { z } from 'zod';
import { settingKeys, type SettingsView } from '../server/settings.ts';
import { moderationOps, type online } from '../game/moderation.ts';
import type { cashView } from '../game/shop.ts';
import { faces } from '../client/faces.ts';
import type { AuditEntry, ReportEntry, Store } from '../server/store.ts';

export const creationKeys = [
  'Faces',
  'Hairs',
  'HairColors',
  'Skins',
  'Tops',
  'Bottoms',
  'Shoes',
  'Weapons',
] as const;
const id = z.int().nonnegative().max(2147483647);
/** One item, by the identity the server gave it in the stats, storage, stall or locker list. */
const uid = z.int().positive();
export const chatTargets = ['all', 'party', 'guild', 'buddy', 'whisper'] as const;
export type ChatTarget = (typeof chatTargets)[number];
const line = (max: number) =>
  z
    .string()
    .max(max)
    .regex(/^[^\x00-\x09\x0b-\x1f\x7f]*$/);
/** What a player can be reported for. */
export const reportReasons = ['Other', 'Hacking', 'Abuse', 'Scamming', 'Botting'] as const;
export const guildOps = [
  'create',
  'invite',
  'accept',
  'decline',
  'leave',
  'expel',
  'rank',
  'transfer',
  'titles',
  'notice',
  'expand',
  'emblem',
  'disband',
  'board',
  'read',
  'post',
  'reply',
  'edit',
  'remove',
  'ranking',
] as const;
export const adminOps = [
  'search',
  'spawn',
  'item',
  'meso',
  'warp',
  'job',
  'level',
  'stat',
  'skill',
  'maxSkills',
  'gear',
  'maxOut',
  'heal',
  'clearMobs',
  'provoke',
  'flag',
  'teleport',
  'quest',
] as const;
export const adminKeys = [
  'str',
  'dex',
  'int',
  'luk',
  'maxHp',
  'maxMp',
  'ap',
  'sp',
  'fame',
  'autoLoot',
  'godMode',
  'oneHit',
] as const;
export const searchKinds = ['mob', 'item', 'map', 'skill', 'job'] as const;
export type AdminFlags = { autoLoot: boolean; godMode: boolean; oneHit: boolean };
export const command = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('login'),
    name: z.string().regex(/^[a-z0-9_]{3,16}$/i),
    password: z.string().min(1).max(64),
    register: z.boolean(),
  }),
  z.object({
    type: z.literal('create'),
    name: z.string().regex(/^[a-z0-9]{4,12}$/i),
    style: z.int().min(0).max(2).default(0),
    /** Indexes into the roster's creation options, in creation order. */
    choice: z.array(z.int().min(0).max(31)).length(8).optional(),
    /** Rolled STR, DEX, INT and LUK. The server checks they total 25. */
    stats: z.tuple([z.int(), z.int(), z.int(), z.int()]).optional(),
  }),
  z.object({ type: z.literal('enter'), id, channel: z.int().min(0).max(49) }),
  /** Delete a character from the roster; its name, typed out, confirms it. */
  z.object({ type: z.literal('delete'), id, name: z.string().max(12) }),
  /** Carry on with this character on another channel, from 0. */
  z.object({ type: z.literal('channel'), channel: z.int().min(0).max(49) }),
  /** Pick up a game whose connection dropped, with the ticket it was given on entering. */
  z.object({ type: z.literal('resume'), ticket: z.string().regex(/^[\w-]{32}$/) }),
  // Movement carries the browser's own count of its inputs, which the server
  // reports back so the browser can check its prediction (see OwnWire).
  z.object({
    type: z.literal('walk'),
    dir: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
    n: id.optional(),
  }),
  z.object({
    type: z.literal('climb'),
    dir: z.union([z.literal(-1), z.literal(0), z.literal(1)]),
    n: id.optional(),
  }),
  /** Call off one of your own buffs: a skill, or an item as a negative id. */
  z.object({ type: z.literal('unbuff'), id: z.int().min(-2147483648).max(2147483647) }),
  z.object({
    type: z.literal('action'),
    n: id.optional(),
    key: z.enum([
      'jump',
      'drop',
      'attack',
      'talk',
      'portal',
      'loot',
      'revive',
      'potion',
      'town',
      'cancel',
      'sit',
    ]),
  }),
  z.object({ type: z.literal('reply'), answer: z.int().min(-1).max(2147483647) }),
  z.object({
    type: z.literal('chat'),
    text: z
      .string()
      .trim()
      .min(1)
      .max(180)
      .regex(/^[\x20-\x7e\xa0-\xff]+$/),
    /** Who hears it: the map (the default), the party, the guild, buddies, or one player. */
    to: z.enum(chatTargets).optional(),
    name: z.string().trim().min(1).max(12).optional(),
  }),
  z.object({ type: z.literal('stat'), key: z.enum(['str', 'dex', 'int', 'luk', 'maxHp', 'maxMp']) }),
  z.object({ type: z.literal('learn'), id }),
  z.object({ type: z.literal('cast'), id }),
  /** Spend Carnival points: 0 a monster, 1 a curse, 2 a guardian, by its place in the window. */
  z.object({ type: z.literal('carnival'), tab: z.int().min(0).max(2), index: z.int().min(0).max(31) }),
  z.object({ type: z.literal('npc'), id }),
  z.object({ type: z.literal('item'), uid }),
  z.object({ type: z.literal('petLead'), uid }),
  /** Try an upgrade scroll on a piece of equipment, with a White Scroll to guard its slot or without. */
  z.object({ type: z.literal('scroll'), uid, gear: uid, white: z.boolean().optional() }),
  /** Move an item to another place in its tab of the bag. */
  z.object({ type: z.literal('moveItem'), uid, to: z.int().min(1).max(96) }),
  /** Fill a set of throwing stars up again at a shop. */
  z.object({ type: z.literal('recharge'), uid }),
  /** Pull a face, by its number in client/faces.ts. */
  z.object({ type: z.literal('express'), face: z.int().min(1).max(faces.length) }),
  /** Raise or lower another player's fame. */
  z.object({ type: z.literal('fame'), id, up: z.boolean() }),
  /** Look at another player's details. */
  z.object({ type: z.literal('profile'), id }),
  /** Report a player to the administrators. */
  z.object({
    type: z.literal('report'),
    id,
    reason: z
      .int()
      .min(0)
      .max(reportReasons.length - 1),
    text: line(200),
  }),
  /** Drop some of a stack in the bag onto the field, as dragging it out of the window does. */
  z.object({ type: z.literal('dropItem'), uid, quantity: z.int().min(1).max(32767) }),
  /** Drop mesos onto the field: 10 to 50,000 at a time, as in the client. */
  z.object({ type: z.literal('dropMeso'), amount: z.int().min(10).max(50000) }),
  /** Use the first stack of an item from a hotkey, by item id. */
  z.object({ type: z.literal('use'), id }),
  /**
   * Use a cash item that needs more than a click, by its identity:
   * megaphones and weather take a message, the Teleport Rock a saved map or a
   * player's name, AP reset the stats to move a point between.
   */
  z.object({
    type: z.literal('special'),
    uid,
    text: z.string().trim().min(1).max(60).optional(),
    whisper: z.boolean().optional(),
    map: z.int().min(0).max(999999999).optional(),
    name: z.string().trim().min(1).max(12).optional(),
    add: z.enum(['str', 'dex', 'int', 'luk']).optional(),
    subtract: z.enum(['str', 'dex', 'int', 'luk']).optional(),
  }),
  /** The Teleport Rock's saved maps: list them, save this map or forget one. */
  z.object({
    type: z.literal('rock'),
    op: z.enum(['list', 'save', 'forget']),
    map: z.int().min(0).optional(),
  }),
  z.object({
    type: z.literal('admin'),
    op: z.enum(adminOps),
    id: id.optional(),
    value: z.int().min(-2147483648).max(2147483647).optional(),
    key: z.enum(adminKeys).optional(),
    on: z.boolean().optional(),
    kind: z.enum(searchKinds).optional(),
    query: z.string().trim().max(40).optional(),
    /** A point on the current map, for teleport. */
    x: z.int().min(-50000).max(50000).optional(),
    y: z.int().min(-50000).max(50000).optional(),
  }),
  z.object({ type: z.literal('buy'), index: id, quantity: z.int().min(1).max(1000).optional() }),
  z.object({ type: z.literal('sell'), uid, quantity: z.int().min(1).max(32767).optional() }),
  z.object({
    type: z.literal('vault'),
    op: z.enum(['put', 'take', 'meso']),
    uid: uid.optional(),
    quantity: z.int().min(1).max(32767).optional(),
    amount: z.int().min(-2147483647).max(2147483647).optional(),
  }),
  z.object({ type: z.literal('roster') }),
  // The Cash Shop: open shows points, catalogue and locker; the rest act on them.
  z.object({
    type: z.literal('cash'),
    op: z.enum(['open', 'buy', 'gift', 'exchange', 'claim']),
    // A product's serial number, or an amount of NX.
    n: z.int().min(1).max(99999999).optional(),
    // The locker item to claim.
    uid: uid.optional(),
    name: z.string().trim().min(1).max(12).optional(),
  }),
  // Administrators moderate: list returns players online, open reports and the audit log.
  z.object({
    type: z.literal('mod'),
    op: z.enum([...moderationOps, 'list']),
    name: z.string().trim().min(1).max(12).optional(),
    minutes: z.int().min(0).max(5256000).optional(),
    text: z.string().trim().max(180).optional(),
    id: id.optional(),
  }),
  // Party, buddies and trading: a player is named by id when known, else by name.
  z.object({
    type: z.literal('party'),
    op: z.enum(['create', 'leave', 'invite', 'accept', 'decline', 'kick']),
    id: id.optional(),
    name: z.string().trim().min(1).max(12).optional(),
  }),
  z.object({
    type: z.literal('buddy'),
    op: z.enum(['add', 'accept', 'remove']),
    id: id.optional(),
    name: z.string().trim().min(1).max(12).optional(),
  }),
  z.object({
    type: z.literal('trade'),
    op: z.enum(['invite', 'accept', 'decline', 'item', 'meso', 'confirm', 'cancel']),
    id: id.optional(),
    uid: uid.optional(),
    quantity: z.int().min(1).max(32767).optional(),
    amount: z.int().min(1).max(2147483647).optional(),
  }),
  z.object({
    type: z.literal('mail'),
    request: z.discriminatedUnion('op', [
      z.object({ op: z.literal('open') }),
      z.object({ op: z.literal('claim'), id: uid }),
      z.object({ op: z.literal('return'), id: uid }),
      z.object({ op: z.literal('recall'), id: uid }),
      z.object({
        op: z.literal('send'),
        seal: uid,
        to: z.string().trim().min(1).max(12),
        note: line(160),
        meso: id,
        attachment: z.object({ uid, quantity: z.int().min(1).max(32767) }).optional(),
      }),
    ]),
  }),
  z.object({
    type: z.literal('marketRecords'),
    mode: z.enum(['sales', 'receipts', 'ranks']),
    item: id.optional(),
    family: z.int().min(0).max(4).optional(),
  }),
  z.object({ type: z.literal('achievements') }),
  // The Trading Post: browse a tab, sell from the bag, buy, and collect or take back.
  z.object({
    type: z.literal('market'),
    op: z.enum(['open', 'sell', 'buy', 'settle']),
    tab: z.int().min(1).max(4).optional(),
    query: z.string().max(30).optional(),
    page: z.int().min(0).max(10000).optional(),
    // The bag item to sell.
    uid: uid.optional(),
    quantity: z.int().min(1).max(32767).optional(),
    price: z.int().min(1).max(2147483647).optional(),
    // A listing, to buy or settle.
    id: id.optional(),
  }),
  // Omok and Match Cards rooms.
  z.object({
    type: z.literal('game'),
    op: z.enum([
      'open',
      'visit',
      'ready',
      'unready',
      'start',
      'move',
      'giveup',
      'tie',
      'tieyes',
      'tieno',
      'kick',
      'leave',
      'say',
      'cards',
    ]),
    // The game set to open a room with, or the owner's id to visit.
    id: id.optional(),
    // The board cell or card.
    index: z.int().min(0).max(300).optional(),
    count: z.int().min(12).max(30).optional(),
    text: z.string().min(1).max(100).optional(),
  }),
  // The messenger: a chat room of up to three players, across channels.
  z.object({
    type: z.literal('messenger'),
    op: z.enum(['open', 'invite', 'accept', 'decline', 'say', 'leave']),
    name: z.string().min(1).max(12).optional(),
    text: z.string().min(1).max(160).optional(),
  }),
  // Personal stalls in the Free Market: the seller sets up and opens one,
  // shoppers visit, buy and chat.
  z.object({
    type: z.literal('stall'),
    op: z.enum(['open', 'list', 'unlist', 'start', 'close', 'visit', 'buy', 'chat']),
    text: z.string().min(1).max(80).optional(),
    // The bag item to list, or the goods to unlist or buy.
    uid: uid.optional(),
    // The owner's id, to visit.
    id: id.optional(),
    each: z.int().min(1).max(32767).optional(),
    bundles: z.int().min(1).max(32767).optional(),
    price: z.int().min(1).max(2147483647).optional(),
  }),
  // Guilds and their bulletin board.
  z.object({
    type: z.literal('guild'),
    op: z.enum(guildOps),
    id: id.optional(),
    name: z.string().trim().min(1).max(12).optional(),
    rank: z.int().min(2).max(5).optional(),
    titles: z.array(line(12)).length(5).optional(),
    text: line(1000).optional(),
    title: line(40).optional(),
    icon: z.int().min(0).max(7).optional(),
    notice: z.boolean().optional(),
    page: z.int().min(0).max(1000).optional(),
    thread: id.optional(),
    emblem: z
      .object({
        shape: z.int().min(0).max(5),
        back: z.string().regex(/^#[0-9a-fA-F]{6}$/),
        mark: z.int().min(0).max(15),
        color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      })
      .nullable()
      .optional(),
  }),
  // Administrators read the live settings, or change one.
  z.object({
    type: z.literal('server'),
    key: z.enum(settingKeys).optional(),
    value: z.union([z.number(), z.string().max(200), z.boolean()]).optional(),
  }),
]);
export type Command = z.infer<typeof command>;
export type Action = Extract<Command, { type: 'action' }>['key'];
export interface Point {
  x: number;
  y: number;
}
export interface Line {
  x: number;
  y: number;
  x2: number;
  y2: number;
  id: number;
}
export interface Ladder {
  id: number;
  x: number;
  y1: number;
  y2: number;
  rope: boolean;
}
export type Act = 'stand' | 'jump' | 'ladder' | 'rope' | 'prone' | 'dead' | 'sit';
export type GuildTag = [string, number?, string?, number?, string?];
export interface Actor extends Point {
  id: number;
  name: string;
  guild?: GuildTag;
  style: number;
  /** Look key for the client art: skin.face.hair.equips. */
  look: string;
  act: Act;
  left: boolean;
  /** Combo orbs circling a Crusader or Hero. */
  orbs?: number;
  /** Monster skills holding the player, as [mob skill, level]: their art plays over them. */
  ailments?: [number, number][];
  /** The chair they sit on, by item id; none for a seat of the map's. */
  chair?: number;
}
/** A monster's action, as the client names its animations. */
export type MobActName =
  | 'stand'
  | 'move'
  | 'jump'
  | 'hit'
  | 'attack1'
  | 'attack2'
  | 'attack3'
  | 'attack4'
  | 'skill1'
  | 'skill2'
  | 'skill3'
  | 'skill4';
export interface MapView {
  revision?: boolean;
  /** Where the editor's extra geometry starts in each list, beyond the original scenery. */
  overlay?: { lines: number; walls: number; ladders: number };
  music?: string;
  type: 'field';
  id: number;
  self: number;
  name: string;
  channel: number;
  lines: Line[];
  ladders: Ladder[];
  /** Vertical footholds, which stop a walk: x, top and bottom. */
  walls: [number, number, number][];
  npcs: (Point & { name: string; id: number; template: number; flip: boolean })[];
  /**
   * Portals Up can take. Hidden ones are a party quest's scripted portals,
   * which the map's art leaves out; the browser uses but never draws them.
   */
  portals: (Point & { name: string; hidden?: true })[];
}
export interface Frame {
  type: 'frame';
  /** Server time in milliseconds, for interpolating between snapshots. */
  t: number;
  players: Actor[];
  mobs: (Point & {
    id: number;
    template: number;
    name: string;
    hp: number;
    max: number;
    act: MobActName;
    left: boolean;
    /** Bosses get a bar across the top of the screen. */
    boss?: true;
    /** A boss with its own bar's colours in the data, shown before any other boss. */
    tagged?: true;
    /** The least damage one blow must do to make it flinch. */
    pushed?: number;
  })[];
  /** A new drop carries the point it was released from, and mesos their amount. */
  drops: (Point & { id: number; item: number; from?: Point; meso?: number })[];
  /** Pets, summons and Mystic Doors, each with the client art to draw it. */
  companions: Companion[];
}
export interface Companion extends Point {
  id: number;
  kind: 'pet' | 'summon' | 'door' | 'stall' | 'game' | 'mist';
  /** The pet's item, the summoning skill, 2311002 for a door, a stall's permit or a game room's set. */
  template: number;
  /** A pet's name, or a stall's title. */
  name: string;
  /** The hat a pet wears, by item id; for a mist, half its width. */
  hat?: number;
  /** A monster's poison mist: its skill level, for its art. */
  level?: number;
  /** The animation: a pet's or summon's action, a door's "town" or "field", a stall's number of customers, or a game room's players (2 while playing: "play"). */
  act: string;
  left: boolean;
}
/**
 * Where the server has the player's own character, exactly: the last numbered
 * input it had taken, the ticks it has run since, then x, y, vx, vy, foothold,
 * ladder (its place in the list from 1), the ways held (left or right, up or
 * down), facing left, speed and jump in percent, and why keys may be ignored
 * (see hold in client/predict.ts).
 */
export type OwnWire = [
  n: number,
  since: number,
  x: number,
  y: number,
  vx: number,
  vy: number,
  floor: number,
  climb: number,
  dir: number,
  vdir: number,
  left: 0 | 1,
  speed: number,
  jump: number,
  hold: number,
];
/**
 * A frame as sent: only what changed since this player's last one. It travels as
 * bytes (see Viewer.frame) rather than JSON. Positions and actions are rows of numbers, and names, looks, monster templates and
 * drop contents only for what is new to this player, or changed. What left
 * view, or the field, is listed by id. The browser expands it to a Frame.
 */
export interface FrameWire {
  type: 'frame';
  t: number;
  /** The player's own movement, sent when the browser could not have worked it out. */
  y?: OwnWire;
  /** Players: id, x, y, act code, facing left (1) or right (0), and any combo orbs. */
  p?: [number, number, number, number, 0 | 1, number?][];
  /** New or changed players: name, hair style, look key, for a guild member [guild name, emblem shape, back, mark, colour], what ails them and their chair. */
  pi?: Record<number, [string, number, string, (GuildTag | 0)?, ([number, number][] | 0)?, number?]>;
  px?: number[];
  /** Monsters: id, x, y, HP, act code, facing left (1) or right (0). */
  m?: [number, number, number, number, number, 0 | 1][];
  /** Template, name, max HP, 1 for a boss or 2 for one with a tagged bar, and how hard it is to push. */
  mi?: Record<number, [number, string, number, 0 | 1 | 2, number?]>;
  mx?: number[];
  /** New drops: x, y, item, mesos (0 for an item), and the release point while it flies. */
  di?: Record<
    number,
    [number, number, number, number] | [number, number, number, number, number, number]
  >;
  dx?: number[];
  /** Pets, summons and doors: id, x, y, act code, facing left (1) or right (0). */
  c?: [number, number, number, number, 0 | 1][];
  /** New ones: kind (0 pet, 1 summon, 2 door, 3 stall), item, skill or permit id, and a pet's name or stall's title. */
  ci?: Record<number, [0 | 1 | 2 | 3 | 4 | 5, number, string, number?, number?]>;
  cx?: number[];
}
/** A buff or a cooldown running down. */
export interface Timer {
  /** The skill, or an item as a negative id. */
  id: number;
  name: string;
  /** Milliseconds left when sent, and in all. */
  left: number;
  total: number;
}
export interface Stats {
  type: 'stats';
  name: string;
  /** The worn mount's level, EXP (of the total its next level needs), tiredness, and whether it's ridden. */
  mount?: { level: number; exp: number; need: number; tiredness: number; riding: boolean };
  level: number;
  job: number;
  fame: number;
  meso: number;
  kills: number;
  exp: number;
  next: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  ap: number;
  sp: number;
  str: number;
  dex: number;
  int: number;
  luk: number;
  skills: {
    id: number;
    name: string;
    level: number;
    active: boolean;
    /** The highest level it can reach now: its master level, for fourth-job skills. */
    max: number;
    /** A fourth-job skill's last level, when mastery books must raise it to get there. */
    top?: number;
    /** The skills, with levels, this one needs first. */
    req?: { id: number; name: string; level: number }[];
    /** Why a point can't go in yet. */
    locked?: string;
  }[];
  /** How much of each stat comes from equipment. */
  bonus: { str: number; dex: number; int: number; luk: number };
  /** The stat window's details: a basic hit's damage range and the combat stats. */
  detail: {
    attack: [number, number];
    weaponAttack: number;
    weaponDefense: number;
    magic: number;
    magicDefense: number;
    accuracy: number;
    avoid: number;
    speed: number;
    jump: number;
    /** What one AP adds to Max HP and MP, least to most. */
    apHp: [number, number];
    apMp: [number, number];
  };
  items: {
    /** What requests about this item name it by. */
    uid: number;
    name: string;
    slot: number;
    id: number;
    quantity: number;
    usable: boolean;
    /** What a shop pays for one, when it buys them. */
    price?: number;
    /** Equipment only: stats this copy has above the item's base, upgrades left and scrolls passed. */
    bonus?: Partial<Record<Bonus, number>>;
    slots?: number;
    successes?: number;
    /** Pets: their name, level, closeness, fullness and whether this one is out. */
    pet?: {
      name: string;
      level: number;
      closeness: number;
      fullness: number;
      out: boolean;
      order?: number;
    };
  }[];
  /** Present for administrators: the behaviours switched on for this session. */
  admin?: AdminFlags;
}
/** A reactor as drawn: frames load from `path`/`state`, and `hits` rising replays the hit animation. */
export interface ReactorView {
  id: number;
  path: string;
  state: number;
  hits: number;
  x: number;
  y: number;
  flip?: boolean;
}
/** The reports that go out whole once, then as changes. */
export type ReportType = 'stats' | 'quests' | 'community';
export type Report = Extract<Event, { type: ReportType }>;
/** What changed in a report since it was last sent. */
export interface Changes {
  type: 'changes';
  of: ReportType;
  /** Fields with a new value. */
  set?: Record<string, unknown>;
  /** Lists of things with a uid or id: the new and changed ones, and the ids of those gone. */
  lists?: Record<string, { set: { uid?: number; id?: number }[]; gone: number[] }>;
  /** Fields no longer there. */
  gone?: string[];
}
export type Event =
  | MapView
  | FrameWire
  | Changes
  | Stats
  /** Build names the version of the page the server would serve now, so an old page can reload. */
  | { type: 'hello'; world: string; channels: number; register: boolean; build: string }
  /** The ticket that picks this game up again should the connection drop, and for how long. */
  | { type: 'ticket'; ticket: string; seconds: number }
  /** The game a resume asked for is over. */
  | { type: 'expired' }
  /** The player's buffs and skill cooldowns, sent when one starts or ends. */
  | { type: 'timers'; buffs: Timer[]; cooldowns: Timer[] }
  | {
      type: 'roster';
      characters: {
        id: number;
        name: string;
        level: number;
        style: number;
        look: string;
        job: number;
        fame: number;
        stats: [number, number, number, number];
      }[];
      create: boolean;
      /** Look keys for the three starter styles. */
      styles: string[];
      /** Creation choices for the account's gender, keyed as in creation order. */
      options: Record<(typeof creationKeys)[number], number[]>;
    }
  | {
      type: 'dialogue';
      name: string;
      /** The NPC template, for its portrait. */
      npc?: number;
      /** Text with the client's colour codes (#b blue, #r red, #k plain, #e bold, #n normal). */
      text: string;
      options: string[];
      range?: [number, number];
    }
  | {
      type: 'search';
      kind: (typeof searchKinds)[number];
      query: string;
      results: { id: number; name: string; note?: string }[];
    }
  | {
      type: 'shop';
      npc: number;
      name: string;
      offers: { id: number; name: string; price: number; index: number; stack: number }[];
      /** What it fills up again: the item, how many a full set holds, and the mesos for each missing. */
      recharge: { id: number; full: number; rate: number }[];
    }
  | {
      type: 'storage';
      npc: number;
      name: string;
      fee: number;
      slots: number;
      meso: number;
      items: { uid: number; id: number; name: string; quantity: number }[];
    }
  | {
      type: 'strike';
      id: number;
      left: boolean;
      /** Each monster hit, with the damage it took. */
      targets: { at: Point; damage: number }[];
      skill?: number;
    }
  /** Someone tried an upgrade scroll. */
  | { type: 'scrolled'; id: number; success: boolean }
  /** Someone pulled a face. */
  | { type: 'face'; id: number; face: number }
  /** A pet answered its owner. */
  | { type: 'petSays'; owner: number; petId?: number; act: string; text: string }
  /** Whether this map's ship stands at the dock. */
  | { type: 'ship'; docked: boolean }
  /** Another player's details, as asked for. */
  | {
      type: 'profile';
      id: number;
      name: string;
      level: number;
      job: number;
      fame: number;
      style: number;
      look: string;
      guild?: string;
      pet?: { id: number; name: string; level: number; closeness: number };
      pets?: { id: number; name: string; level: number; closeness: number }[];
      mount?: { id: number; level: number };
    }
  /** Your summon hit a monster at this point. */
  | { type: 'summonHit'; at: Point; damage: number; skill: number }
  /** A word over the player's own head, such as MISS or BLOCK. */
  | { type: 'pop'; text: string }
  /** A monster's attack or skill, as it starts and as it lands. */
  | MobShow
  /** Every reactor on the map, sent when the map loads and whenever one changes. */
  | { type: 'reactors'; list: ReactorView[] }
  /** A client sound effect such as "Game/Jump", from Sound/Game.img. */
  | { type: 'sound'; name: string }
  /** The field's music changes, as when a boss arrives. */
  | { type: 'music'; name: string }
  /** A countdown for timed maps and party quests; 0 hides it. */
  | { type: 'clock'; seconds: number }
  /** The map's NPCs changed, as when a quest calls one up. */
  | { type: 'npcs'; npcs: (Point & { name: string; id: number; template: number; flip: boolean })[] }
  /** A party quest stage was cleared, or a wrong answer given. */
  | { type: 'stage'; ok: boolean; text?: string }
  | { type: 'pickup'; id: number; by: number }
  /** Said aloud on the map, id is the speaker, for the balloon over their head. */
  | {
      type: 'chat';
      name: string;
      text: string;
      id?: number;
      channel?: Exclude<ChatTarget, 'all'> | 'whispered';
    }
  /** A page of the guild board, or one post with its replies. */
  | ({ type: 'board' } & BoardView)
  | {
      type: 'guildRanking';
      guilds: { name: string; points: number; members: number; emblem?: EmblemView }[];
    }
  | { type: 'error' | 'notice'; text: string }
  | ({ type: 'settings' } & SettingsView)
  /** The world's scrolling ticker; empty clears it. */
  | { type: 'ticker'; text: string }
  /** A megaphone line: to the map, or with world to every channel. */
  | { type: 'megaphone'; text: string; world: boolean; channel?: number; whisper?: boolean }
  /** Weather from a cash item over the map, for its duration in milliseconds. */
  | { type: 'weather'; item: number; text: string; art: string; float: number; ms: number }
  /** A congratulatory song someone played on the map. */
  | { type: 'jukebox'; item: number; name: string }
  /** The Teleport Rock's saved maps. */
  | {
      type: 'rocks';
      maps: { id: number; name: string }[];
      here: { id: number; name: string; allowed: boolean };
    }
  /** The quest log, sent when it changes. Marks are keyed by NPC template. */
  | ({ type: 'quests' } & Journal)
  /** The Monster Carnival match the player is in; with no view, they've left it. */
  | { type: 'carnival'; view?: CarnivalView }
  /** The OX Quiz's question card; none once the quiz is over. */
  | { type: 'quiz'; view?: QuizView }
  /** Coconut Harvest's score and touched coconuts; none once the round is over. */
  | { type: 'coconut'; view?: CoconutView }
  /** Snowball's two lanes; none once the race is over. */
  | { type: 'snowball'; view?: SnowballView }
  | { type: 'kicked' | 'broadcast'; text: string }
  | ({ type: 'cash' } & ReturnType<typeof cashView>)
  | { type: 'achievements'; view: ReturnType<typeof achievements> }
  | { type: 'mailbox' }
  | ({ type: 'mail'; sent?: boolean; error?: string } & ReturnType<typeof inbox>)
  | { type: 'marketRecords'; mode: 'sales'; item?: number; rows: ReturnType<Store['prices']> }
  | { type: 'marketRecords'; mode: 'receipts'; rows: ReturnType<Store['receipts']> }
  | { type: 'marketRecords'; mode: 'ranks'; family?: number; rows: ReturnType<Store['playerRanks']> }
  | ({ type: 'market' } & ReturnType<typeof marketView>)
  | {
      type: 'moderation';
      players: ReturnType<typeof online>;
      reports: ReportEntry[];
      audit: AuditEntry[];
    }
  | Community;
export interface Member {
  id: number;
  name: string;
  level: number;
  job: number;
}
/** Party, buddies, nearby players, invitations and the trade in progress. */
export interface Community {
  type: 'community';
  party?: {
    leader: number;
    members: (Member & {
      online: boolean;
      map: string;
      channel: number;
      here: boolean;
      hp?: number;
      maxHp?: number;
    })[];
  };
  invite?: { from: string };
  guild?: GuildView;
  guildInvite?: { guild: string; from: string };
  /** What founding a guild takes, for someone not in one. */
  founding?: { cost: number; minLevel: number };
  buddies: { id: number; name: string; online: boolean; channel: number; pending?: 'in' | 'out' }[];
  nearby: Member[];
  trade?: {
    state: 'waiting' | 'invited' | 'open';
    mine: Offer;
    theirs?: Offer;
  };
  /** The stall you run or are visiting. */
  stall?: StallView;
  /** The Omok or Match Cards room you sit in. */
  game?: GameView;
  /** Your messenger room. */
  messenger?: {
    members: { id: number; name: string; channel: number; me: boolean }[];
    lines: string[];
  };
  messengerInvite?: { from: string };
}
export interface GameSide {
  name: string;
  ready: boolean;
  wins: number;
  ties: number;
  losses: number;
}
export interface GameView {
  kind: 'omok' | 'cards';
  title: string;
  /** The game set the room was opened with. */
  set: number;
  /** You opened this room. */
  mine: boolean;
  owner: GameSide;
  visitor?: GameSide;
  playing: boolean;
  yourTurn: boolean;
  /** Your seat: 0 for the owner, 1 for the visitor. */
  seat: 0 | 1;
  /** The board: 0 empty, else 1 + the seat of the piece; and each seat's piece item. */
  omok?: { board: number[]; pieces: [number, number]; last?: number };
  /** The cards: each face, or -1 face down; who matched each (-1 for no one); pairs per seat. */
  cards?: { count: number; faces: number[]; matched: number[]; scores: [number, number] };
  tieOffer?: 'mine' | 'theirs';
  /** How the last game ended for you. */
  result?: 'won' | 'lost' | 'tie';
  chat: string[];
}
export interface StallView {
  owner: string;
  title: string;
  /** You run this stall. */
  mine: boolean;
  /** Customers can come in; before this the owner is still setting up. */
  open: boolean;
  /** The store permit, for the stall's look. */
  permit: number;
  /** Goods in bundles of each, at price a bundle; none left is sold out. */
  listings: { uid: number; id: number; name: string; each: number; bundles: number; price: number }[];
  visitors: string[];
  chat: string[];
}
export interface EmblemView {
  shape: number;
  back: string;
  mark: number;
  color: string;
}
export interface GuildView {
  id: number;
  name: string;
  leader: number;
  notice: string;
  capacity: number;
  points: number;
  emblem?: EmblemView;
  titles: string[];
  /** Your own rank, 1 (master) to 5. */
  rank: number;
  members: (Member & { rank: number; online: boolean; map: string; channel: number })[];
  costs: { create: number; expand: number; emblem: number };
}
export type BoardView =
  | {
      page: number;
      pages: number;
      threads: {
        id: number;
        author: string;
        title: string;
        notice: boolean;
        icon: number;
        created: number;
        replies: number;
      }[];
    }
  | {
      post: {
        id: number;
        author: string;
        authorId: number;
        title: string;
        body: string;
        notice: boolean;
        icon: number;
        created: number;
        edited: number;
        replies: { id: number; author: string; authorId: number; body: string; created: number }[];
      };
    };
export interface Offer {
  name: string;
  meso: number;
  confirmed: boolean;
  items: { at: number; id: number; quantity: number; name: string }[];
}
export type Journal = ReturnType<typeof journal>;
