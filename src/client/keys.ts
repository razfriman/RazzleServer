// Key bindings: what each key does, saved per character in this browser.
import { faces } from './faces.ts';

export type ActKey =
  | 'attack'
  | 'jump'
  | 'loot'
  | 'talk'
  | 'sit'
  | 'map'
  | 'drop'
  | 'portal'
  | 'left'
  | 'right'
  | 'up'
  | 'down';
export type WinKey =
  | 'items'
  | 'equip'
  | 'stats'
  | 'skills'
  | 'quests'
  | 'friends'
  | 'messenger'
  | 'guild'
  | 'cash'
  | 'achievements'
  | 'mail'
  | 'market'
  | 'macros'
  | 'settings'
  | 'keys'
  | 'menu'
  | 'admin'
  | 'help';
export type Binding =
  | { t: 'act'; k: ActKey }
  | { t: 'win'; k: WinKey }
  | { t: 'skill'; id: number }
  | { t: 'item'; id: number; name?: string }
  | { t: 'macro'; n: number }
  /** An expression, by its number in faces.ts. */
  | { t: 'face'; n: number };

export const actNames: Record<ActKey, string> = {
  left: 'Move left',
  right: 'Move right',
  up: 'Climb / gate',
  down: 'Climb down',
  portal: 'Portal',
  drop: 'Drop down',
  attack: 'Attack',
  jump: 'Jump',
  loot: 'Pick up',
  talk: 'Talk',
  sit: 'Sit',
  map: 'Minimap',
};
export const winNames: Record<WinKey, string> = {
  items: 'Items',
  equip: 'Equipment',
  stats: 'Stats',
  skills: 'Skills',
  quests: 'Quests',
  friends: 'Friends',
  messenger: 'Messenger',
  guild: 'Guild',
  cash: 'Cash Shop',
  achievements: 'Achievements',
  mail: 'Mail',
  market: 'Trading Post',
  macros: 'Skill macros',
  settings: 'Settings',
  keys: 'Key setting',
  menu: 'Menu',
  admin: 'Admin',
  help: 'Help',
};

/** Keys the game keeps for itself: walking, climbing, portals, chat and menus. */
export const fixed: Record<string, string> = {
  ArrowLeft: 'Move',
  ArrowRight: 'Move',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  NumpadEnter: 'Chat',
  Enter: 'Chat',
  Escape: 'Menu',
  Tab: '',
};

export const arrows: Record<string, ActKey> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
};

// W3C standard gamepad buttons. The left stick shares the D-pad's bindings.
export const padLayout = [
  ['Pad0', 'Pad1', 'Pad2', 'Pad3', 'Pad4', 'Pad5', 'Pad6', 'Pad7'],
  ['Pad8', 'Pad9', 'Pad10', 'Pad11', 'Pad12', 'Pad13', 'Pad14', 'Pad15'],
];
const padNames = [
  'A',
  'B',
  'X',
  'Y',
  'LB',
  'RB',
  'LT',
  'RT',
  'View',
  'Start',
  'L3',
  'R3',
  '↑',
  '↓',
  '←',
  '→',
];
const gamepad: Record<string, Binding> = {
  Pad0: { t: 'act', k: 'jump' },
  Pad1: { t: 'act', k: 'loot' },
  Pad2: { t: 'act', k: 'attack' },
  Pad3: { t: 'act', k: 'talk' },
  Pad4: { t: 'win', k: 'items' },
  Pad5: { t: 'win', k: 'skills' },
  Pad8: { t: 'act', k: 'map' },
  Pad9: { t: 'win', k: 'menu' },
  Pad12: { t: 'act', k: 'up' },
  Pad13: { t: 'act', k: 'down' },
  Pad14: { t: 'act', k: 'left' },
  Pad15: { t: 'act', k: 'right' },
};
export const defaults: Record<string, Binding> = {
  KeyA: { t: 'act', k: 'left' },
  KeyD: { t: 'act', k: 'right' },
  KeyW: { t: 'act', k: 'up' },
  KeyS: { t: 'act', k: 'down' },
  KeyX: { t: 'act', k: 'attack' },
  ControlLeft: { t: 'act', k: 'attack' },
  ControlRight: { t: 'act', k: 'attack' },
  Space: { t: 'act', k: 'jump' },
  KeyZ: { t: 'act', k: 'loot' },
  KeyE: { t: 'act', k: 'talk' },
  KeyM: { t: 'act', k: 'map' },
  KeyR: { t: 'act', k: 'sit' },
  KeyH: { t: 'item', id: 2000000, name: 'Red Potion' },
  KeyJ: { t: 'item', id: 2000003, name: 'Blue Potion' },
  KeyI: { t: 'win', k: 'items' },
  KeyQ: { t: 'win', k: 'equip' },
  KeyC: { t: 'win', k: 'stats' },
  KeyK: { t: 'win', k: 'skills' },
  KeyL: { t: 'win', k: 'quests' },
  KeyP: { t: 'win', k: 'friends' },
  KeyG: { t: 'win', k: 'guild' },
  KeyO: { t: 'win', k: 'settings' },
  KeyB: { t: 'win', k: 'keys' },
  Backquote: { t: 'win', k: 'admin' },
  F1: { t: 'win', k: 'help' },
  ...gamepad,
  // The client's row of expressions, one along: F1 is Help here.
  ...Object.fromEntries([2, 3, 4, 5, 6, 7, 1].map((n, i) => [`F${i + 2}`, { t: 'face', n } as Binding])),
};

