// Load art from the original client through the /wz/ routes. Everything is
// optional: until an asset arrives, or when no client archive is installed,
// callers fall back to the built-in pixel sprites.
import type { Look, LookFrame, MapScene, SkillArt, Sprite } from '../wz/assets.ts';
import { ArtCache } from './cache.ts';
import { figures } from './kept.ts';
import { packOf, unpacker } from './packs.ts';
export type { Look, MapScene, SkillArt, Sprite };
type Pen = CanvasRenderingContext2D;

export let available = false;
/** Names the server's art as it is; what is asked for by it can be kept for good. */
let version = '';
export async function probe() {
  try {
    const r = await fetch('/wz/status');
    const status = r.ok ? ((await r.json()) as { available: boolean; version: string }) : undefined;
    available = !!status?.available;
    version = status?.version ?? '';
  } catch {
    available = false;
  }
  return available;
}

// Which art to draw: the client's own, our replacements where we have them,
// or ours with the client's art that still lacks one washed in magenta.
export type ArtMode = 'original' | 'new' | 'mark';
let mode: ArtMode = (() => {
  try {
    const saved = localStorage.getItem('razzle.art');
    return saved === 'original' || saved === 'mark' ? saved : 'new';
  } catch {
    return 'new';
  }
})();
export const artMode = () => mode;
const listeners = new Set<() => void>();
/** Switch art and reload every image; listeners refresh sounds and the like. */
export function setArtMode(next: ArtMode) {
  if (next === mode) return;
  mode = next;
  try {
    localStorage.setItem('razzle.art', next);
  } catch {
    // The choice lasts for this visit.
  }
  fetching.clear();
  images.clear();
  blobs.clear();
  packs.clear();
  figures.forget();
  for (const f of listeners) f();
}
export const onArtMode = (f: () => void) => listeners.add(f);
/** The query a /wz/ URL carries for the current art mode. */
export const artQuery = () => '?v=' + version + (mode === 'original' ? '' : '&art=' + mode);

// An image counts as ready once the browser has decoded it off the main
// thread. Drawing one that is merely loaded decodes it there, mid-frame,
// which stutters when new monsters or players come into view.
interface Entry {
  img?: HTMLImageElement;
  ready: boolean;
}
// Estimated RGBA bytes, independent of compressed file size. In-flight
// images are separate so cache pressure cannot restart an active download.
const fetching = new Map<string, Entry>();
const images = new ArtCache<Entry>(8192, 128 * 1024 * 1024);
/** Pictures that came in a pack and have not been drawn yet. */
const blobs = new ArtCache<Blob>(8192, 24 * 1024 * 1024);
const packs = new ArtCache<Promise<void>>(1024);
const path = (src: string) => src.split('/').map(encodeURIComponent).join('/');
function decode(src: string, entry: Entry, url: string, done?: () => void) {
  const img = (entry.img = new Image());
  img.src = url;
  void img
    .decode()
    .then(
      () => (entry.ready = true),
      () => (entry.ready = img.complete && img.naturalWidth > 0),
    )
    .finally(() => {
      done?.();
      if (fetching.get(src) !== entry) return;
      fetching.delete(src);
      images.set(src, entry, Math.max(1, img.naturalWidth * img.naturalHeight * 4));
    });
}
function start(src: string, entry: Entry) {
  const blob = blobs.get(src);
  if (!blob) return decode(src, entry, '/wz/png/' + path(src) + artQuery());
  blobs.delete(src);
  const url = URL.createObjectURL(blob);
  decode(src, entry, url, () => URL.revokeObjectURL(url));
}
export function image(src: string) {
  let entry = images.get(src) ?? fetching.get(src);
  if (!entry) {
    fetching.set(src, (entry = { ready: false }));
    const pack = blobs.has(src) ? undefined : packOf(src);
    if (!pack) start(src, entry);
    else {
      const waiting = entry;
      // Whatever the pack turned out not to hold is asked for by itself.
      void open(pack).then(() => waiting.img ?? (fetching.get(src) === waiting && start(src, waiting)));
    }
  }
  return entry.ready ? entry.img : undefined;
}
/** Fetch a pack once. Its pictures can be drawn as each arrives, before the rest have. */
function open(id: string) {
  let work = packs.get(id);
  if (!work) packs.set(id, (work = unpack(id).catch(() => undefined)));
  return work;
}
async function unpack(id: string) {
  const asked = mode;
  const r = await patiently(`/wz/pack/${path(id)}${artQuery()}`);
  if (!r.ok || !r.body) return;
  const feed = unpacker(({ src, type, body }) => {
    if (mode !== asked) return;
    const entry = fetching.get(src);
    if (entry?.img || images.has(src)) return;
    // An empty one is large, and comes by itself.
    if (body.length) blobs.set(src, new Blob([body as Uint8Array<ArrayBuffer>], { type }), body.length);
    if (entry) start(src, entry);
  });
  const reader = r.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) feed(part.value);
}

