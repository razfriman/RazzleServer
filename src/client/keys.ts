// Key bindings: what each key does, saved per character in this browser.
// Any key outside the fixed movement and system keys can hold an action, a
// window, a skill or an item such as a potion.

export type ActKey = 'attack' | 'jump' | 'loot' | 'talk' | 'sit' | 'map';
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
  KeyA: 'Move',
  KeyD: 'Move',
  KeyW: 'Up',
  KeyS: 'Down',
  Enter: 'Chat',
  Escape: 'Menu',
  Tab: '',
};

export const defaults: Record<string, Binding> = {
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
  if (names[code]) return names[code];
  const m = /^(?:Key|Digit|Numpad)(.+)$/.exec(code);
  return m ? m[1]! : code;
}

export class Keymap {
  private map: Record<string, Binding> = { ...defaults };
  private owner = '';
  load(owner: string) {
    this.owner = owner;
    this.map = { ...defaults };
    try {
      const saved = localStorage.getItem('razzle.keys.v1.' + owner);
      if (saved) {
        this.map = JSON.parse(saved) as Record<string, Binding>;
        // Windows, actions and expressions added since the save get their default key when it is free.
        const held = Object.values(this.map);
        for (const [code, b] of Object.entries(defaults))
          if (b.t !== 'item' && !held.some((h) => same(h, b)) && !this.map[code]) this.map[code] = b;
      }
    } catch {
      // Keep the defaults when storage is unavailable or the save is damaged.
    }
  }
  private save() {
    try {
      localStorage.setItem('razzle.keys.v1.' + this.owner, JSON.stringify(this.map));
    } catch {
      // Bindings still work for this visit.
    }
  }
  get(code: string): Binding | undefined {
    return this.map[code];
  }
  set(code: string, b: Binding | undefined) {
    if (code in fixed) return;
    if (b) this.map[code] = b;
    else delete this.map[code];
    this.save();
  }
  reset() {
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
  ('k' in a
    ? a.k === (b as typeof a).k
    : 'n' in a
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