/** The eight keys shown in the quick slot beside the status bar. */
export const dock = ['KeyH', 'KeyJ', 'KeyV', 'KeyF', 'Digit1', 'Digit2', 'Digit3', 'Digit4'];

/** The Key setting window's keyboard, row by row. */
export const layout: string[][] = [
  Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
  ['Backquote', ...'1234567890'.split('').map((d) => 'Digit' + d), 'Minus', 'Equal'],
  [...'QWERTYUIOP'.split('').map((k) => 'Key' + k), 'BracketLeft', 'BracketRight'],
  [...'ASDFGHJKL'.split('').map((k) => 'Key' + k), 'Semicolon', 'Quote'],
  ['ShiftLeft', ...'ZXCVBNM'.split('').map((k) => 'Key' + k), 'Comma', 'Period', 'Slash'],
  ['ControlLeft', 'Space', 'ControlRight'],
];

const names: Record<string, string> = {
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  ShiftLeft: 'Shift',
  ShiftRight: 'Shift',
  ControlLeft: 'Ctrl',
  ControlRight: 'Ctrl',
  Space: 'Space',
};
/** A short label for a key code, such as "X", "1", "Ctrl" or "`". */
export function label(code: string) {
  if (code.startsWith('Pad')) return 'Pad ' + padNames[Number(code.slice(3))];
  if (names[code]) return names[code];
  const m = /^(?:Key|Digit|Numpad)(.+)$/.exec(code);
  return m ? m[1]! : code;
}

export function isBinding(value: unknown): value is Binding {
  if (!value || typeof value !== 'object') return false;
  const b = value as Binding;
  switch (b.t) {
    case 'act':
      return typeof b.k === 'string' && Object.hasOwn(actNames, b.k);
    case 'win':
      return typeof b.k === 'string' && Object.hasOwn(winNames, b.k);
    case 'item':
    case 'skill':
      return (
        Number.isInteger(b.id) &&
        b.id > 0 &&
        b.id <= 2147483647 &&
        (b.t !== 'item' || b.name === undefined || typeof b.name === 'string')
      );
    case 'face':
      return Number.isInteger(b.n) && b.n > 0 && b.n <= faces.length;
    case 'macro':
      return Number.isInteger(b.n) && b.n >= 0 && b.n < macroCount;
    default:
      return false;
  }
}

export const bindable = (code: string) =>
  /^[A-Z][a-zA-Z0-9]{0,31}$/.test(code) &&
  !(code in fixed) &&
  (!code.startsWith('Pad') || padLayout.some((row) => row.includes(code)));

function validMap(value: unknown): value is Record<string, Binding> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.entries(value).every(([code, b]) => bindable(code) && isBinding(b))
  );
}

