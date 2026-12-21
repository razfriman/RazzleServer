// Turn the client archive into renderer-friendly scenes, animations and images.
// Every sprite names the canonical canvas path that the HTTP layer serves as PNG.
import {
  openClient,
  type WzSource,
  isCanvas,
  isProps,
  isSound,
  isVector,
  pixels,
  type Canvas,
  type Props,
  type Value,
} from './archive.ts';
import { pngLater } from './png.ts';
import { readReactorKind, readReactors } from './reactors.ts';
import type { ReactorSpawn } from '../game/reactors.ts';
import { faces } from '../client/faces.ts';
import { packOf } from '../client/packs.ts';

export interface SkillArt {
  action?: string;
  effect?: Sprite[];
  ball?: Sprite[];
  hit?: Sprite[];
}
export interface Sprite {
  src: string;
  /** Top-left corner relative to the anchor, i.e. the negated origin. */
  x: number;
  y: number;
  w: number;
  h: number;
  delay?: number;
  a0?: number;
  a1?: number;
}
export interface Back {
  frames: Sprite[];
  x: number;
  y: number;
  rx: number;
  ry: number;
  cx: number;
  cy: number;
  type: number;
  alpha: number;
  flip: boolean;
  front: boolean;
}
export interface Piece {
  frames: Sprite[];
  x: number;
  y: number;
  flip: boolean;
  /** A Coconut Harvest coconut: its object name, and which of the scene's coconut looks it uses. */
  nut?: { name: string; look: string };
}
/** A coconut's animations: shaken by a hit, bursting, and falling. */
export interface NutLook {
  hit: Sprite[];
  burst: Sprite[];
  fall: Sprite[];
}
export interface Ladder {
  id: number;
  x: number;
  /** Top and bottom of the climbable span. */
  y1: number;
  y2: number;
  rope: boolean;
}
export interface MapScene {
  id: number;
  bgm?: string;
  bounds: { left: number; right: number; top: number; bottom: number };
  backs: Back[];
  layers: Piece[][];
  portals: { x: number; y: number; name: string }[];
  portal: Sprite[];
  ladders: Ladder[];
  /** Coconut Harvest's coconut animations, by look. */
  nuts?: Record<string, NutLook>;
  /** Snowball's giant snowball and its snowman, standing and fallen, from the map's snowBall node. */
  snow?: { ball: Sprite[]; man: Sprite[]; fallen: Sprite[] };
  /** The ship that calls here: where it docks, where it comes from and how many seconds that takes. */
  ship?: { frames: Sprite[]; x: number; from: number; y: number; seconds: number; flip: boolean };
}
export interface LookFrame {
  delay: number;
  parts: Sprite[];
  /** Which part is the face, when it shows, and where its brow is: an expression goes there instead. */
  face?: [part: number, x: number, y: number];
}
export interface Look {
  stand: string;
  walk: string;
  attack: string;
  /** Weapon sound group in Sound/Weapon.img, such as "swordL". */
  sfx?: string;
  actions: Record<string, LookFrame[]>;
}

const num = (p: Props | undefined, k: string, fallback = 0) => {
  const v = p?.get(k);
  return typeof v === 'number'
    ? v
    : typeof v === 'string' && v.trim() !== ''
      ? Number(v) || fallback
      : fallback;
};
const str = (p: Props | undefined, k: string) => {
  const v = p?.get(k);
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : undefined;
};
const props = (v: Value | undefined) => (isCanvas(v) ? v.children : isProps(v) ? v : undefined);
const pad = (n: number, width: number) => String(n).padStart(width, '0');
const numeric = (p: Props) =>
  [...p.keys()].filter((k) => /^\d+$/.test(k)).sort((a, b) => Number(a) - Number(b));

export const mapPath = (id: number) => `Map/Map/Map${Math.floor(id / 100000000)}/${pad(id, 9)}.img`;

