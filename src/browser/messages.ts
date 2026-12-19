import { z } from 'zod';
const id = z.int().nonnegative().max(2147483647);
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
    style: z.int().min(0).max(2),
  }),
  z.object({ type: z.literal('enter'), id, channel: z.int().min(0).max(49) }),
  z.object({ type: z.literal('walk'), dir: z.union([z.literal(-1), z.literal(0), z.literal(1)]) }),
  z.object({
    type: z.literal('action'),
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
  }),
  z.object({ type: z.literal('stat'), key: z.enum(['str', 'dex', 'int', 'luk', 'maxHp', 'maxMp']) }),
  z.object({ type: z.literal('learn'), id }),
  z.object({ type: z.literal('cast'), id }),
  z.object({ type: z.literal('npc'), id }),
  z.object({ type: z.literal('item'), index: id }),
  z.object({ type: z.literal('buy'), index: id }),
  z.object({ type: z.literal('roster') }),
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
export interface Actor extends Point {
  id: number;
  name: string;
  style: number;
  left: boolean;
}
export interface MapView {
  type: 'field';
  id: number;
  self: number;
  name: string;
  channel: number;
  lines: Line[];
  npcs: (Point & { name: string; id: number })[];
  portals: (Point & { name: string })[];
}
export interface Frame {
  type: 'frame';
  players: Actor[];
  mobs: (Point & { id: number; template: number; name: string; hp: number; max: number })[];
  drops: (Point & { id: number; item: number })[];
}
export interface Stats {
  type: 'stats';
  name: string;
  level: number;
  job: number;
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
  skills: { id: number; name: string; level: number; active: boolean; max: number }[];
  items: { name: string; slot: number; id: number; quantity: number; usable: boolean }[];
}
export type Event =
  | MapView
  | Frame
  | Stats
  | { type: 'hello'; world: string; channels: number; register: boolean }
  | {
      type: 'roster';
      characters: { id: number; name: string; level: number; style: number }[];
      create: boolean;
    }
  | { type: 'dialogue'; name: string; text: string; options: string[]; range?: [number, number] }
  | { type: 'shop'; offers: { name: string; price: number; index: number }[] }
  | { type: 'strike'; id: number; at?: Point; damage?: number }
  | { type: 'chat'; name: string; text: string }
  | { type: 'error' | 'notice'; text: string };