/** Fetch art, waiting when the server asks this visitor to slow down. */
async function patiently(url: string, tries = 6): Promise<Response> {
  const r = await fetch(url);
  if (r.status !== 429 || !tries) return r;
  await new Promise((done) => setTimeout(done, 1000 * (Number(r.headers.get('Retry-After')) || 1)));
  return patiently(url, tries - 1);
}
// JSON documents keyed by URL: undefined while loading, null when missing.
const docs = new ArtCache<unknown>(2048);
const pending = new Map<string, Promise<unknown>>();
export function load<T>(url: string): T | undefined {
  if (!available) return;
  const doc = docs.get(url);
  if (doc !== undefined) return (doc ?? undefined) as T | undefined;
  if (pending.has(url)) return;
  pending.set(
    url,
    patiently(url + '?v=' + version)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((v) => {
        pending.delete(url);
        docs.set(url, v);
        return v;
      }),
  );
  return;
}
/** Wait for a document to load; undefined when it is missing. */
export async function ready<T>(url: string): Promise<T | undefined> {
  const cached = load<T>(url);
  if (cached !== undefined) return cached;
  return ((await pending.get(url)) ?? undefined) as T | undefined;
}
export const scene = (id: number) => load<MapScene>(`/wz/map/${id}.json`);
export const login = () => load<MapScene>('/wz/login.json');
/** The frames of any animation or canvas, such as "UI/Login.img/CharSelect/effect/0". */
export const frames = (src: string) => load<Sprite[]>(`/wz/frames/${path(src)}.json`);
/** The same frames, once they have loaded (an empty list when the client has none). */
export const framesReady = async (src: string) =>
  (await ready<Sprite[]>(`/wz/frames/${path(src)}.json`)) ?? [];
export const life = (kind: 'mob' | 'npc', id: number) =>
  load<Record<string, Sprite[]>>(`/wz/${kind}/${id}.json`);
export const icon = (id: number) => load<Sprite[]>(`/wz/icon/${id}.json`);
/** A skill's pose, caster effect, projectile and hit, when the client has them. */
export const skill = (id: number) => load<SkillArt>(`/wz/skill/${id}.json`);
/** How long an animation lasts, in milliseconds. */
export const length = (frames: { delay?: number }[]) =>
  frames.reduce((n, f) => n + Math.max(30, f.delay ?? 100), 0);
export const look = (key: string) => load<Look>(`/wz/look/${key}.json`);
/** The expressions of the face in a look's key, each placed from the brow. */
export const faces = (key: string) =>
  load<Record<string, Sprite[]>>(`/wz/face/${key.split('.')[1]!.padStart(5, '0')}.json`);

const totals = new WeakMap<object, number>();
/** Pick the frame of a looping animation at time t, in milliseconds. */
export function frameAt<T extends { delay?: number }>(frames: T[], t: number, loop = true) {
  const delay = (f: T) => Math.max(30, f.delay ?? 100);
  let total = totals.get(frames);
  if (total === undefined) totals.set(frames, (total = length(frames)));
  let at = loop ? ((t % total) + total) % total : Math.min(t, total - 1);
  for (const f of frames) {
    if (at < delay(f)) return { frame: f, progress: at / delay(f) };
    at -= delay(f);
  }
  return { frame: frames.at(-1)!, progress: 1 };
}
/** Draw a sprite with its origin at (x, y), mirrored when flip is set. A seam
 * overlap hides hairline gaps between tiles at fractional zoom levels. */
