// Pieces that many windows share: pictures, names, portraits and amounts.
import type { Worn } from './state.ts';
import * as art from './art.ts';
import { button, node } from './page.ts';
import { standIn } from './icons.ts';
import { hero } from './sprites.ts';

export const jobs: Record<number, string> = {
  0: 'Beginner',
  100: 'Warrior',
  110: 'Fighter',
  111: 'Crusader',
  112: 'Hero',
  120: 'Page',
  121: 'White Knight',
  122: 'Paladin',
  130: 'Spearman',
  131: 'Dragon Knight',
  132: 'Dark Knight',
  200: 'Magician',
  210: 'Wizard (F/P)',
  211: 'Mage (F/P)',
  212: 'Arch Mage (F/P)',
  220: 'Wizard (I/L)',
  221: 'Mage (I/L)',
  222: 'Arch Mage (I/L)',
  230: 'Cleric',
  231: 'Priest',
  232: 'Bishop',
  300: 'Bowman',
  310: 'Hunter',
  311: 'Ranger',
  312: 'Bowmaster',
  320: 'Crossbowman',
  321: 'Sniper',
  322: 'Marksman',
  400: 'Thief',
  410: 'Assassin',
  411: 'Hermit',
  412: 'Night Lord',
  420: 'Bandit',
  421: 'Chief Bandit',
  422: 'Shadower',
  500: 'GM',
  900: 'GM',
};

export const pngPath = (src: string) =>
  '/wz/png/' + src.split('/').map(encodeURIComponent).join('/') + art.artQuery();

// Frames, headers, slots, labels and buttons are CSS so they stay sharp at any
// size. Only item and skill icons and NPC portraits come from the client art.

export function picture(src: string) {
  const img = node('img');
  img.alt = '';
  img.src = pngPath(src);
  return img;
}

/** A drawn picture for what the client has none of. */
function spare(id: number, skill = false) {
  const img = node('img');
  img.alt = '';
  void standIn(id, skill).then((url) => (img.src = url));
  return img;
}

export function iconOf(id: number, into: HTMLElement) {
  void art
    .ready<art.Sprite[]>(`/wz/icon/${id}.json`)
    .then((f) => into.prepend(f?.[0] ? picture(f[0].src) : spare(id)));
}

export function skillPicture(id: number) {
  if (!art.available) return spare(id, true);
  const img = picture(skillIcon(id));
  img.onerror = () => {
    img.onerror = null;
    void standIn(id, true).then((url) => (img.src = url));
  };
  return img;
}

export function frame(cls: string, title: string) {
  const w = node('section', '', 'w ' + cls);
  w.append(node('header', title));
  return w;
}

export function clientButton(label: string, click: () => void, tone = 'orange') {
  return button(label, click, 'cb ' + tone);
}

/** The drawn hero, standing where a portrait's character would. */
export function drawHero(canvas: HTMLCanvasElement, style: number, npc = false) {
  const c = canvas.getContext('2d')!,
    k = canvas.width / 44;
  c.setTransform(k, 0, 0, k, canvas.width / 2, canvas.height - 6 * k);
  c.imageSmoothingEnabled = false;
  hero(c, style, false, 0, 0, npc);
}

// Draw the player's standing look at twice the field size into a square canvas.
export function drawPortrait(canvas: HTMLCanvasElement, me: Worn, attempt = 0) {
  const l = art.look(me.look);
  const c = canvas.getContext('2d')!;
  if (!art.available) return drawHero(canvas, me.style);
  if (l) {
    // 80 field units across, feet near the bottom whatever the aspect.
    const k = canvas.width / 80,
      h = canvas.height / k;
    c.setTransform(k, 0, 0, k, 0, 0);
    c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, 80, h);
    if (art.drawLook(c, l, l.stand, 0, 40, h - 6, true)) return;
  }
  if (attempt < 40) setTimeout(() => canvas.isConnected && drawPortrait(canvas, me, attempt + 1), 100);
}

const skillIcon = (id: number) =>
  `Skill/${String(Math.floor(id / 10000)).padStart(3, '0')}.img/skill/${String(id).padStart(7, '0')}/icon`;

export function mesos(n: number) {
  const b = node('span', '', 'price');
  b.append(node('i', '', 'coin'), n.toLocaleString());
  return b;
}

export function qtyBox(max: number, label: string) {
  const n = node('input');
  n.type = 'number';
  n.min = '1';
  n.max = String(Math.max(1, max));
  n.value = '1';
  n.setAttribute('aria-label', label);
  n.onfocus = () => n.select();
  return n;
}

export const jobName = (job: number) => jobs[job] ?? 'Adventurer';

export const mesoText = (n: number) => n.toLocaleString('en') + ' mesos';

/** Short costs for buttons: 500K, 1.5M. */
export const shortMesos = (n: number) =>
  (n >= 1e6 ? +(n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? +(n / 1e3).toFixed(1) + 'K' : String(n)) +
  ' mesos';

export const when = (t: number) =>
  new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
