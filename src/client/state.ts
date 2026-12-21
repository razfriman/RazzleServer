// What the page knows: the server's last word on everything, and the parts there is one of.
import type { Command, EmblemView, Event as Message, MapView, Stats } from '../browser/messages.ts';
import type { QuestLog } from './quests.ts';
import type { Binding } from './keys.ts';
import type { ShopMsg, VaultMsg } from './shops.ts';
import type { Board } from './board.ts';
import type { Ranking } from './guild.ts';
import type { MarketMsg } from './market.ts';
import { Scene } from './scene.ts';
import { el } from './page.ts';
import { Expander, Ledger } from './wire.ts';
import { Lobby } from './lobby.ts';
import { Desk } from './desk.ts';
import * as keyset from './keys.ts';
import { Predictor } from './predict.ts';
import { Minimap } from './minimap.ts';
import { Weather } from './weather.ts';

/** How your own character looks now, for the portraits in the windows. */
export interface Worn {
  look: string;
  style: number;
}

/** What changes as you play. Each part of the page reads it here, and may set it. */
class State {
  chosenChannel = false;
  selected = 0;
  hello?: Extract<Message, { type: 'hello' }>;
  roster?: Extract<Message, { type: 'roster' }>;
  field?: MapView;
  stats?: Stats;
  channel = 0;
  guest = false;
  pendingCreate = false;
  modal = '';
  dead = false;
  looks?: Worn;
  direction = 0;
  vertical = 0;
  /** Moves your own character at once, ahead of the server's word. */
  predictor?: Predictor;
  /** The interface size from Settings, which multiplies the size picked for the window. */
  uiSize = (() => {
    try {
      return Number(localStorage.getItem('razzle.uisize')) || 1;
    } catch {
      return 1;
    }
  })();
  questLog?: QuestLog;
  /** The last sign-in tried, kept only by this page while it is open. */
  credentials?: Extract<Command, { type: 'login' }>;
  signedIn = false;
  ticket = '';
  playing?: { id: number; channel: number };
  rejoin?: { id: number; channel: number };
  socket?: WebSocket;
  lostAt = 0;
  attempts = 0;
  pending?: Binding;
  keyVersion = 0;
  shopData?: ShopMsg;
  vaultData?: VaultMsg;
  quietClose = false;
  /** Another player's details, as the server sent them. */
  profileData?: Extract<Message, { type: 'profile' }>;
  rocksView?: Extract<Message, { type: 'rocks' }>;
  boardData?: Board;
  ranking?: Ranking;
  /** The emblem being designed, before the master pays for it. */
  draft?: EmblemView;
  marketData?: MarketMsg;
  gameNaming?: number;
  naming = false;
  cashData?: Extract<Message, { type: 'cash' }>;
  /** Why the server ended the session, shown when the connection closes. */
  kicked?: string;
  lastWhisper = '';
}
export const my = new State();

export const scene = new Scene(el('world'), el('words'));
/** Expands the server's compact frames. */
export const wire = new Expander();
export const ledger = new Ledger();
export const lobby = new Lobby(el<HTMLCanvasElement>('lobby'), el('stage'));
export const desk = new Desk(el('desk'));
export const keymap = new keyset.Keymap();
export const macros = new keyset.Macros();
export const keys = new Set<string>();

// The minimap folds away and remembers it.
export const minimap = new Minimap(el<HTMLCanvasElement>('minimap'));
export const weather = new Weather(el<HTMLCanvasElement>('weather'));
