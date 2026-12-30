import type { Prompt } from '../scripts/dialogue.ts';
import type { Point } from './data.ts';

/** How a purchase, sale or recharge at an NPC's shop went. */
export type ShopResult =
  'bought' | 'sold' | 'recharged' | 'poor' | 'full' | 'unsellable' | 'unrechargeable';
/** Why something could not go into or out of storage. */
export type StorageProblem = 'stuck' | 'poor' | 'full';
/** What came of using or changing a Teleport Rock. */
export type RockResult = 'changed' | 'offline' | 'unreachable' | 'forbidden' | 'unsaved';

/**
 * What the game tells one player's session, as plain values. A signal says what
 * happened, not how it looks: the browser bridge turns it into the events its
 * page draws, reading anything larger from the live game. One signal may go to
 * many players, so nobody changes it.
 */
export type Signal =
  /** The player is on a new map. */
  | { type: 'entered' }
  | { type: 'mailbox' }
  | { type: 'terrain' }
  /** Something the stat, skill, quest or item windows show has changed. */
  | { type: 'stats' }
  /** A buff began or ended. */
  | { type: 'buffs' }
  /** A trade, stall, game room or messenger the player is part of has changed. */
  | { type: 'community' }
  /** The map's NPCs changed. */
  | { type: 'npcs' }
  /** A portal would not take the player. */
  | { type: 'closed' }
  | { type: 'notice'; text: string }
  | { type: 'broadcast'; text: string }
  | { type: 'ticker'; text: string }
  | { type: 'megaphone'; text: string; world?: { channel: number; whisper: boolean } }
  /** Said aloud on the map. */
  | { type: 'say'; id: number; text: string }
  | { type: 'chat'; channel: 'buddy' | 'party' | 'guild'; name: string; text: string }
  | { type: 'whisper'; from: string; text: string }
  /** The player's own whisper, and whether anyone by that name heard it. */
  | { type: 'whispered'; name: string; text: string; found: boolean }
  | { type: 'clock'; seconds: number }
  | { type: 'sound'; name: string }
  | { type: 'music'; name: string }
  /** A party quest stage or event round was won or lost. */
  | { type: 'stage'; ok: boolean; text?: string }
  /** Cash weather over the map; item 0 ends it. */
  | { type: 'weather'; item: number; text: string }
  /** A song someone put on; item 0 ends it. */
  | { type: 'jukebox'; item: number; name: string }
  /** Another player's attack. */
  | {
      type: 'strike';
      id: number;
      left: boolean;
      skill?: number;
      targets: { at: Point; damage: number }[];
    }
  /** Someone tried an upgrade scroll. */
  | { type: 'scrolled'; id: number; success: boolean }
  /** Someone pulled a face, by its number in client/faces.ts. */
  | { type: 'face'; id: number; face: number }
  /** A pet answered its owner. */
  | { type: 'petSays'; owner: number; petId?: number; act: string; text: string }
  /** Someone picked a drop up. */
  | { type: 'pickup'; id: number; by: number }
  | { type: 'rock'; result: RockResult }
  | { type: 'dialogue'; npc: number; prompt: Prompt }
  | { type: 'shop'; npc: number }
  | { type: 'shopResult'; result: ShopResult }
  /** Storage opened at an NPC, or changed there. */
  | { type: 'storage'; npc?: number; problem?: StorageProblem };