const equipDirs: Record<number, string> = {
  100: 'Cap',
  101: 'Accessory',
  102: 'Accessory',
  103: 'Accessory',
  104: 'Coat',
  105: 'Longcoat',
  106: 'Pants',
  107: 'Shoes',
  108: 'Glove',
  109: 'Shield',
  110: 'Cape',
  111: 'Ring',
  112: 'Accessory',
  180: 'PetEquip',
  181: 'PetEquip',
  190: 'TamingMob',
  191: 'TamingMob',
};
export function equipPath(id: number) {
  const kind = Math.floor(id / 10000);
  const dir = kind >= 130 && kind < 170 ? 'Weapon' : equipDirs[kind];
  return dir && `Character/${dir}/${pad(id, 8)}.img`;
}

/** While riding: the rider's pose, and the mount's action, for each action the browser asks for. */
const riddenAs: Record<string, { pose: string; mount: string }> = {
  stand1: { pose: 'sit', mount: 'stand1' },
  stand2: { pose: 'sit', mount: 'stand1' },
  walk1: { pose: 'sit', mount: 'walk1' },
  walk2: { pose: 'sit', mount: 'walk1' },
  jump: { pose: 'sit', mount: 'jump' },
  prone: { pose: 'sit', mount: 'prone' },
  ladder: { pose: 'ladder', mount: 'ladder' },
  rope: { pose: 'rope', mount: 'rope' },
};
// Actions composed for each look. Missing actions are skipped.
const lookActions = [
  'stand1',
  'stand2',
  'walk1',
  'walk2',
  'jump',
  'alert',
  'prone',
  'ladder',
  'rope',
  'sit',
  'dead',
  'swingO1',
  'swingO2',
  'swingT1',
  'swingP1',
  'stabO1',
  'stabT1',
  'shoot1',
  'shoot2',
  // Poses that skills name for their caster.
  'swingO2',
  'swingO3',
  'swingT2',
  'swingT3',
  'swingP2',
  'stabO2',
  'stabT2',
  'shoot6',
  'proneStab',
  'heal',
  'alert2',
  'alert3',
  'alert4',
  'alert5',
  'alert6',
  'magic1',
  'magic2',
  'magic3',
  'magic4',
  'savage',
  'paralyze',
  'avenger',
  'assaulter',
  'assassination',
  'rush',
  'rush2',
  'brandish1',
  'brandish2',
  'meteor',
  'blizzard',
  'genesis',
  'chainlightning',
  'blast',
  'showdown',
  'smokeshell',
  'ninjastorm',
  'sanctuary',
  'holyshield',
  'resurrection',
];
function attackFor(weapon: number) {
  const kind = Math.floor(weapon / 10000);
  if (kind === 133) return 'stabO1';
  if (kind >= 140 && kind <= 142) return 'swingT1';
  if (kind === 143) return 'stabT1';
  if (kind === 144) return 'swingP1';
  if (kind === 145) return 'shoot1';
  if (kind === 146) return 'shoot2';
  return 'swingO1';
}

export class ClientAssets {
  readonly archive: WzSource;
  private readonly pngs = new Map<string, Buffer>();
  private readonly encoding = new Map<string, Promise<Buffer>>();
  private pngBytes = 0;
  private readonly memo = new Map<string, unknown>();
  private zmap?: Map<string, number>;
  private smap?: Map<string, string>;

  constructor(archive: WzSource) {
    this.archive = archive;
  }
  /** Open the client at path (a Data.wz, or a folder of .wz files), or undefined when absent. */
  static open(path: string | undefined) {
    const archive = openClient(path);
    return archive && new ClientAssets(archive);
  }
  close() {
    this.archive.close();
  }
  private descs?: Map<number, string>;
  /** An item's description from the client's String/Item.img, with \\n as line breaks. */
  itemDesc(id: number) {
    if (!this.descs) {
      this.descs = new Map();
      const walk = (p: Props | undefined) => {
        if (!p) return;
        for (const [k, v] of p) {
          const child = props(v);
          if (!child) continue;
          const desc = str(child, 'desc');
          if (desc && /^\d+$/.test(k)) this.descs!.set(Number(k), desc.replaceAll('\\n', '\n').trim());
          else walk(child);
        }
      };
      walk(this.archive.image('String/Item.img'));
    }
    return this.descs.get(id);
  }
  /** A skill's description and each level's effect text, from String/Skill.img. */
  skillText(id: number) {
    const entry = props(this.archive.image('String/Skill.img')?.get(String(id).padStart(7, '0')));
    if (!entry) return;
    const clean = (s: string | undefined) => s?.replaceAll('\\n', '\n').trim();
    const levels: Record<number, string> = {};
    for (const [k] of entry) {
      const m = /^h(\d+)$/.exec(k);
      const text = m && clean(str(entry, k));
      if (m && text) levels[Number(m[1])] = text;
    }
    // Some skills give one template, "h", with #x style blanks; show it as is.
    return { desc: clean(str(entry, 'desc'))?.replace(/^\[Master Level : \d+\]\s*/, ''), levels };
  }
  private cached<T>(key: string, make: () => T): T {
    if (this.memo.has(key)) return this.memo.get(key) as T;
    const value = make();
    this.memo.set(key, value);
    if (this.memo.size > 2000) this.memo.delete(this.memo.keys().next().value!);
    return value;
  }

