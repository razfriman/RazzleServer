import type { Actor, Companion, Frame, MapView, Point, ReactorView } from '../browser/messages.ts';
import type { SnowballView } from '../game/gmevents.ts';
import { hero, monster, petSprite, treasure } from './sprites.ts';
import * as art from './art.ts';
import { figures, measure, words } from './kept.ts';
import { fitWindow } from './screen.ts';
import { Sharpness } from './sharpness.ts';
import { Turf, type Piece } from './turf.ts';
import { music, sfx } from './sound.ts';
import type { Minimap } from './minimap.ts';
import { drawEmblem } from './emblem.ts';
import type { Predictor } from './predict.ts';
import { faceTime } from './faces.ts';
import type { Sprite } from '../wz/assets.ts';
import type { MobShow } from '../game/mobai.ts';
const mobSound = (template: number, kind: string) => `Mob/${String(template).padStart(7, '0')}/${kind}`;
/** Where a monster skill's art lives, by its level. */
const mobSkillArt = (skill: number, level: number) => `Skill/MobSkill.img/${skill}/level/${level}`;
/** A monster skill holding a player: its art loops over them. */
function ailments(c: Pen, list: [number, number][], x: number, y: number, now: number) {
  for (const [skill, level] of list) {
    const frames = art.frames(`${mobSkillArt(skill, level)}/affected`);
    if (frames?.length) art.animate(c, frames, now, x, y - 70, false);
  }
}
type Pen = CanvasRenderingContext2D;
function label(c: Pen, text: string, x: number, y: number, fg = '#fff', bg = '#152538dc') {
  words.keep(c, 'label' + fg + bg + text, x, y, () => {
    const font = '900 14px Nunito, sans-serif';
    const width = Math.ceil(measure(font, text)) + 16;
    return {
      left: -width / 2,
      top: -15,
      width,
      height: 21,
      paint(c) {
        c.fillStyle = bg;
        c.beginPath();
        c.roundRect(-width / 2, -15, width, 21, 6);
        c.fill();
        c.font = font;
        c.textAlign = 'center';
        c.fillStyle = fg;
        c.fillText(text, 0, 0);
      },
    };
  });
}
// The original client's small square name tag below a character.
function tag(c: Pen, text: string, x: number, y: number, fg = '#fff') {
  words.keep(c, 'tag' + fg + text, x, y, () => {
    const font = '700 12px Nunito, sans-serif';
    const width = Math.ceil(measure(font, text)) + 8;
    return {
      left: -width / 2,
      top: 0,
      width,
      height: 16,
      paint(c) {
        c.fillStyle = '#000000a8';
        c.fillRect(-width / 2, 0, width, 16);
        c.font = font;
        c.textAlign = 'center';
        c.fillStyle = fg;
        c.fillText(text, 0, 12);
      },
    };
  });
}
/**
 * A stall's sign above its owner: the permit's icon, the title and how many
 * shoppers are inside. Returns the box it covers, for clicks.
 */