export class Keymap {
  private map: Record<string, Binding> = { ...defaults };
  private owner = '';
  private jumpAssist = true;
  get bufferJumps() {
    return this.jumpAssist;
  }
  set bufferJumps(enabled: boolean) {
    this.jumpAssist = enabled;
    this.save();
  }
  load(owner: string) {
    this.jumpAssist = true;
    this.owner = owner;
    this.map = { ...defaults };
    try {
      const saved = localStorage.getItem('razzle.keys.v2.' + owner);
      if (saved) this.restore(saved, false);
      else {
        const old: unknown = JSON.parse(localStorage.getItem('razzle.keys.v1.' + owner) ?? 'null');
        if (validMap(old)) {
          // Movement used to be fixed. Preserve the old character's custom keys.
          this.map = {
            ...old,
            ...gamepad,
            KeyA: defaults.KeyA!,
            KeyD: defaults.KeyD!,
            KeyW: defaults.KeyW!,
            KeyS: defaults.KeyS!,
          };
        }
      }
    } catch {
      // Keep the defaults when storage is unavailable or the save is damaged.
    }
  }
  serialize() {
    return JSON.stringify({ version: 2, bindings: this.map, bufferJumps: this.jumpAssist });
  }
  restore(text: string, save = true) {
    try {
      const file = JSON.parse(text) as { version: unknown; bindings: unknown; bufferJumps?: boolean };
      if (file.version !== 2 || !validMap(file.bindings)) return false;
      if (file.bufferJumps !== undefined && typeof file.bufferJumps !== 'boolean') return false;
      this.jumpAssist = file.bufferJumps ?? true;
      this.map = file.bindings;
      if (save) this.save();
      return true;
    } catch {
      return false;
    }
  }
  private save() {
    try {
      localStorage.setItem('razzle.keys.v2.' + this.owner, this.serialize());
    } catch {
      // Bindings still work for this visit.
    }
  }
  get(code: string): Binding | undefined {
    return Object.hasOwn(this.map, code) ? this.map[code] : undefined;
  }
  set(code: string, b: Binding | undefined) {
    if (!bindable(code)) return;
    if (b) this.map[code] = b;
    else delete this.map[code];
    this.save();
  }
  reset() {
    this.jumpAssist = true;
    this.map = { ...defaults };
    this.save();
  }
  /** The keys bound to the same thing, for showing a key next to a window or skill. */
  keysFor(match: (b: Binding) => boolean) {
    return Object.keys(this.map).filter((code) => match(this.map[code]!));
  }
}

export const same = (a: Binding, b: Binding) =>
  a.t === b.t &&
  (a.t === 'act' || a.t === 'win'
    ? a.k === (b as typeof a).k
    : a.t === 'face' || a.t === 'macro'
      ? a.n === (b as typeof a).n
      : a.id === (b as typeof a).id);

/** A skill macro: up to three skills cast one after another from one key. */
export interface Macro {
  name: string;
  skills: number[];
  /** Tell the party the macro's name when it runs. */
  party: boolean;
}
export const macroCount = 5;
export const macroLength = 3;
/** Each character's macros, kept in the browser like their keys. */
export class Macros {
  list: Macro[] = [];
  private owner = '';
  load(owner: string) {
    this.owner = owner;
    this.list = [];
    try {
      const saved = JSON.parse(localStorage.getItem('razzle.macros.v1.' + owner) ?? '[]') as Macro[];
      if (Array.isArray(saved)) this.list = saved;
    } catch {
      // Start empty when storage is unavailable or the save is damaged.
    }
    this.list = Array.from({ length: macroCount }, (_, i) => {
      const m = this.list[i];
      return {
        name: typeof m?.name === 'string' ? m.name.slice(0, 16) : '',
        skills: Array.isArray(m?.skills) ? m.skills.filter(Number.isInteger).slice(0, macroLength) : [],
        party: !!m?.party,
      };
    });
  }
  save() {
    try {
      localStorage.setItem('razzle.macros.v1.' + this.owner, JSON.stringify(this.list));
    } catch {
      // Macros still work for this visit.
    }
  }
}