  sprite(path: string): Sprite | undefined {
    const hit = this.archive.find(path);
    if (!hit || !isCanvas(hit.value)) return;
    const c = hit.value;
    const origin = c.children.get('origin');
    const o = isVector(origin) ? origin : { x: 0, y: 0 };
    const s: Sprite = { src: hit.path, x: -o.x, y: -o.y, w: c.width, h: c.height };
    const delay = c.children.get('delay');
    if (typeof delay === 'number') s.delay = delay;
    if (c.children.has('a0')) s.a0 = num(c.children, 'a0', 255);
    if (c.children.has('a1')) s.a1 = num(c.children, 'a1', 255);
    return s;
  }
  /** Numbered frames below a node, or the node itself when it is a canvas. */
  frames(path: string): Sprite[] {
    const hit = this.archive.find(path);
    if (!hit) return [];
    if (isCanvas(hit.value)) return [this.sprite(hit.path)!];
    if (!isProps(hit.value)) return [];
    return numeric(hit.value)
      .map((k) => this.sprite(hit.path + '/' + k))
      .filter((s): s is Sprite => !!s);
  }

  /** Snowball's art: the ball and the snowman's two looks, at the paths its map names. */
  private snowArt(node: Props | undefined): { snow?: MapScene['snow'] } {
    const lane = props(node?.get('0'));
    const ball = str(lane, 'snowBall'),
      man = str(lane, 'snowMan');
    if (!ball || !man) return {};
    return {
      snow: {
        ball: this.frames(ball + '/0').length ? this.frames(ball + '/0') : this.frames(ball),
        man: this.frames(man + '/0'),
        fallen: this.frames(man + '/1'),
      },
    };
  }

  /**
   * The pictures of a pack, by path: none unless it is one the browser would ask
   * for. A map seldom uses all of its scenery's pack, so its largest pictures
   * stay out, and are fetched alone by whoever needs them.
   */
  pack(id: string): { inside: string[]; alone: string[] } {
    return this.cached('pack/' + id, () => {
      const inside: string[] = [],
        alone: string[] = [];
      const walk = (node: Props, path: string) => {
        for (const [key, v] of node) {
          const at = path + '/' + key;
          if (isCanvas(v)) {
            if (packOf(at) !== id) continue;
            const large = id.startsWith('Map/') && v.width * v.height > 32000;
            (large ? alone : inside).push(at);
          } else if (isProps(v)) walk(v, at);
        }
      };
      const node = id.endsWith('.img') ? this.archive.image(id) : this.archive.get(id);
      if (isProps(node)) walk(node, id);
      return { inside, alone };
    });
  }
  /** A picture as PNG, made anew each time. */
  async encode(path: string): Promise<Buffer> {
    const c = this.archive.get(path);
    if (!isCanvas(c)) throw Error('Not a picture: ' + path);
    return pngLater(c.width, c.height, pixels(c));
  }
  /** PNG bytes for a canvas path. Only canvases are served. */
  async png(path: string): Promise<Buffer | undefined> {
    const hit = this.pngs.get(path) ?? this.encoding.get(path);
    if (hit) return hit;
    const found = this.archive.find(path);
    if (!found || !isCanvas(found.value)) return;
    const c: Canvas = found.value;
    // Several players may ask for one picture before it is ready.
    const work = pngLater(c.width, c.height, pixels(c));
    this.encoding.set(path, work);
    try {
      const body = await work;
      this.pngs.set(path, body);
      this.pngBytes += body.length;
      for (const [k, v] of this.pngs) {
        if (this.pngBytes < 96 << 20) break;
        this.pngs.delete(k);
        this.pngBytes -= v.length;
      }
      return body;
    } finally {
      this.encoding.delete(path);
    }
  }
  /** Audio bytes for a sound such as "Bgm00/FloralLife" or "Weapon/swordL/Attack". */
  sound(name: string): Buffer | undefined {
    const [file, ...rest] = name.split('/');
    if (!file || !rest.length) return;
    const path = `Sound/${file}.img/${rest.join('/')}`;
    // A few skills spell their cast sound in lower case.
    const v =
      this.archive.get(path) ??
      (path.endsWith('/Use') ? this.archive.get(path.slice(0, -3) + 'use') : undefined);
    return isSound(v) ? v.data : undefined;
  }