export function draw(c: Pen, s: Sprite, x: number, y: number, flip = false, alpha = 1, seam = 0) {
  const img = image(s.src);
  if (!img) return false;
  if (alpha <= 0) return true;
  if (alpha !== 1) c.globalAlpha = alpha;
  if (flip) {
    c.save();
    c.translate(figures.snap(x), figures.snap(y));
    c.scale(-1, 1);
    c.drawImage(img, s.x, s.y, s.w + seam, s.h + seam);
    c.restore();
  } else c.drawImage(img, figures.snap(x + s.x), figures.snap(y + s.y), s.w + seam, s.h + seam);
  if (alpha !== 1) c.globalAlpha = 1;
  return true;
}
const tops = new WeakMap<Sprite[], number>();
/** The highest point of an animation above its origin. */
export function top(frames: Sprite[]) {
  let t = tops.get(frames);
  if (t === undefined) tops.set(frames, (t = Math.min(...frames.map((f) => f.y))));
  return t;
}
/** Draw a field's backgrounds. Parallax and tiling follow the original client:
 * rx and ry set how far a layer moves with the camera, types 4 to 7 drift on
 * their own. Seam is how far each tile overlaps the next, in field units. */
export function backs(
  c: Pen,
  s: MapScene,
  front: boolean,
  t: number,
  w: number,
  h: number,
  cx: number,
  cy: number,
  ox: number,
  oy: number,
  seam = 0.6,
) {
  for (const b of s.backs) {
    if (b.front !== front) continue;
    const first = b.frames[0]!;
    const cw = b.cx || first.w,
      ch = b.cy || first.h;
    const hmove = b.type === 4 || b.type === 6,
      vmove = b.type === 5 || b.type === 7;
    const htile = [1, 3, 4, 6, 7].includes(b.type) && cw > 0,
      vtile = [2, 3, 5, 6, 7].includes(b.type) && ch > 0;
    let x = hmove ? b.x + ox + (b.rx * t) / 200 : b.x + (b.rx * cx) / 100 + (ox + cx);
    let y = vmove ? b.y + oy + (b.ry * t) / 200 : b.y + (b.ry * cy) / 100 + (oy + cy);
    if (htile) x = (((x % cw) + cw) % cw) - cw;
    if (vtile) y = (((y % ch) + ch) % ch) - ch;
    const nx = htile ? Math.ceil(w / cw) + 2 : 1,
      ny = vtile ? Math.ceil(h / ch) + 2 : 1;
    const { frame, alpha } = pose(b.frames, t);
    const a = (alpha * b.alpha) / 255;
    if (a <= 0) continue;
    // Tiles are laid from past the edges, so skip those that fall outside the view.
    const left0 = b.flip ? -frame.x - frame.w : frame.x;
    for (let i = 0; i < nx; i++) {
      const tx = x + i * cw;
      if (tx + left0 > w + 1 || tx + left0 + frame.w + seam < -1) continue;
      for (let j = 0; j < ny; j++) {
        const ty = y + j * ch;
        if (ty + frame.y > h + 1 || ty + frame.y + frame.h + seam < -1) continue;
        draw(c, frame, tx, ty, b.flip, a, seam);
      }
    }
    // A static backdrop made for the original 800-pixel screen leaves bare
    // edges on a wider one: mirror it outwards, copy by copy, until it covers.
    if (b.type === 0 && first.w >= 780) {
      const left = x + (b.flip ? -first.x - first.w : first.x);
      for (let i = 1; left - (i - 1) * first.w > 0 || left + i * first.w < w; i++)
        for (const start of [left - i * first.w, left + i * first.w]) {
          if (start + first.w < 0 || start > w) continue;
          // Odd copies are mirrored so each meets its neighbour edge to edge.
          const flip = i % 2 === 1 ? !b.flip : b.flip;
          const origin = flip ? start + first.x + first.w : start - first.x;
          animate(c, b.frames, t, origin, y, flip, b.alpha / 255, seam);
        }
    }
  }
}
/** Draw an animation frame, blending its a0 to a1 alpha ramp. */
export function animate(
  c: Pen,
  frames: Sprite[],
  t: number,
  x: number,
  y: number,
  flip = false,
  alpha = 1,
  seam = 0,
) {
  if (!frames.length) return false;
  const now = pose(frames, t);
  return draw(c, now.frame, x, y, flip, now.alpha * alpha, seam);
}
function pose(frames: Sprite[], t: number) {
  const { frame, progress } = frameAt(frames, t);
  const { a0, a1 = a0 } = frame;
  return { frame, alpha: a0 === undefined ? 1 : (a0 + (a1! - a0) * progress) / 255 };
}
/** A field's scenery, each piece with the box it covers over its whole animation. */
export function scenery(s: MapScene, seam = 0.6) {
  return s.layers.flat().flatMap((p) => {
    if (!p.frames.length) return [];
    const lefts = p.frames.map((f) => (p.flip ? -f.x - f.w - seam : f.x));
    return {
      x: p.x,
      y: p.y,
      flip: p.flip,
      nut: p.nut,
      left: p.x + Math.min(...lefts) - 1,
      top: p.y + top(p.frames) - 1,
      right: p.x + Math.max(...p.frames.map((f, i) => lefts[i]! + f.w + seam)) + 1,
      bottom: p.y + Math.max(...p.frames.map((f) => f.y + f.h)) + seam + 1,
      draw: (c: Pen, t: number) => animate(c, p.frames, t, p.x, p.y, p.flip, 1, seam),
    };
  });
}