function stallSign(
  c: Pen,
  title: string,
  permit: number,
  inside: number,
  x: number,
  y: number,
  game = false,
) {
  const icon = art.icon(permit)?.[0];
  const text = Math.ceil(measure('800 13px Nunito, sans-serif', title));
  const iconW = Math.min(icon?.w ?? 22, 26);
  const w = text + iconW + (game && inside >= 3 ? 74 : 52),
    h = 30;
  const key = ['sign', !!icon && !!art.image(icon.src), permit, inside, game, title].join();
  words.keep(c, key, x, y, () => ({
    left: -w / 2 - 2,
    top: -h - 2,
    width: w + 4,
    height: h + 10,
    paint: (c) => paintSign(c, title, icon, inside, game, w, h, text),
  }));
  return { x: x - w / 2, y: y - h, w, h };
}
function paintSign(
  c: Pen,
  title: string,
  icon: Sprite | undefined,
  inside: number,
  game: boolean,
  w: number,
  h: number,
  text: number,
) {
  const left = -w / 2,
    top = -h,
    iconW = Math.min(icon?.w ?? 22, 26);
  const fill = c.createLinearGradient(0, top, 0, top + h);
  fill.addColorStop(0, game ? '#f3fbff' : '#fffaf0');
  fill.addColorStop(1, game ? '#cfe9ff' : '#ffe7b3');
  c.fillStyle = '#5b3a1a55';
  c.beginPath();
  c.roundRect(left + 1, top + 3, w, h, 9);
  c.fill();
  c.fillStyle = fill;
  c.strokeStyle = game ? '#3f7fd6' : '#d98b1c';
  c.lineWidth = 2;
  c.beginPath();
  c.roundRect(left, top, w, h, 9);
  c.fill();
  c.stroke();
  // The pointer from the sign down to its owner.
  c.fillStyle = game ? '#3f7fd6' : '#d98b1c';
  c.beginPath();
  c.moveTo(-6, top + h);
  c.lineTo(6, top + h);
  c.lineTo(0, top + h + 7);
  c.fill();
  // Icons carry their own origin, so place the picture's box rather than its origin.
  if (icon)
    art.draw(c, icon, left + 8 - icon.x, top + Math.round((h - Math.min(icon.h, 26)) / 2) - icon.y);
  const textX = left + 14 + iconW;
  c.font = '800 13px Nunito, sans-serif';
  c.textAlign = 'left';
  c.fillStyle = game ? '#123a6b' : '#4a2a0c';
  c.fillText(title, textX, top + 20);
  c.font = '800 11px Nunito, sans-serif';
  // A game room shows its seats (1/2, 2/2) or that a game is on; a stall its shoppers.
  const full = game ? inside >= 2 : inside >= 3;
  c.fillStyle = full ? '#c2410c' : game ? '#2f5f9e' : '#8a5a1f';
  c.fillText(
    game ? (inside >= 3 ? 'Playing' : `${inside}/2`) : `${inside}/3`,
    textX + text + 6,
    top + 20,
  );
}
/** A guild's name under a member's, with its emblem to the left as the client shows it. */
function guildTag(c: Pen, g: NonNullable<Actor['guild']>, x: number, y: number) {
  words.keep(c, 'guild' + g.join(), x, y, () => {
    const [name, shape, back, mark, colour] = g;
    const font = '700 12px Nunito, sans-serif';
    const emblem = shape !== undefined && back && mark !== undefined && colour;
    const text = Math.ceil(measure(font, name)) + 8;
    const width = text + (emblem ? 20 : 0);
    const left = -width / 2;
    return {
      left,
      top: 0,
      width,
      height: 16,
      paint(c) {
        c.fillStyle = '#000000a8';
        c.fillRect(left, 0, width, 16);
        if (emblem) drawEmblem(c, { shape, back, mark, color: colour }, left + 2, 1, 14);
        c.font = font;
        c.textAlign = 'center';
        c.fillStyle = '#ffe9a8';
        c.fillText(name, left + (emblem ? 20 : 0) + text / 2, 12);
      },
    };
  });
}
/** A quest badge over an NPC: gold ! for a new quest, grey ? in progress, glowing gold ? to turn in. */
function questMark(c: Pen, mark: 'new' | 'busy' | 'ready', x: number, y: number, now: number) {
  const r = 13,
    out = r * 2.2;
  words.keep(c, 'quest' + mark, x, y + Math.sin(now / 260) * 3, () => ({
    left: -out,
    top: -out,
    width: out * 2,
    height: out * 2,
    paint: (c) => paintMark(c, mark, r),
  }));
}
function paintMark(c: Pen, mark: 'new' | 'busy' | 'ready', r: number) {
  const gold = mark !== 'busy';
  if (mark === 'ready') {
    const glow = c.createRadialGradient(0, 0, 4, 0, 0, r * 2.2);
    glow.addColorStop(0, '#ffe58a99');
    glow.addColorStop(1, '#ffe58a00');
    c.fillStyle = glow;
    c.beginPath();
    c.arc(0, 0, r * 2.2, 0, Math.PI * 2);
    c.fill();
  }
  const fill = c.createLinearGradient(0, -r, 0, r);
  fill.addColorStop(0, gold ? '#fff3b0' : '#f4f6fa');
  fill.addColorStop(1, gold ? '#f0a419' : '#9aa6b8');
  c.fillStyle = fill;
  c.strokeStyle = gold ? '#7a4300' : '#3f4a5c';
  c.lineWidth = 2.5;
  c.beginPath();
  c.arc(0, 0, r, 0, Math.PI * 2);
  c.fill();
  c.stroke();
  c.fillStyle = gold ? '#6b3500' : '#323b4a';
  c.font = '900 18px Nunito, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(mark === 'new' ? '!' : '?', 0, 1.5);
}
/** A monster's HP bar: a dark rounded frame with a fill from green to red. */
function hpBar(c: Pen, x: number, y: number, frac: number, width = 54) {
  // Half a unit is finer than the eye follows, and few enough lengths to keep.
  const f = Math.max(0, Math.min(1, frac)),
    fill = Math.max(2, Math.round(width * f * 2) / 2);
  const tone = f > 0.5 ? 0 : f > 0.2 ? 1 : 2;
  const box = { left: -width / 2 - 2, top: -2, width: width + 4, height: 9 };
  const paint = (c: Pen) => {
    c.fillStyle = '#0b1424d9';
    c.beginPath();
    c.roundRect(box.left, box.top, box.width, box.height, 4);
    c.fill();
    const g = c.createLinearGradient(0, 0, 0, 5);
    const [top, bottom] = [
      ['#a6f07a', '#4bb83a'],
      ['#ffd86b', '#e59b1c'],
      ['#ff8c7a', '#d8352a'],
    ][tone]!;
    g.addColorStop(0, top!);
    g.addColorStop(1, bottom!);
    c.fillStyle = g;
    c.beginPath();
    c.roundRect(-width / 2, 0, fill, 5, 2.5);
    c.fill();
  };
  words.keep(c, ['hp', tone, fill, width].join(), x, y, () => ({ ...box, paint }));
}
/** Combo orbs circle the warrior: the skill's own orb art, else a golden glow. */
function comboOrbs(c: Pen, n: number, x: number, y: number, now: number) {
  // Frame 0 is the burst as Combo Attack starts; the rest are an orb's swirl.
  const frames = art.frames('Skill/111.img/skill/1111002/state')?.slice(1);
  for (let i = 0; i < n; i++) {
    const a = now / 700 + (i * Math.PI * 2) / n;
    const ox = x + Math.cos(a) * 46,
      oy = y - 34 + Math.sin(a) * 16;
    c.globalAlpha = Math.sin(a) < 0 ? 0.65 : 1;
    if (frames?.length) art.animate(c, frames, now + i * 90, ox, oy, false);
    else {
      const g = c.createRadialGradient(ox - 1.5, oy - 1.5, 0.5, ox, oy, 7);
      g.addColorStop(0, '#fffbe0');
      g.addColorStop(0.45, '#ffc83d');
      g.addColorStop(1, 'rgba(255,140,0,0)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(ox, oy, 7, 0, Math.PI * 2);
      c.fill();
    }
  }
  c.globalAlpha = 1;
}
function shadow(c: Pen, x: number, y: number) {
  figures.keep(c, 'shadow', x, y, () => ({
    left: -23,
    top: -5,
    width: 46,
    height: 10,
    paint(c) {
      c.fillStyle = '#232b3544';
      c.beginPath();
      c.ellipse(0, 0, 23, 5, 0, 0, 2 * Math.PI);
      c.fill();
    },
  }));
}
// Tile the actual sloping footholds. Decoration is seeded by position so it stays still as the camera moves.
function ledge(c: Pen, x: number, y: number, x2: number, y2: number, id: number) {
  const w = x2 - x;
  c.save();
  c.translate(x, y);
  c.transform(1, (y2 - y) / w, 0, 1, 0, 0);
  const band = (dy: number, h: number, color: string) => {
    c.fillStyle = color;
    c.fillRect(0, dy, w + 1, h);
  };
  band(0, 31, '#573630');
  band(10, 17, '#955039');
  band(14, 7, '#b86d41');
  band(0, 14, '#295d3a');
  band(-2, 12, '#509834');
  band(-3, 8, '#90cf24');
  band(-4, 4, '#e2f866');
  for (let i = 0; i < w; i += 7) {
    const v = Math.abs((id * 91 + i * 37) % 53);
    c.fillStyle = v % 2 ? '#7a4831' : '#db9353';
    c.fillRect(i, 17 + (v % 7), 5, 3);
    c.fillStyle = '#264e3c';
    c.fillRect(i, 10, 6, v % 10);
    c.fillStyle = '#498832';
    c.fillRect(i, 7, 6, v % 10);
    c.fillStyle = '#91d12c';
    c.fillRect(i, 2, 6, v % 9);
    c.fillStyle = '#dffa76';
    c.fillRect(i, -3 - (v % 5), 3, 5);
    if (v < 3) {
      c.fillStyle = '#548728';
      c.fillRect(i, -14, 3, 11);
      c.fillStyle = id % 2 ? '#fff9cc' : '#ffadbb';
      c.fillRect(i - 4, -15, 11, 5);
      c.fillRect(i - 1, -18, 5, 11);
      c.fillStyle = '#ffb019';
      c.fillRect(i, -14, 3, 3);
    }
  }
  c.restore();
}
// Drops take this long to fly out of a monster and rise this high above the line.
type Mob = Frame['mobs'][number];
// Consecutive wire frames share arrays until that group actually changes.
function index<T extends { id: number }>(
  items: T[],
  previous: T[] | undefined,
  prior: Map<number, T> | undefined,
) {
  if (items === previous && prior) return prior;
  const entries = new Map<number, T>();
  for (const item of items) entries.set(item.id, item);
  return entries;
}
interface Snap {
  t: number;
  players: Map<number, Actor>;
  mobs: Map<number, Mob>;
  companions: Map<number, Companion>;
}
/** How far behind the newest snapshot the view runs, in milliseconds, so there
 * is always a later one to move toward: at least one of the server's steps, and
 * more on a connection whose messages arrive unevenly. */
const tickMs = 1000 / 30,
  leastDelay = 50,
  mostDelay = 220;
/** How long a chat balloon stays over its speaker. */
const balloonTime = 5000;
/** A line of chat over a player's head, in the client's style: a rounded box with a tail. */
function balloon(c: Pen, lines: string[], x: number, y: number, mine: boolean) {
  words.keep(c, 'say' + mine + lines.join('\n'), x, y, () => {
    const font = '700 13px Nunito, sans-serif';
    const width = Math.ceil(Math.max(28, ...lines.map((l) => measure(font, l)))) + 18,
      height = lines.length * 16 + 11,
      top = -height - 8,
      left = -width / 2;
    return {
      left: left - 2,
      top: top - 2,
      width: width + 4,
      height: height + 12,
      paint(c) {
        c.beginPath();
        c.roundRect(left, top, width, height, 8);
        c.moveTo(-6, top + height - 0.5);
        c.lineTo(0, top + height + 7);
        c.lineTo(6, top + height - 0.5);
        c.lineJoin = 'round';
        c.lineWidth = 2.5;
        c.strokeStyle = mine ? '#8a6424' : '#3b5a78';
        c.stroke();
        c.fillStyle = mine ? '#fffbe9' : '#fbfdff';
        c.fill();
        c.font = font;
        c.textAlign = 'center';
        c.fillStyle = '#25313d';
        lines.forEach((l, i) => c.fillText(l, 0, top + 18 + i * 16));
      },
    };
  });
}
/** A number or word that jumps off whoever was hit. */
function popup(c: Pen, text: string, color: string, x: number, y: number) {
  words.keep(c, 'pop' + color + text, x, y, () => {
    const font = '1000 25px Nunito';
    const width = Math.ceil(measure(font, text)) + 8;
    return {
      left: -width / 2,
      top: -28,
      width,
      height: 40,
      paint(c) {
        c.font = font;
        c.textAlign = 'center';
        c.strokeStyle = '#522233';
        c.lineWidth = 5;
        c.lineJoin = 'round';
        c.fillStyle = color;
        c.strokeText(text, 0, 0);
        c.fillText(text, 0, 0);
      },
    };
  });
}
/** A stretch of drawn turf, as part of the ground. */
function ground(line: MapView['lines'][number]) {
  return {
    left: line.x - 6,
    top: Math.min(line.y, line.y2) - 22,
    right: line.x2 + 12,
    bottom: Math.max(line.y, line.y2) + 36,
    draw: (c: Pen) => ledge(c, line.x, line.y, line.x2, line.y2, line.id),
  };
}
const dropFlight = 600,
  dropArc = 60;
/** The original scenery has no pixels for platforms built in the editor. */
function additions(field: MapView) {
  const start = field.overlay;
  if (!start) return;
  const pieces: Piece[] = field.lines.slice(start.lines).map(ground);
  function vertical(x: number, top: number, bottom: number, kind: 'rope' | 'ladder' | 'wall') {
    pieces.push({
      left: x - 14,
      right: x + 14,
      top,
      bottom,
      draw(c) {
        const height = bottom - top;
        const beam = (x: number, width: number) => {
          c.fillStyle = '#55372a';
          c.fillRect(x, top, width, height);
          c.fillStyle = '#e0a45e';
          c.fillRect(x + 1, top, width - 3, height);
        };
        if (kind === 'ladder') {
          for (let y = top + 6; y < bottom - 4; y += 14) {
            c.fillStyle = '#603923';
            c.fillRect(x - 10, y, 20, 5);
            c.fillStyle = '#efbf76';
            c.fillRect(x - 10, y, 20, 3);
          }
          beam(x - 12, 5);
          beam(x + 7, 5);
        } else if (kind === 'rope') beam(x - 2, 5);
        else beam(x - 6, 12);
      },
    });
  }
  for (const [x, y1, y2] of field.walls.slice(start.walls)) vertical(x, y1, y2, 'wall');
  for (const l of field.ladders.slice(start.ladders))
    vertical(l.x, l.y1, l.y2, l.rope ? 'rope' : 'ladder');
  return new Turf(pieces);
}
interface MobState {
  x: number;
  y: number;
  right: boolean;
  hp: number;
  hit: number;
  template: number;
  /** The action the server reports and when it began, to start its animation. */
  act: Mob['act'];
  since: number;
  /** The least damage that makes it flinch. */
  pushed: number;
}
const hatTiming = new WeakMap<Sprite[], Sprite[]>();
/** A pet's hat frames with the pet's own frame timing, made once per pair. */
function timed(hat: Sprite[], pet: Sprite[]) {
  let out = hatTiming.get(hat);
  if (!out) hatTiming.set(hat, (out = hat.map((f, i) => ({ ...f, delay: pet[i]?.delay ?? f.delay }))));
  return out;
}

export class Scene {
  private canvas: HTMLCanvasElement;
  private ctx: Pen;
  /** The canvas for words and bars, above the art's and always as fine as the screen. */
  private readonly inked: HTMLCanvasElement;
  private readonly ink: Pen;
  private backdrop = new Image();
  private field?: MapView;
  /** Drawn each frame with everyone's position, when present. */
  minimap?: Minimap;
  /** Quest badges by NPC template, from the quest log. */
  marks: Record<string, 'new' | 'busy' | 'ready'> = {};
  private frame?: Frame;
  private positions = new Map<number, Point>();
  /** Whether a boss health bar is on screen, which moves the clock down. */
  private bossShown = false;
  /** When each player's attack began, and the skill it used. */
  private swings = new Map<number, { start: number; skill?: number }>();
  /** Skill animations in flight: on a caster (following them), a projectile, or a hit. */
  private effects: {
    frames: art.Sprite[];
    start: number;
    at: Point;
    to?: Point;
    travel?: number;
    follow?: number;
    flip: boolean;
  }[] = [];
  private mobs = new Map<number, MobState>();
  /** Where each stall's sign was drawn, by its owner, for clicks. */
  private signs = new Map<string, { x: number; y: number; w: number; h: number }>();
  /** When each pet's or summon's current action began, to start its animation. */
  private acts = new Map<number, { act: string; since: number }>();
  private drops = new Map<number, { start: number; from?: Point }>();
  /** Coconut Harvest: each touched coconut's look (1 shaken, 2 fallen, 3 burst), hits, and when it last changed. */
  private nuts = new Map<string, { state: number; hits: number; since: number }>();
  /** Snowball's lanes, from the server, and where each ball was drawn last, to roll it smoothly. */
  private snow?: SnowballView;
  private rolled = [0, 0];
  snowball(view: SnowballView | undefined) {
    if (!view) this.rolled = [0, 0];
    this.snow = view;
  }
  /** Coconut Harvest's coconuts, from the server; none ends the round. */
  coconuts(list: readonly (readonly [string, number, number])[] | undefined) {
    if (!list) return this.nuts.clear();
    const now = performance.now();
    for (const [name, state, hits] of list) {
      const was = this.nuts.get(name);
      if (was && was.state === state && was.hits === hits) continue;
      this.nuts.set(name, { state, hits, since: now });
      // Each coconut look carries the client's own sound for its hit, burst and fall.
      if (was?.state !== state || was.hits !== hits)
        sfx(
          state === 2
            ? 'Field/Coconut/Fall'
            : state === 3
              ? 'Field/Coconut/Broken'
              : 'Field/Coconut/Hit',
        );
    }
  }
  /** Reactors by id, with the state a hit left and when, to play its hit animation. */
  private reactors = new Map<number, ReactorView & { from: number; since: number }>();
  private taken: (Frame['drops'][number] & { by: number; start: number })[] = [];
  private dying: (MobState & { start: number })[] = [];
  /** Moves this player's own character ahead of the server, when the page has one running. */
  predictor?: Predictor;
  private balloons = new Map<number, { lines: string[]; start: number }>();
  /** Faces being pulled, by player. */
  private expressions = new Map<number, { face: string; start: number }>();
  /** What a pet does and says in answer to its owner, by the pet's id. */
  private answers = new Map<number, { act: string; lines: string[]; start: number }>();
  /** Whether the station's ship is in, and since when, if that was seen to happen. */
  private ship?: { docked: boolean; since: number };
  setShip(docked: boolean) {
    this.ship = { docked, since: this.ship ? performance.now() : -Infinity };
  }
  express(id: number, face: string) {
    this.expressions.set(id, { face, start: performance.now() });
  }
  /** Someone tried an upgrade scroll: the client's burst over them, and its sound. */
  scrolled(id: number, success: boolean) {
    const at = this.positions.get(id);
    if (!at) return;
    const name = success ? 'Success' : 'Failure';
    sfx('Game/Enchant' + name);
    void art.framesReady('Effect/BasicEff.img/Enchant/' + name).then((frames) => {
      if (frames.length)
        this.effects.push({ frames, start: performance.now(), at, follow: id, flip: false });
    });
  }
  petSays(owner: number, act: string, text: string, petId = owner * 4) {
    this.answers.set(petId, { act, lines: this.wrap(text), start: performance.now() });
  }
  private pops: { text: string; at: Point; start: number; color: string }[] = [];
  private camera?: Point;
  /** Draw a coconut someone has hit, unless it hangs still again. True when nothing more is to be drawn. */
  private shaken(c: Pen, s: art.MapScene, { nut, x, y, flip }: art.Piece, now: number) {
    const state = this.nuts.get(nut!.name);
    const look = state && s.nuts?.[nut!.look];
    if (!look) return false;
    // A shaken coconut plays its hit once; a fallen or burst one plays out, then is gone.
    const anim = state.state === 2 ? look.fall : state.state === 3 ? look.burst : look.hit;
    const since = now - state.since;
    if (since >= anim.reduce((n, f) => n + Math.max(30, f.delay ?? 100), 0)) return state.state >= 2;
    art.animate(c, [art.frameAt(anim, since, false).frame], 0, x, y, flip, 1, 0.6);
    return true;
  }
  /** The client's scenery and the scene it came from, or the turf drawn without it. */
  private scenery: ReturnType<typeof art.scenery> = [];
  private sceneryOf?: art.MapScene;
  private turf?: Turf;
  private additions?: Turf;
  private sharpness = new Sharpness();
  private last = 0;
  private opened = 0;
  private tune?: number;
  private transform = { ox: 0, oy: 0, zoom: 1 };
  npcAt(x: number, y: number) {
    const { ox, oy, zoom } = this.transform;
    return this.field?.npcs.find(
      (n) => Math.abs(x / zoom - ox - n.x) < 38 && Math.abs(y / zoom - oy - n.y + 45) < 61,
    )?.id;
  }
  /** The stall or game room whose sign is under a screen point, if any, and its owner. */
  signAt(x: number, y: number) {
    const { ox, oy, zoom } = this.transform;
    const wx = x / zoom - ox,
      wy = y / zoom - oy;
    for (const [key, b] of this.signs)
      if (wx >= b.x && wx <= b.x + b.w && wy >= b.y && wy <= b.y + b.h + 8) {
        const [kind, owner] = key.split(':');
        return { kind: kind as 'stall' | 'game', owner: Number(owner) };
      }
  }
  /** The other player drawn under a screen point, if any. */
  playerAt(x: number, y: number) {
    const { ox, oy, zoom } = this.transform;
    const self = this.field?.self;
    for (const [id, p] of this.positions)
      if (id !== self && Math.abs(x / zoom - ox - p.x) < 26 && Math.abs(y / zoom - oy - p.y + 34) < 40)
        return { id, name: this.frame?.players.find((q) => q.id === id)?.name ?? '' };
  }
  private active = false;
  private snaps: Snap[] = [];
  /** Local clock minus server clock, taken from the fastest arrival. */
  private offset = Infinity;
  private arrival = 0;
  /** How late messages have lately come after the fastest, and how far behind the view runs for it. */
  private jitter = 0;
  private delay = leastDelay;
  constructor(canvas: HTMLCanvasElement, inked: HTMLCanvasElement) {
    this.inked = inked;
    this.ink = inked.getContext('2d')!;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
  }
  // Players and monsters between the two snapshots around the render time,
  // with how far each moved between them. Past the newest snapshot motion
  // continues for up to half an interval.
  private view(now: number) {
    const s = this.snaps;
    if (!s.length) return;
    const rt = now - this.offset - this.delay;
    let a = 0;
    while (a + 1 < s.length && s[a + 1]!.t <= rt) a++;
    const b = Math.min(a + 1, s.length - 1);
    if (a === b && a > 0) a--;
    const A = s[a]!,
      B = s[b]!;
    // Nothing is sent while nothing moves, so what moved after a silence did so
    // in its last step, not all through it.
    const span = Math.min(B.t - A.t, tickMs * 1.5);
    const k = span > 0 ? Math.max(0, Math.min(1.5, (rt - (B.t - span)) / span)) : 1;
    const at = <T extends Point>(to: T, from: T | undefined) =>
      from
        ? {
            p: to,
            x: from.x + (to.x - from.x) * k,
            y: from.y + (to.y - from.y) * k,
            vx: to.x - from.x,
            vy: to.y - from.y,
          }
        : { p: to, x: to.x, y: to.y, vx: 0, vy: 0 };
    const between = <T extends Point & { id: number }>(from: Map<number, T>, to: Map<number, T>) => {
      const out = [];
      for (const p of to.values()) out.push(at(p, from.get(p.id)));
      return out;
    };
    return {
      players: between(A.players, B.players),
      mobs: between(A.mobs, B.mobs),
      companions: between(A.companions, B.companions),
    };
  }
  open(field: MapView) {
    this.field = field;
    this.minimap?.open(field);
    this.sharpness.rest();
    this.turf?.close();
    this.turf = new Turf(
      (field.overlay ? field.lines.slice(0, field.overlay.lines) : field.lines).map(ground),
    );
    this.additions?.close();
    this.additions = additions(field);
    this.sceneryOf = undefined;
    this.scenery = [];
    this.frame = undefined;
    this.camera = undefined;
    this.positions.clear();
    this.snaps = [];
    this.offset = Infinity;
    this.balloons.clear();
    this.expressions.clear();
    this.answers.clear();
    this.ship = undefined;
    this.swings.clear();
    this.mobs.clear();
    this.acts.clear();
    this.drops.clear();
    this.reactors.clear();
    this.taken = [];
    this.dying = [];
    this.pops = [];
    this.effects = [];
    this.opened = performance.now();
    this.backdrop.src =
      field.id >= 260000000 && field.id <= 260000004
        ? '/saltwind.svg'
        : field.id < 100000000
          ? '/valley.webp'
          : '/woods.webp';
    this.tune = undefined;
    if (!this.active) {
      this.active = true;
      requestAnimationFrame(this.render);
    }
  }
  /** Replace the map's reactors; one whose hit count rose plays its old state's hit animation. */
  setReactors(list: ReactorView[]) {
    const now = performance.now();
    const next = new Map<number, ReactorView & { from: number; since: number }>();
    for (const r of list) {
      const old = this.reactors.get(r.id);
      const struck = !!old && r.hits > old.hits;
      next.set(r.id, {
        ...r,
        from: struck ? old.state : (old?.from ?? -1),
        since: struck ? now : (old?.since ?? 0),
      });
    }
    this.reactors = next;
  }
  stop() {
    this.active = false;
    this.turf?.close();
    this.additions?.close();
    this.turf = this.additions = undefined;
    this.sceneryOf = undefined;
    this.scenery = [];
    this.frame = undefined;
    this.snaps.length = 0;
    this.field = undefined;
    music(undefined);
  }
  update(frame: Frame) {
    const now = performance.now();
    const previous = this.frame,
      last = this.snaps.at(-1);
    this.frame = frame;
    const lag = now - frame.t;
    // Follow the fastest arrival, relax slowly for clock drift, and start over
    // when the server clock jumps.
    this.offset =
      lag - this.offset > 250 ? lag : Math.min(lag, this.offset + (now - this.arrival) * 0.002);
    this.arrival = now;
    // Late messages push the view back quickly; a steady connection brings it forward slowly.
    const late = lag - this.offset;
    this.jitter = late > this.jitter ? late : this.jitter + (late - this.jitter) * 0.004;
    const delay = Math.min(mostDelay, Math.max(leastDelay, tickMs + 8 + this.jitter));
    this.delay += (delay - this.delay) * (delay > this.delay ? 0.2 : 0.02);
    const snap = {
      t: frame.t,
      players: index(frame.players, previous?.players, last?.players),
      mobs: index(frame.mobs, previous?.mobs, last?.mobs),
      companions: index(frame.companions, previous?.companions, last?.companions),
    };
    this.snaps.push(snap);
    for (const m of frame.companions) {
      const was = this.acts.get(m.id);
      if (was?.act !== m.act) this.acts.set(m.id, { act: m.act, since: now });
    }
    for (const id of this.acts.keys())
      if (!snap.companions.has(id)) {
        this.acts.delete(id);
        this.answers.delete(id);
      }
    if (this.snaps.length > 12) this.snaps.shift();
    for (const id of this.positions.keys())
      if (!snap.players.has(id)) {
        this.expressions.delete(id);
        this.balloons.delete(id);
        this.positions.delete(id);
        this.swings.delete(id);
      }
    if (frame.drops !== previous?.drops) {
      const present = new Set<number>();
      let dropped = false;
      for (const d of frame.drops) {
        present.add(d.id);
        if (!this.drops.has(d.id)) {
          this.drops.set(d.id, { start: now, from: d.from });
          dropped ||= !!d.from;
        }
      }
      if (dropped) sfx('Game/DropItem');
      for (const id of this.drops.keys()) if (!present.has(id)) this.drops.delete(id);
    }
    for (const m of frame.mobs) {
      const prev = this.mobs.get(m.id);
      if (!prev) {
        this.mobs.set(m.id, {
          x: m.x,
          y: m.y,
          right: !m.left,
          hp: m.hp,
          hit: -1e9,
          template: m.template,
          act: m.act,
          since: now - m.id * 131,
          pushed: m.pushed ?? 1,
        });
        continue;
      }
      prev.right = !m.left;
      if (m.act !== prev.act) {
        prev.act = m.act;
        prev.since = now;
      }
      // A blow below its knockback threshold doesn't make it flinch, nor does one mid-attack.
      if (m.hp < prev.hp && prev.hp - m.hp >= prev.pushed && !/^(attack|skill)/.test(m.act))
        prev.hit = now;
      if (m.hp < prev.hp) {
        sfx(mobSound(m.template, 'Damage'));
      }
      prev.x = m.x;
      prev.y = m.y;
      prev.hp = m.hp;
    }
    for (const [id, m] of this.mobs)
      if (!snap.mobs.has(id)) {
        // A monster that was hurt before it vanished was defeated.
        if (now - m.hit < 3000) {
          this.dying.push({ ...m, start: now });
          sfx(mobSound(m.template, 'Die'));
        }
        this.mobs.delete(id);
      }
  }
  /** Break what someone says into the lines of a balloon. */
  private wrap(text: string) {
    const c = this.ctx;
    c.save();
    c.font = '700 13px Nunito, sans-serif';
    const lines: string[] = [];
    let line = '';
    for (const word of text.match(/\S{1,18}/g) ?? []) {
      const next = line ? line + ' ' + word : word;
      if (line && c.measureText(next).width > 150) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    c.restore();
    if (line) lines.push(line);
    if (lines.length > 6) lines.splice(6, Infinity, '…');
    return lines;
  }
  /** Show what a player said over their head. */
  say(id: number, text: string) {
    const lines = this.wrap(text);
    if (lines.length) this.balloons.set(id, { lines, start: performance.now() });
  }
  pickup(id: number, by: number) {
    const d = this.frame?.drops.find((x) => x.id === id);
    if (d) this.taken.push({ ...d, by, start: performance.now() });
  }
  // Draw a drop's icon centred over its feet, optionally spinning and fading.
  private item(c: Pen, d: Frame['drops'][number], x: number, y: number, t: number, spin = 0, alpha = 1) {
    const id =
      d.meso === undefined
        ? d.item
        : 9000000 + (d.meso < 50 ? 0 : d.meso < 100 ? 1 : d.meso < 1000 ? 2 : 3);
    const frames = art.icon(id);
    if (frames?.length) {
      const f = frames[0]!;
      c.save();
      c.translate(Math.round(x), Math.round(y - f.h / 2));
      if (spin) c.rotate(spin);
      // Icons anchor at their lower left. Centre them on the rotation point.
      const ok = art.animate(c, frames, t, -f.x - f.w / 2, -f.y - f.h / 2, false, alpha);
      c.restore();
      if (ok) return;
    }
    c.save();
    c.globalAlpha = alpha;
    c.translate(x, y - 5);
    c.rotate(spin);
    c.scale(2.5, 2.5);
    treasure(c, d.item);
    c.restore();
  }
  // Play the skill's cast sound, or the swing of the attacker's weapon.
  /**
   * Show an attack: the caster's pose, then for a skill its effect on the caster,
   * a projectile to each target and a burst on each, with the damage numbers.
   */
  strike(
    id: number,
    skill: number | undefined,
    left: boolean,
    targets: { at: Point; damage: number }[],
  ) {
    const now = performance.now();
    this.swings.set(id, { start: now, skill });
    const p = this.frame?.players.find((x) => x.id === id);
    const weapon = p && art.look(p.look)?.sfx;
    sfx(skill ? `Skill/${skill}/Use` : weapon ? `Weapon/${weapon}/Attack` : undefined);
    const look = skill ? art.skill(skill) : undefined;
    const body = p && art.look(p.look);
    if (body && look?.action) art.warm(body, look.action);
    // A skill's art loads on its first use; show it as soon as it arrives.
    if (skill && !look) {
      void art.ready<art.SkillArt>(`/wz/skill/${skill}.json`).then((loaded) => {
        if (loaded) this.effectsFor(id, skill, left, targets, loaded, performance.now(), true);
      });
    }
    this.effectsFor(id, skill, left, targets, look, now);
  }
  private effectsFor(
    id: number,
    skill: number | undefined,
    left: boolean,
    targets: { at: Point; damage: number }[],
    look: art.SkillArt | undefined,
    now: number,
    /** The art arrived after the hit: the damage numbers are already up. */
    late = false,
  ) {
    const from = this.positions.get(id);
    // The art faces left; it is mirrored when the caster faces right.
    if (look?.effect && from)
      this.effects.push({ frames: look.effect, start: now, at: from, follow: id, flip: !left });
    for (const [i, t] of targets.entries()) {
      const travel = look?.ball && from ? Math.min(600, Math.abs(t.at.x - from.x) * 1.4) : 0;
      if (look?.ball && from)
        this.effects.push({
          frames: look.ball,
          start: now,
          at: { x: from.x, y: from.y - 30 },
          to: { x: t.at.x, y: t.at.y - 30 },
          travel,
          flip: !left,
        });
      // Bursts land one after another, as several targets light up in turn.
      const land = now + travel + (look?.ball ? 0 : 150 + i * 60);
      if (look?.hit) this.effects.push({ frames: look.hit, start: land, at: t.at, flip: !left });
      if (late) continue;
      this.pops.push({
        text: t.damage ? String(t.damage) : 'Miss',
        color: '#ffce49',
        at: { ...t.at },
        start: skill ? land : now,
      });
      if (skill && t.damage) setTimeout(() => sfx(`Skill/${skill}/Hit`), Math.max(0, land - now));
    }
  }
  /** Load ahead the pose and art of a skill this player may use. */
  prepareSkill(skill: number) {
    const self = this.frame?.players.find((x) => x.id === this.field?.self);
    const body = self && art.look(self.look);
    void art.ready<art.SkillArt>(`/wz/skill/${skill}.json`).then((s) => {
      if (body && s?.action) art.warm(body, s.action);
    });
  }
  /** Draw the skill animations in flight, dropping those that finished. */
  private drawEffects(c: Pen, now: number) {
    this.effects = this.effects.filter((e) => now - e.start < (e.travel ?? 0) + art.length(e.frames));
    for (const e of this.effects) {
      const t = now - e.start;
      if (t < 0) continue;
      if (e.to && e.travel !== undefined) {
        if (t >= e.travel) continue;
        const k = t / e.travel;
        art.animate(
          c,
          e.frames,
          t,
          e.at.x + (e.to.x - e.at.x) * k,
          e.at.y + (e.to.y - e.at.y) * k,
          e.flip,
        );
        continue;
      }
      const at = (e.follow !== undefined && this.positions.get(e.follow)) || e.at;
      art.animate(c, e.frames, t, at.x, at.y, e.flip);
    }
  }
  /** Draw a pet, summon, its hat or a Mystic Door from the client's own art. */
  private companion(c: Pen, m: Companion, x: number, y: number, now: number) {
    const since = this.acts.get(m.id)?.since ?? 0;
    const t = now - since;
    if (m.kind === 'stall') {
      this.signs.set(
        'stall:' + Math.floor(m.id / 4),
        stallSign(this.ink, m.name, m.template, Number(m.act), x, y - 92),
      );
      return;
    }
    if (m.kind === 'game') {
      this.signs.set(
        'game:' + (-m.id - 1),
        stallSign(this.ink, m.name, m.template, Number(m.act), x, y - 92, true),
      );
      return;
    }
    if (m.kind === 'mist') {
      // The client's eleven smoke or poison puffs, scattered over the ground it covers, drifting.
      const half = m.hat ?? 200;
      const tile =
        m.template === 131
          ? `${mobSkillArt(131, m.level ?? 1)}/tile`
          : 'Skill/422.img/skill/4221006/tile';
      for (let i = 0; i < 16; i++) {
        const frames = art.frames(`${tile}/${i % 11}`);
        if (!frames?.length) continue;
        const px = x - half + 30 + ((i * 97) % (2 * half - 60)) + Math.sin(now / 900 + i) * 6;
        const py = y - 15 - ((i * 53) % 120) + Math.cos(now / 1100 + i) * 4;
        art.animate(c, frames, now + i * 170, px, py, i % 2 === 0);
      }
      return;
    }
    if (m.kind === 'door') {
      const frames = art.frames('Skill/231.img/skill/2311002/mDoor');
      if (frames?.length) art.animate(c, frames, now, x, y, false);
      return;
    }
    const base =
      m.kind === 'pet'
        ? `Item/Pet/${m.template}.img/`
        : `Skill/${String(Math.floor(m.template / 10000)).padStart(3, '0')}.img/skill/${m.template}/summon/`;
    const fallback = m.kind === 'pet' ? 'stand0' : m.act === 'fly' ? 'move' : 'fly';
    // The Beholder moves and casts rather than flying and attacking.
    const alternative = m.act === 'attack1' ? 'skill1' : 'stand';
    const frames =
      art.frames(base + m.act) ??
      art.frames(base + fallback) ??
      art.frames(base + alternative) ??
      art.frames(base + 'stand');
    // The art faces left; mirror it to face right.
    const loop = m.act !== 'attack1' && m.act !== 'summoned';
    // A pet answering its owner acts it out once, unless it has to run after them.
    const answer = m.kind === 'pet' ? this.answers.get(m.id) : undefined;
    if (answer) {
      const played = art.frames(base + answer.act),
        since = now - answer.start;
      const left = balloonTime - since;
      if (left <= 0) this.answers.delete(m.id);
      else if (answer.lines.length) {
        this.ink.globalAlpha = Math.min(1, left / 250);
        balloon(this.ink, answer.lines, x, y - (frames?.[0] ? -frames[0].y : 40) - 8, false);
        this.ink.globalAlpha = 1;
      }
      const still = m.act !== 'move' && m.act !== 'jump' && m.act !== 'hang';
      if (still && played?.length && since < Math.max(1500, art.length(played))) {
        art.animate(c, played, since, x, y, !m.left);
        if (m.name) tag(this.ink, m.name, x, y + 2, '#fff4c8');
        return;
      }
    }
    if (frames?.length)
      art.animate(c, frames, loop ? now + m.id * 131 : Math.min(t, 1500), x, y, !m.left);
    else if (m.kind === 'pet') petSprite(c, m.template, x, y, 2, m.left);
    // A pet's hat has a frame for each of the pet's, without their timing.
    if (m.kind === 'pet' && m.hat && frames?.length) {
      const hat = `Character/PetEquip/0${m.hat}.img/${m.template}/`;
      const worn = art.frames(hat + m.act) ?? art.frames(hat + 'stand0');
      if (worn?.length) art.animate(c, timed(worn, frames), now + m.id * 131, x, y, !m.left);
    }
    if (m.kind === 'pet' && m.name) tag(this.ink, m.name, x, y + 2, '#fff4c8');
  }
  /**
   * Everything the field shows right now, as drawn: positions are the
   * interpolated ones on screen, in field units, with where each lands on the
   * page (CSS pixels) for clicking. For the probe and tests.
   */
  probe(now = performance.now()) {
    const field = this.field;
    if (!field) return;
    const v = this.view(now);
    const { ox, oy, zoom } = this.transform;
    const box = this.canvas.getBoundingClientRect();
    const round = (n: number) => Math.round(n * 10) / 10;
    const at = (x: number, y: number) => ({
      x: round(x),
      y: round(y),
      screen: { x: Math.round(box.left + (x + ox) * zoom), y: Math.round(box.top + (y + oy) * zoom) },
    });
    const width = box.width / zoom,
      height = box.height / zoom;
    return {
      map: field.id,
      name: field.name,
      channel: field.channel,
      self: field.self,
      view: {
        left: round(-ox),
        top: round(-oy),
        width: round(width),
        height: round(height),
        zoom: round(zoom),
      },
      players: (v?.players ?? []).map(({ p, x, y }) => ({
        id: p.id,
        name: p.name,
        me: p.id === field.self,
        ...at(x, y),
        act: p.act,
        left: p.left,
        guild: p.guild?.[0],
        look: p.look,
        ...(p.orbs && { orbs: p.orbs }),
        ...(p.ailments && { ailments: p.ailments }),
        ...(p.chair && { chair: p.chair }),
        ...(now - (this.expressions.get(p.id)?.start ?? -Infinity) < faceTime && {
          face: this.expressions.get(p.id)!.face,
        }),
      })),
      mobs: (v?.mobs ?? []).map(({ p, x, y }) => ({
        id: p.id,
        template: p.template,
        name: p.name,
        hp: p.hp,
        max: p.max,
        ...at(x, y),
        act: p.act,
        left: p.left,
        ...(p.boss && { boss: true }),
      })),
      dying: this.dying.map((m) => ({ template: m.template, ...at(m.x, m.y) })),
      drops: (this.frame?.drops ?? []).map((d) => ({
        id: d.id,
        item: d.item,
        ...(d.meso !== undefined && { meso: d.meso }),
        ...at(d.x, d.y),
      })),
      companions: (v?.companions ?? []).map(({ p, x, y }) => ({
        id: p.id,
        kind: p.kind,
        template: p.template,
        name: p.name,
        act: p.act,
        ...(this.answers.has(p.id) && { says: this.answers.get(p.id)!.lines.join(' ') }),
        ...at(x, y),
      })),
      ...(this.ship && { ship: this.ship.docked ? 'docked' : 'away' }),
      npcs: field.npcs.map((n) => ({
        id: n.id,
        template: n.template,
        name: n.name,
        ...at(n.x, n.y),
        ...(this.marks[n.template] && { quest: this.marks[n.template] }),
      })),
      reactors: [...this.reactors.values()].map((r) => ({
        id: r.id,
        art: r.path,
        state: r.state,
        ...(r.from >= 0 && now - r.since < 3000 && { struck: r.from }),
        ...at(r.x, r.y),
      })),
      portals: field.portals.map((p) => ({ name: p.name, ...at(p.x, p.y), hidden: p.hidden })),
      effects: this.effects.length,
      popups: this.pops.map((p) => ({ text: p.text, ...at(p.at.x, p.at.y) })),
    };
  }
  /**
   * A monster's attack or skill. Its pose comes in the frames; this plays its
   * effect, flies its ball to land on time, and on landing bursts its hit on
   * each player struck, or shows a skill on the monsters it strengthened.
   */
  mobAction(e: MobShow) {
    const now = performance.now();
    const state = this.mobs.get(e.id);
    if (!state) return;
    const from = { x: state.x, y: state.y };
    const flip = !e.left;
    const base = e.art ?? `Mob/${String(e.template).padStart(7, '0')}.img`;
    const add = (src: string, make: (frames: art.Sprite[]) => (typeof this.effects)[number]) => {
      const ready = art.frames(src);
      if (ready) {
        if (ready.length) this.effects.push(make(ready));
      } else void art.framesReady(src).then((f) => f.length && this.effects.push(make(f)));
    };
    if (e.attack) {
      const info = `${base}/attack${e.attack}/info`;
      if (e.at > 0) {
        sfx(mobSound(e.template, `Attack${e.attack}`));
        add(`${info}/effect`, (frames) => ({ frames, start: now, at: from, flip }));
        const target = e.target !== undefined ? this.positions.get(e.target) : undefined;
        if (e.ball && target) {
          const travel = Math.max(80, e.flight ?? e.at * 0.5);
          add(`${info}/ball`, (frames) => ({
            frames,
            start: now + e.at - travel,
            at: { x: from.x, y: from.y - 30 },
            to: { x: target.x, y: target.y - 30 },
            travel,
            flip,
          }));
        }
        return;
      }
      for (const h of e.hits ?? []) {
        const at = this.positions.get(h.id);
        if (!at || h.damage < 0) continue;
        sfx(mobSound(e.template, `CharDam${e.attack}`));
        add(`${info}/hit`, (frames) => ({ frames, start: now, at: { ...at }, follow: h.id, flip }));
        // Your own damage shows from your HP; others' shows here.
        if (h.id !== this.field?.self && h.damage > 0)
          this.pops.push({ text: String(h.damage), color: '#c9a3ff', at: { ...at }, start: now });
      }
      return;
    }
    if (!e.skill) return;
    const skill = mobSkillArt(e.skill, e.level ?? 1);
    if (e.at > 0) {
      add(`${skill}/effect`, (frames) => ({ frames, start: now, at: from, flip }));
      return;
    }
    for (const id of e.mobs ?? []) {
      const m = this.mobs.get(id);
      if (m) add(`${skill}/mob`, (frames) => ({ frames, start: now, at: { x: m.x, y: m.y }, flip }));
    }
  }
  pop(text: string, color = '#ffe473', at?: Point) {
    const pos = at ?? this.positions.get(this.field?.self ?? -1);
    if (pos) this.pops.push({ text, color, at: { ...pos }, start: performance.now() });
  }
  private render = (now: number) => {
    if (!this.active) return;
    requestAnimationFrame(this.render);
    const field = this.field,
      frame = this.frame;
    if (!field || !frame) return;
    const c = this.ctx,
      ink = this.ink,
      dpr = fitWindow(this.canvas, this.sharpness.cap),
      fine = fitWindow(this.inked);
    const { width: cw, height: ch } = this.canvas;
    const zoom = Math.max(0.66, Math.min(innerWidth / 980, innerHeight / 620, 1.75)),
      scale = dpr * zoom,
      inkScale = fine * zoom;
    const w = cw / scale,
      h = ch / scale;
    this.sharpness.frame(now - this.last, devicePixelRatio);
    const dt = Math.min(80, now - this.last);
    this.last = now;
    const view = this.view(now);
    const mine = view?.players.find((v) => v.p.id === field.self);
    if (!view || !mine) return;
    // Your own character answers your keys at once instead of waiting for the server.
    // Seated, you stay where the server sat you until you move.
    const own = this.predictor?.at(now);
    if (own && (mine.p.act !== 'sit' || own.moving || own.climbing || own.act !== 'stand')) {
      mine.x = own.x;
      mine.y = own.y;
      mine.vx = own.moving ? 1 : 0;
      mine.vy = own.climbing ? 1 : 0;
      if (mine.p.act !== 'dead') mine.p = { ...mine.p, act: own.act, left: own.left };
    }
    const me = { ...mine.p, x: mine.x, y: mine.y };
    this.minimap?.draw(me, view.players, mine);
    const s = art.scene(field.id);
    if (s && this.tune !== field.id) {
      this.tune = field.id;
      music(field.music ?? s.bgm);
    }
    const anchor = innerHeight < 510 ? 0.47 : 0.59;
    const center = (this.camera ??= { x: me.x, y: me.y });
    center.x += (me.x - center.x) * (1 - Math.exp(-dt / 90));
    center.y += (me.y - center.y) * (1 - Math.exp(-dt / 210));
    if (s) {
      // Keep the view inside the field like the original client.
      const { left, right, top, bottom } = s.bounds;
      center.x =
        right - left < w
          ? (left + right) / 2
          : Math.min(right - w / 2, Math.max(left + w / 2, center.x));
      center.y =
        bottom - top < h
          ? (top + bottom) / 2
          : Math.min(bottom - h * (1 - anchor), Math.max(top + h * anchor, center.y));
    }
    // Offsets land on whole device pixels so the camera glides in 1-pixel steps.
    const ox = Math.round((w / 2 - center.x) * scale) / scale,
      oy = Math.round((h * anchor - center.y) * scale) / scale;
    figures.pixelGrid(scale);
    words.pixelGrid(inkScale);
    this.transform = { ox, oy, zoom };
    ink.setTransform(1, 0, 0, 1, 0, 0);
    ink.clearRect(0, 0, this.inked.width, this.inked.height);
    ink.setTransform(inkScale, 0, 0, inkScale, Math.round(ox * inkScale), Math.round(oy * inkScale));
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.imageSmoothingEnabled = false;
    c.fillStyle = s ? '#000' : '#87d6e7';
    c.fillRect(0, 0, w, h);
    if (s) art.backs(c, s, false, now - this.opened, w, h, center.x, center.y, ox, oy);
    else {
      const bg = this.backdrop;
      if (bg.complete && bg.naturalWidth) {
        const zoom = Math.max(w / bg.naturalWidth, h / bg.naturalHeight) * 1.18;
        const bw = bg.naturalWidth * zoom,
          bh = bg.naturalHeight * zoom;
        c.drawImage(
          bg,
          (w - bw) * (0.5 + 0.45 * Math.tanh(center.x / 2200)),
          (h - bh) * (0.5 + 0.4 * Math.tanh(center.y / 1000)),
          bw,
          bh,
        );
      }
    }
    c.translate(ox, oy);
    const t = now - this.opened;
    if (s) {
      if (this.sceneryOf !== s) {
        this.turf?.close();
        this.sceneryOf = s;
        this.scenery = art.scenery(s);
      }
      if (s.ship && this.ship) {
        // The ship sails in and out over the seconds the map gives it.
        const { frames, x, from, y, seconds, flip } = s.ship;
        const k = Math.min(1, (now - this.ship.since) / (seconds * 1000));
        const out = this.ship.docked ? 1 - k : k;
        if (out < 1) art.animate(c, frames, t, x + (from - x) * out, y, flip, 1);
      }
      for (const p of this.scenery) {
        if (p.nut && this.shaken(c, s, p, now)) continue;
        if (p.left < w - ox && p.right > -ox && p.top < h - oy && p.bottom > -oy) p.draw(c, t);
      }
    } else this.turf!.draw(c, scale, ox, oy, cw, ch);
    this.additions?.draw(c, scale, ox, oy, cw, ch);
    // Snowball: each lane's snowman, standing or fallen, and its giant ball, rolling.
    if (s?.snow && this.snow)
      this.snow.lanes.forEach((lane, i) => {
        const man = lane.man > 0 ? s.snow!.man : s.snow!.fallen;
        art.animate(c, man, t, lane.manX, lane.y, true);
        const was = this.rolled[i] || lane.x;
        const x = (this.rolled[i] = was + (lane.x - was) * Math.min(1, dt / 120));
        const ball = art.frameAt(s.snow!.ball, t).frame;
        const cx = x + ball.x + ball.w / 2,
          cy = lane.y + ball.y + ball.h / 2;
        c.save();
        c.translate(cx, cy);
        c.rotate(x / (ball.w / 2));
        art.draw(c, ball, -(ball.x + ball.w / 2), -(ball.y + ball.h / 2));
        c.restore();
      });
    if (s)
      for (const p of s.portals) {
        if (!art.animate(c, s.portal, t, p.x, p.y)) continue;
        if (Math.hypot(p.x - me.x, p.y - me.y) < 90)
          label(ink, '↑', p.x, p.y - 100, '#633719', '#ffe17b');
      }
    for (const { x, y, name, hidden } of field.portals) {
      if (hidden || (s && !name.startsWith('wm'))) continue;
      c.save();
      c.translate(x, y - 29);
      for (let i = 0; i < 3; i++) {
        c.beginPath();
        c.ellipse(0, 0, 16 + i * 5 + Math.sin(now / 280), 33 + i * 4, 0, 0, Math.PI * 2);
        c.fillStyle = '#58eaff55';
        c.fill();
        c.strokeStyle = i === 1 ? 'white' : '#1960d8';
        c.lineWidth = 2;
        c.stroke();
      }
      c.restore();
      label(ink, '↑ ' + name, x, y - 81);
    }
    for (const r of this.reactors.values()) {
      if (r.x + ox < -260 || r.x + ox > w + 260 || r.y + oy < -260 || r.y + oy > h + 260) continue;
      // A struck reactor plays the hit animation of the state it left, then rests in its new state.
      const hit = r.from >= 0 ? art.frames(`${r.path}/${r.from}/hit`) : undefined;
      const played = now - r.since;
      if (hit?.length && played < hit.reduce((n, f) => n + Math.max(30, f.delay ?? 100), 0)) {
        art.animate(c, hit, played, r.x, r.y, r.flip, 1);
        continue;
      }
      const idle = art.frames(`${r.path}/${r.state}`);
      if (idle?.length) art.animate(c, idle, now, r.x, r.y, r.flip);
      else {
        c.save();
        c.translate(r.x, r.y);
        c.fillStyle = '#774831';
        c.fillRect(-15, -28, 30, 28);
        c.fillStyle = '#e5a951';
        c.fillRect(-12, -25, 24, 22);
        c.strokeStyle = '#8b512e';
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(-12, -25);
        c.lineTo(12, -3);
        c.moveTo(12, -25);
        c.lineTo(-12, -3);
        c.stroke();
        c.restore();
      }
    }
    for (const n of field.npcs) {
      if (n.x + ox < -80 || n.x + ox > w + 80 || n.y + oy < -40 || n.y + oy > h + 130) continue;
      const anim = art.life('npc', n.template);
      const frames = anim?.stand ?? (anim && Object.values(anim)[0]);
      if (frames && art.animate(c, frames, t + n.id * 97, n.x, n.y, n.flip)) {
        tag(ink, n.name, n.x, n.y + 4, '#ffdd76');
        const top = art.top(frames);
        const mark = this.marks[n.template];
        if (mark) questMark(ink, mark, n.x, n.y + top - 18, now);
        else if (Math.hypot(me.x - n.x, me.y - n.y) < 480)
          label(ink, 'E', n.x, n.y + top - 12 + Math.sin(now / 220) * 3, '#633719', '#ffe17b');
        continue;
      }
      shadow(c, n.x, n.y);
      c.save();
      c.translate(n.x, n.y + Math.sin(now / 420));
      c.scale(2.6, 2.6);
      hero(c, 3, me.x < n.x, 0, 0, true);
      c.restore();
      label(ink, n.name, n.x, n.y + 17, '#ffdd76');
      const mark = this.marks[n.template];
      if (mark) questMark(ink, mark, n.x, n.y - 100, now);
      else label(ink, 'E', n.x, n.y - 93 + Math.sin(now / 220) * 3, '#633719', '#ffe17b');
    }
    this.dying = this.dying.filter((d) => now - d.start < 900);
    for (const d of this.dying) {
      const frames = art.life('mob', d.template)?.die1;
      if (frames)
        art.animate(
          c,
          frames,
          Math.min(now - d.start, 899),
          d.x,
          d.y,
          d.right,
          1 - (now - d.start) / 1200,
        );
    }
    let boss: Frame['mobs'][number] | undefined;
    for (const { p: m, x: mx, y: my } of view.mobs) {
      // A boss with a bar of its own in the data, as Horntail has, comes before the rest.
      if (m.boss && this.mobs.has(m.id) && (!boss || (m.tagged && !boss.tagged))) boss = m;
      if (mx + ox < -70 || mx + ox > w + 70 || my + oy < -40 || my + oy > h + 70) continue;
      const state = this.mobs.get(m.id);
      // Defeated monsters play their death where the server last saw them.
      if (!state) continue;
      const anim = art.life('mob', m.template);
      let top = -48,
        drawn = false;
      if (anim && state) {
        // The hit pose shows at once on a damage number, ahead of the server's word.
        const hurt = now - state.hit < 450 && anim.hit1;
        const first = Object.values(anim)[0]!;
        const frames =
          hurt ||
          (/^(attack|skill)/.test(state.act) && anim[state.act]) ||
          (state.act === 'hit' && anim.hit1) ||
          (state.act === 'move' && (anim.move || anim.fly)) ||
          (state.act === 'jump' && (anim.jump || anim.move)) ||
          anim.stand ||
          anim.fly ||
          anim.move ||
          first;
        drawn = art.animate(c, frames, hurt ? now - state.hit : now - state.since, mx, my, state.right);
        if (drawn) top = art.top(frames) - 8;
      }
      // A tagged boss with no art of its own, as Horntail's whole, stands for its parts.
      if (!drawn && !m.tagged) {
        shadow(c, mx, my);
        c.save();
        c.translate(mx, my + 2 * Math.sin(now / 260 + m.id));
        c.scale(me.x < mx ? -2.6 : 2.6, 2.6);
        monster(c, m.template);
        c.restore();
      }
      // Name and HP show near you and for a while after a hit.
      if (
        !m.boss &&
        (now - state.hit < 5000 || m.hp < m.max || Math.hypot(me.x - mx, me.y - my) < 130)
      ) {
        tag(ink, m.name, mx, my + 2);
        hpBar(ink, mx, my + top, m.hp / m.max);
      }
    }
    for (const d of frame.drops) {
      const state = this.drops.get(d.id);
      // New drops fly out of their source in a spinning arc, then hover.
      const flight = state?.from ? (now - state.start) / dropFlight : 1;
      if (flight < 1) {
        const from = state!.from!;
        const x = from.x + (d.x - from.x) * flight;
        const y = from.y + (d.y - from.y) * flight - 4 * dropArc * flight * (1 - flight);
        this.item(c, d, x, y, t, flight * 4 * Math.PI);
      } else this.item(c, d, d.x, d.y + 2.5 * Math.sin(now / 320 + d.id) - 3, t);
    }
    // Picked-up items rise toward the player who took them and fade out.
    this.taken = this.taken.filter((d) => now - d.start < 380);
    for (const d of this.taken) {
      const k = (now - d.start) / 380;
      const to = this.positions.get(d.by) ?? d;
      this.item(c, d, d.x + (to.x - d.x) * k * k, d.y + (to.y - 30 - d.y) * k * k, t, 0, 1 - k);
    }
    for (const v of view.companions)
      if (v.p.kind === 'pet' || v.p.kind === 'door') this.companion(c, v.p, v.x, v.y, now);
    for (const { p, x, y, vx, vy } of view.players) {
      const moving = Math.abs(vx) > 0.5;
      const climbing = Math.abs(vy) > 0.5;
      this.positions.set(p.id, { x, y });
      const look = art.look(p.look);
      const cast = this.swings.get(p.id);
      // A skill plays its own pose through once; a plain swing is quick.
      const pose = cast?.skill && look ? art.skill(cast.skill)?.action : undefined;
      const posed = pose && look?.actions[pose] ? pose : undefined;
      const span = posed ? art.length(look!.actions[posed]!) : 255;
      const since = now - (cast?.start ?? -1000);
      const swing = since / span;
      const attacking = swing >= 0 && swing < 1;
      if (look) {
        const action =
          p.act === 'dead'
            ? 'dead'
            : attacking
              ? (posed ?? look.attack)
              : p.act === 'ladder' || p.act === 'rope'
                ? p.act
                : p.act === 'jump' || (p.act === 'sit' && look.actions.sit)
                  ? p.act
                  : p.act === 'prone'
                    ? 'prone'
                    : moving
                      ? look.walk
                      : look.stand;
        // Climbing animates only while moving. Attacks play once from the swing.
        const time = attacking
          ? since * (posed ? 1 : 1.4)
          : (p.act === 'ladder' || p.act === 'rope') && !climbing
            ? 0
            : now + p.id * 53;
        const pulled = this.expressions.get(p.id);
        let face: art.Sprite | undefined;
        if (pulled) {
          const since = now - pulled.start,
            shown = p.look && art.faces(p.look)?.[pulled.face];
          if (since > faceTime) this.expressions.delete(p.id);
          else if (shown) face = art.frameAt(shown, since).frame;
        }
        // A chair hangs from the brow of whoever sits on it, and stands behind them.
        const brow = action === 'sit' && p.chair ? look.actions.sit?.[0]?.face : undefined;
        if (brow) {
          const chair = art.frames(`Item/Install/0301.img/0${p.chair}/effect`);
          if (chair?.length)
            art.animate(c, chair, now, x + (p.left ? brow[1] : -brow[1]), y + brow[2], !p.left);
        }
        if (art.drawLook(c, look, action, time, x, y, !p.left, !attacking, true, face)) {
          if (p.orbs) comboOrbs(c, p.orbs, x, y, now);
          if (p.ailments) ailments(c, p.ailments, x, y, now);
          tag(ink, p.name, x, y + 4, p.id === me.id ? '#fff' : '#94f3ff');
          if (p.guild) guildTag(ink, p.guild, x, y + 22);
          continue;
        }
      }
      shadow(c, x, y);
      c.save();
      c.translate(x, y + (moving ? 0 : Math.sin(now / 360) * 1.4));
      if (attacking) {
        c.save();
        c.scale(p.left ? -1 : 1, 1);
        c.beginPath();
        c.arc(4, -25, 69, -1.4, swing * 2.6 - 1.4);
        c.lineWidth = 10;
        c.strokeStyle = '#ffec8bd9';
        c.stroke();
        c.lineWidth = 4;
        c.strokeStyle = 'white';
        c.stroke();
        c.restore();
      }
      c.scale(2.6, 2.6);
      hero(c, p.style, p.left, moving ? Math.round(Math.sin(now / 68) * 2) : 0, attacking ? swing : 0);
      c.restore();
      label(ink, p.name, x, y + 18, p.id === me.id ? '#fff' : '#94f3ff');
      if (p.guild) guildTag(ink, p.guild, x, y + 26);
    }
    if (s) {
      c.translate(-ox, -oy);
      art.backs(c, s, true, now - this.opened, w, h, center.x, center.y, ox, oy);
      c.translate(ox, oy);
    }
    this.signs.clear();
    for (const v of view.companions)
      if (v.p.kind === 'summon' || v.p.kind === 'stall' || v.p.kind === 'game' || v.p.kind === 'mist')
        this.companion(c, v.p, v.x, v.y, now);
    for (const [id, b] of this.balloons) {
      const at = this.positions.get(id);
      const left = b.start + balloonTime - now;
      if (left <= 0) this.balloons.delete(id);
      else if (at) {
        ink.globalAlpha = Math.min(1, left / 250);
        balloon(ink, b.lines, at.x, at.y - 78, id === me.id);
        ink.globalAlpha = 1;
      }
    }
    this.drawEffects(c, now);
    this.pops = this.pops.filter((v) => now - v.start < 900);
    for (const pop of this.pops) {
      const t = (now - pop.start) / 900;
      if (t < 0) continue;
      ink.globalAlpha = Math.min(1, 3 * (1 - t));
      popup(ink, pop.text, pop.color, pop.at.x, pop.at.y - 66 - t * 55);
      ink.globalAlpha = 1;
    }
    // A boss's HP runs across the top of the screen, and the clock moves down below it.
    if (!!boss !== this.bossShown) {
      this.bossShown = !!boss;
      document.body.classList.toggle('boss-bar', this.bossShown);
    }
    if (boss) {
      ink.setTransform(inkScale, 0, 0, inkScale, 0, 0);
      const bw = Math.min(520, w * 0.46),
        bx = w / 2,
        by = 20;
      ink.fillStyle = '#0b1424e6';
      ink.beginPath();
      ink.roundRect(bx - bw / 2 - 10, by - 6, bw + 20, 40, 10);
      ink.fill();
      ink.font = '900 13px Nunito, sans-serif';
      ink.textAlign = 'center';
      ink.fillStyle = '#ffd66b';
      // Bosses have millions of HP, so show hundredths, rounded down: a hit always shows.
      const share = Math.max(0, Math.floor((boss.hp / boss.max) * 10000) / 100);
      ink.fillText(boss.name + '  ·  ' + (share >= 100 ? '100' : share.toFixed(2)) + '%', bx, by + 9);
      hpBar(ink, bx, by + 17, boss.hp / boss.max, bw);
    }
  };
}