  ladders(id: number): Ladder[] {
    return this.cached('ladders/' + id, () => {
      const list = props(this.archive.get(mapPath(id) + '/ladderRope'));
      const out: Ladder[] = [];
      if (list)
        for (const [k, v] of list) {
          const l = props(v);
          if (!l) continue;
          const y1 = num(l, 'y1'),
            y2 = num(l, 'y2');
          out.push({
            id: Number(k),
            x: num(l, 'x'),
            y1: Math.min(y1, y2),
            y2: Math.max(y1, y2),
            rope: num(l, 'l') === 0,
          });
        }
      return out;
    });
  }

  /** The reactors a map places, with their behaviour from Reactor.img. */
  /** One reactor's states and actions, by its id, as a quest places it. */
  reactorKind(id: number) {
    return this.cached('reactor/' + id, () =>
      readReactorKind(this.archive, `Reactor/${pad(id, 7)}.img`),
    );
  }
  reactors(id: number): ReactorSpawn[] {
    return this.cached('reactors/' + id, () => {
      const img = this.archive.image(mapPath(id));
      return img ? readReactors(this.archive, img) : [];
    });
  }

  map(id: number): MapScene | undefined {
    return this.scene('map/' + id, mapPath(id), id);
  }

  /** The login screens' field, UI/MapLogin.img, which stacks the title, world, roster and creation stages. */
  login(): MapScene | undefined {
    return this.scene('login', 'UI/MapLogin.img', 0);
  }