export type Piece = ReturnType<typeof scenery>[number];

/** Character actions in the order a renderer should try them. */
export function lookFrame(l: Look, action: string, t: number, loop = true) {
  const frames = l.actions[action] ?? l.actions[l.stand] ?? l.actions.stand1;
  return frames?.length ? frameAt(frames, t, loop).frame : undefined;
}
const warmed = new WeakSet<Look>();
/** Start loading the images of one of a look's poses. */
export function warm(l: Look, action: string) {
  for (const f of l.actions[action] ?? []) for (const p of f.parts) image(p.src);
}
// A frame of a look with each expression on it, made once so it can be kept as a picture.
const expressive = new WeakMap<LookFrame, Map<Sprite, LookFrame>>();
/** The same frame pulling another face, when it shows one at all. */
function withFace(frame: LookFrame, face: Sprite) {
  if (!frame.face) return frame;
  let made = expressive.get(frame);
  if (!made) expressive.set(frame, (made = new Map()));
  let out = made.get(face);
  if (!out) {
    const [at, x, y] = frame.face;
    const parts = frame.parts.map((p, i) => (i === at ? { ...face, x: x + face.x, y: y + face.y } : p));
    made.set(face, (out = { ...frame, parts }));
  }
  return out;
}
function figure({ parts }: LookFrame) {
  const left = Math.min(...parts.map((p) => p.x)),
    top = Math.min(...parts.map((p) => p.y));
  return {
    left,
    top,
    width: Math.max(...parts.map((p) => p.x + p.w)) - left,
    height: Math.max(...parts.map((p) => p.y + p.h)) - top,
    paint: (c: Pen) => parts.forEach((p) => draw(c, p, 0, 0)),
  };
}
/** Draw a composed character, using its standing pose while an action loads.
 * Returns false until a complete frame can be drawn. A pen on the pixel grid may
 * keep each frame as one picture, which also holds its parts together as it moves. */
export function drawLook(
  c: Pen,
  l: Look,
  action: string,
  t: number,
  x: number,
  y: number,
  right: boolean,
  loop = true,
  kept = false,
  face?: Sprite,
) {
  if (!warmed.has(l)) {
    warmed.add(l);
    // Preload the everyday poses; a skill's pose loads when it is first used.
    for (const name of [
      l.stand,
      l.walk,
      l.attack,
      'jump',
      'alert',
      'prone',
      'ladder',
      'rope',
      'sit',
      'dead',
    ])
      warm(l, name);
  }
  for (const [name, time] of [
    [action, t],
    [l.stand, 0],
  ] as const) {
    let frame = lookFrame(l, name, time, loop);
    // Until the expression's picture has loaded, the everyday face stays on.
    if (frame && face && image(face.src)) frame = withFace(frame, face);
    if (!frame || !frame.parts.map((p) => image(p.src)).every(Boolean)) continue;
    if (kept && frame.parts.length) figures.keep(c, frame, x, y, () => figure(frame), right);
    else for (const p of frame.parts) draw(c, p, x, y, right);
    return true;
  }
  return false;
}