  private scene(key: string, path: string, id: number): MapScene | undefined {
    return this.cached(key, () => {
      const img = this.archive.image(path);
      if (!img) return;
      const info = props(img.get('info'));
      const backs: Back[] = [];
      for (const v of props(img.get('back'))?.values() ?? []) {
        const b = props(v);
        const bS = str(b, 'bS');
        if (!b || !bS) continue;
        const ani = num(b, 'ani') === 1;
        const frames = this.frames(`Map/Back/${bS}.img/${ani ? 'ani' : 'back'}/${num(b, 'no')}`);
        if (!frames.length) continue;
        backs.push({
          frames,
          x: num(b, 'x'),
          y: num(b, 'y'),
          rx: num(b, 'rx'),
          ry: num(b, 'ry'),
          cx: num(b, 'cx'),
          cy: num(b, 'cy'),
          type: num(b, 'type'),
          alpha: num(b, 'a', 255),
          flip: num(b, 'f') === 1,
          front: num(b, 'front') === 1,
        });
      }
      const layers: Piece[][] = [];
      const nuts: Record<string, NutLook> = {};
      for (let layer = 0; layer < 8; layer++) {
        const node = props(img.get(String(layer)));
        const pieces: { z: number; order: number; piece: Piece }[] = [];
        const tS = str(props(node?.get('info')), 'tS');
        let order = 0;
        for (const v of props(node?.get('obj'))?.values() ?? []) {
          const o = props(v);
          if (!o) continue;
          const path = `Map/Obj/${str(o, 'oS')}.img/${str(o, 'l0')}/${str(o, 'l1')}/${str(o, 'l2')}`;
          const frames = this.frames(path);
          if (!frames.length) continue;
          const piece: Piece = { frames, x: num(o, 'x'), y: num(o, 'y'), flip: num(o, 'f') === 1 };
          // Coconut Harvest's coconuts carry their names, and their s1 (hit),
          // s2 (burst) and s3 (fall) animations go once into the scene.
          const name = str(o, 'name');
          if (str(o, 'l1') === 'coconut' && name) {
            const look = str(o, 'l2') ?? '0';
            piece.nut = { name, look };
            nuts[look] ??= {
              hit: this.frames(path + '/s1'),
              burst: this.frames(path + '/s2'),
              fall: this.frames(path + '/s3'),
            };
          }
          pieces.push({ z: num(o, 'z'), order: order++, piece });
        }
        const tiles: typeof pieces = [];
        for (const v of props(node?.get('tile'))?.values() ?? []) {
          const t = props(v);
          if (!t || !tS) continue;
          const path = `Map/Tile/${tS}.img/${str(t, 'u')}/${num(t, 'no')}`;
          const sprite = this.sprite(path);
          if (!sprite) continue;
          const z = num(props(this.archive.get(path)), 'z');
          tiles.push({
            z: z * 1000 + num(t, 'zM'),
            order: order++,
            piece: { frames: [sprite], x: num(t, 'x'), y: num(t, 'y'), flip: false },
          });
        }
        const sort = (a: (typeof pieces)[number], b: (typeof pieces)[number]) =>
          a.z - b.z || a.order - b.order;
        layers.push([...pieces.sort(sort), ...tiles.sort(sort)].map((p) => p.piece));
      }
      // Bounds come from the field's view range when set, otherwise from its footholds.
      let left = Infinity,
        right = -Infinity,
        top = Infinity,
        bottom = -Infinity;
      for (const l of props(img.get('foothold'))?.values() ?? [])
        for (const g of props(l)?.values() ?? [])
          for (const f of props(g)?.values() ?? []) {
            const p = props(f);
            for (const [x, y] of [
              [num(p, 'x1'), num(p, 'y1')],
              [num(p, 'x2'), num(p, 'y2')],
            ] as const) {
              left = Math.min(left, x);
              right = Math.max(right, x);
              top = Math.min(top, y);
              bottom = Math.max(bottom, y);
            }
          }
      if (!Number.isFinite(left)) [left, right, top, bottom] = [-400, 400, -300, 300];
      const bounds = info?.has('VRLeft')
        ? {
            left: num(info, 'VRLeft'),
            right: num(info, 'VRRight'),
            top: num(info, 'VRTop'),
            bottom: num(info, 'VRBottom'),
          }
        : { left: left - 20, right: right + 20, top: top - 360, bottom: bottom + 110 };
      const portals: MapScene['portals'] = [];
      for (const v of props(img.get('portal'))?.values() ?? []) {
        const p = props(v);
        if (num(p, 'pt') === 2)
          portals.push({ x: num(p, 'x'), y: num(p, 'y'), name: str(p, 'pn') ?? '' });
      }
      return {
        id,
        bgm: str(info, 'bgm'),
        bounds,
        backs,
        layers,
        portals,
        portal: this.frames('Map/MapHelper.img/portal/game/pv'),
        ladders: id ? this.ladders(id) : [],
        ...(Object.keys(nuts).length ? { nuts } : {}),
        ...this.snowArt(props(img.get('snowBall'))),
        ...this.shipArt(props(img.get('shipObj'))),
      };
    });
  }

  /** A station's ship. Aboard one, the same node is the ship that attacks it, which this server has not. */
  private shipArt(node: Props | undefined): Pick<MapScene, 'ship'> {
    const frames = node && !num(node, 'shipKind') ? this.frames(str(node, 'shipObj') ?? '') : [];
    if (!frames.length) return {};
    return {
      ship: {
        frames,
        x: num(node, 'x'),
        from: num(node, 'x0'),
        y: num(node, 'y'),
        seconds: num(node, 'tMove', 10),
        flip: num(node, 'f') === 1,
      },
    };
  }

  /** Animations for a monster or NPC template, following template links. */
  life(kind: 'mob' | 'npc', id: number): Record<string, Sprite[]> | undefined {
    return this.cached(`${kind}/${id}`, () => {
      const dir = kind === 'mob' ? 'Mob' : 'Npc';
      let path = `${dir}/${pad(id, 7)}.img`;
      let img = this.archive.image(path);
      const link = str(props(img?.get('info')), 'link');
      if (img && link) {
        path = `${dir}/${pad(Number(link), 7)}.img`;
        img = this.archive.image(path) ?? img;
      }
      if (!img) return;
      const out: Record<string, Sprite[]> = {};
      for (const action of img.keys()) {
        if (action === 'info') continue;
        const frames = this.frames(path + '/' + action);
        if (frames.length) out[action] = frames;
      }
      return Object.keys(out).length ? out : undefined;
    });
  }

  /**
   * How a skill looks when used: the caster's pose, the effect drawn on the
   * caster, the projectile it throws and the burst on each monster it hits.
   */
  skillArt(id: number): SkillArt | undefined {
    return this.cached('skill/' + id, () => {
      const base = `Skill/${pad(Math.floor(id / 10000), 3)}.img/skill/${pad(id, 7)}`;
      const node = props(this.archive.find(base)?.value);
      if (!node) return;
      const some = (path: string) => {
        const frames = this.frames(base + '/' + path);
        return frames.length ? frames : undefined;
      };
      return {
        action: str(props(node.get('action')), '0'),
        effect: some('effect'),
        ball: some('ball'),
        // Explosion-style skills burst on each target from "special".
        hit: some('hit/0') ?? some('special/0') ?? some('hit'),
      };
    });
  }

  /** A monster's speed stats and which movement animations it has. */
  mobGait(
    id: number,
  ):
    | { speed: number; flySpeed: number; actions: string[]; spans: Record<string, number>; art: string }
    | undefined {
    return this.cached('gait/' + id, () => {
      const img = this.archive.image(`Mob/${pad(id, 7)}.img`);
      const info = props(img?.get('info'));
      const anim = this.life('mob', id);
      if (!info && !anim) return;
      // How long each action plays, and the image its art comes from, following a link.
      const spans: Record<string, number> = {};
      for (const [action, frames] of Object.entries(anim ?? {}))
        spans[action] = frames.reduce((sum, f) => sum + (f.delay ?? 100), 0);
      const link = str(info, 'link');
      return {
        speed: num(info, 'speed'),
        flySpeed: num(info, 'flySpeed'),
        actions: Object.keys(anim ?? {}),
        spans,
        art: `Mob/${pad(link ? Number(link) : id, 7)}.img`,
      };
    });
  }

  /** Inventory icon for an item, or the animated coin for mesos (id 0). */
  icon(id: number): Sprite[] {
    return this.cached('icon/' + id, () => {
      // Mesos: 0 or 9000000-9000003 for the coin, gold, bundle and bag tiers.
      if (id === 0 || (id >= 9000000 && id <= 9000003))
        return this.frames(`Item/Special/0900.img/${pad(id || 9000000, 8)}/iconRaw`);
      const t = Math.floor(id / 1000000);
      let path: string | undefined;
      if (t === 1) path = equipPath(id) && `${equipPath(id)}/info/icon`;
      else if (t === 5 && id < 5010000) path = `Item/Pet/${pad(id, 7)}.img/info/icon`;
      else {
        const dir = ({ 2: 'Consume', 3: 'Install', 4: 'Etc', 5: 'Cash' } as Record<number, string>)[t];
        if (dir) path = `Item/${dir}/${pad(Math.floor(id / 10000), 4)}.img/${pad(id, 8)}/info/icon`;
      }
      return path ? this.frames(path) : [];
    });
  }

  private layers() {
    if (!this.zmap) {
      this.zmap = new Map([...(this.archive.image('zmap.img')?.keys() ?? [])].map((k, i) => [k, i]));
      this.smap = new Map(
        [...(this.archive.image('smap.img') ?? [])].map(([k, v]) => [k, typeof v === 'string' ? v : '']),
      );
    }
    return { zmap: this.zmap, smap: this.smap! };
  }

  /** A face's expressions by name, each frame placed from the brow. */
  faces(id: number): Record<string, Sprite[]> | undefined {
    return this.cached('face/' + id, () => {
      const path = `Character/Face/${pad(id, 8)}.img`,
        img = this.archive.image(path);
      if (!img) return;
      const out: Record<string, Sprite[]> = {};
      for (const name of faces) {
        const node = props(img.get(name));
        const frames = numeric(node ?? new Map()).flatMap((n) => {
          const sprite = this.sprite(`${path}/${name}/${n}/face`);
          const canvas = this.archive.get(`${path}/${name}/${n}/face`);
          const brow = isCanvas(canvas) ? props(canvas.children.get('map'))?.get('brow') : undefined;
          if (!sprite || !isVector(brow)) return [];
          const delay = num(props(node!.get(n)), 'delay', 100);
          return [{ ...sprite, x: sprite.x - brow.x, y: sprite.y - brow.y, delay }];
        });
        if (frames.length) out[name] = frames;
      }
      return out;
    });
  }

  /** Compose a character from skin, face, hair and equipped item IDs. */
  look(skin: number, face: number, hair: number, equips: number[]): Look | undefined {
    const key = ['look', skin, face, hair, ...equips].join('/');
    return this.cached(key, () => {
      const body = `Character/${pad(2000 + skin, 8)}.img`;
      if (!this.archive.has(body)) return;
      const head = `Character/${pad(12000 + skin, 8)}.img`;
      const faceImg = `Character/Face/${pad(face, 8)}.img`;
      const hairImg = `Character/Hair/${pad(hair, 8)}.img`;
      // A mount and saddle are drawn by the riding actions, not worn as layers.
      const items = equips
        .filter((id) => Math.floor(id / 10000) < 190)
        .map((id) => ({ id, path: equipPath(id) }))
        .filter((e) => e.path);
      const weapon = equips.find((id) => Math.floor(id / 10000) >= 130 && Math.floor(id / 10000) < 170);
      const weaponInfo = weapon ? props(this.archive.get(`${equipPath(weapon)}/info`)) : undefined;
      const cap = equips.find((id) => Math.floor(id / 10000) === 100);
      const covered = cap ? (str(props(this.archive.get(`${equipPath(cap)}/info`)), 'vslot') ?? '') : '';
      const { zmap, smap } = this.layers();
      const hidden = (z: string, source: string) => {
        if (source !== hairImg || !covered) return false;
        const slots = smap.get(z) ?? '';
        for (let i = 0; i < slots.length; i += 2)
          if (covered.includes(slots.slice(i, i + 2))) return true;
        return false;
      };
      const actions: Record<string, LookFrame[]> = {};
      // A ridden mount and its saddle: the rider sits on the mount's navel point,
      // and the mount's own frames drive the riding actions.
      const mountId = equips.find((id) => Math.floor(id / 10000) === 190);
      const saddleId = equips.find((id) => Math.floor(id / 10000) === 191);
      const mountImg = mountId ? `Character/TamingMob/${pad(mountId, 8)}.img` : '';
      const saddleImg = saddleId ? `Character/TamingMob/${pad(saddleId, 8)}.img` : '';
      const mounted = !!(mountImg && saddleImg && this.archive.has(mountImg));
      type Plan = { name: string; pose: string; ride?: string };
      const plans: Plan[] = lookActions.map((name) =>
        !mounted
          ? { name, pose: name }
          : riddenAs[name]
            ? { name, pose: riddenAs[name]!.pose, ride: riddenAs[name]!.mount }
            : // Other actions, such as attacks, play on a mount standing still.
              { name, pose: name, ride: name === 'dead' ? undefined : 'stand1' },
      );
      for (const { name: action, pose, ride } of plans) {
        const node = props(this.archive.get(`${body}/${pose}`));
        if (!node) continue;
        const frames: LookFrame[] = [];
        const own = numeric(node);
        const steed = ride && mounted ? props(this.archive.get(`${mountImg}/${ride}`)) : undefined;
        // A riding action that the mount moves through takes the mount's frames; attacks keep the rider's.
        const keys = steed && riddenAs[action] ? numeric(steed) : own;
        for (const [n, f] of keys.entries()) {
          const meta = props(node.get(own[n % own.length]!));
          const steedFrame = steed && riddenAs[action] ? f : '0';
          const sources = [body, head, hairImg, ...items.map((e) => e.path!)];
          type Layer = {
            sprite: Sprite;
            name: string;
            z: string;
            map: Map<string, { x: number; y: number }>;
          };
          const layers: Layer[] = [];
          const collect = (base: string, frame: string | undefined, source: string) => {
            const at = frame === undefined ? base : `${base}/${frame}`;
            const hit = this.archive.find(at);
            const parts = props(hit?.value);
            if (!hit || !parts) return false;
            for (const name of parts.keys()) {
              const found = this.archive.find(`${hit.path}/${name}`);
              if (!found || !isCanvas(found.value)) continue;
              const z = str(found.value.children, 'z') ?? name;
              if (hidden(z, source)) continue;
              const map = new Map<string, { x: number; y: number }>();
              for (const [k, v] of props(found.value.children.get('map')) ?? [])
                if (isVector(v)) map.set(k, v);
              layers.push({ sprite: this.sprite(found.path)!, name, z, map });
            }
            return true;
          };
          const ownFrame = own[n % own.length]!;
          for (const source of sources)
            if (!collect(`${source}/${pose}`, ownFrame, source))
              collect(`${source}/${pose}`, '0', source);
          if (num(meta, 'face', 1) !== 0) collect(`${faceImg}/default`, undefined, faceImg);
          if (steed) {
            collect(`${mountImg}/${ride}`, steedFrame, mountImg);
            collect(`${saddleImg}/${mountId}/${ride}`, steedFrame, saddleImg);
          }
          // Anchor every layer to a named point already placed, starting from the body.
          const anchors = new Map<string, { x: number; y: number }>();
          const placed: Sprite[] = [];
          const order: number[] = [];
          let shown: Sprite | undefined;
          // A ridden mount stands on the ground: its origin, not the rider's feet, is the frame's.
          let ground: { x: number; y: number } | undefined;
          let pending = layers.slice();
          const start = pending.findIndex((l) => l.name === 'body');
          const place = (l: Layer, ox: number, oy: number) => {
            for (const [k, v] of l.map)
              if (!anchors.has(k)) anchors.set(k, { x: ox + v.x, y: oy + v.y });
            placed.push({ ...l.sprite, x: ox + l.sprite.x, y: oy + l.sprite.y });
            order.push(zmap.get(l.z) ?? zmap.get('body') ?? 0);
            if (l.sprite.src.startsWith(faceImg)) shown = placed.at(-1);
            if (!ground && /amingMob(Mid|Front|Rear)?$/.test(l.z)) ground = { x: ox, y: oy };
          };
          if (start >= 0) place(pending.splice(start, 1)[0]!, 0, 0);
          for (let progress = true; progress && pending.length;) {
            progress = false;
            pending = pending.filter((l) => {
              for (const [k, v] of l.map) {
                const a = anchors.get(k);
                if (!a) continue;
                place(l, a.x - v.x, a.y - v.y);
                progress = true;
                return false;
              }
              return true;
            });
          }
          if (ground) for (const s of placed) Object.assign(s, { x: s.x - ground.x, y: s.y - ground.y });
          const brow = anchors.get('brow');
          const parts = placed
            .map((s, i) => ({ s, z: order[i]! }))
            .sort((a, b) => b.z - a.z)
            .map((p) => p.s);
          const timing = steed && riddenAs[action] ? props(steed.get(f)) : meta;
          frames.push({
            delay: Math.abs(num(timing, 'delay', 200)) || 200,
            parts,
            ...(shown &&
              brow && {
                face: [parts.indexOf(shown), brow.x - (ground?.x ?? 0), brow.y - (ground?.y ?? 0)],
              }),
          });
        }
        if (frames.length) actions[action] = frames;
      }
      const stand = num(weaponInfo, 'stand', 1) === 2 && actions.stand2 ? 'stand2' : 'stand1';
      const walk = num(weaponInfo, 'walk', 1) === 2 && actions.walk2 ? 'walk2' : 'walk1';
      const attack = weapon && actions[attackFor(weapon)] ? attackFor(weapon) : 'swingO1';
      return { stand, walk, attack, sfx: str(weaponInfo, 'sfx'), actions };
    });
  }
}
