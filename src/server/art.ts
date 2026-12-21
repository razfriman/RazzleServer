// The asset tracker: every image and sound in the client archive, which of them
// have a replacement of our own, whether each replacement is in use, and which
// assets players have actually seen. Replacements live in a folder that mirrors
// archive paths, such as assets/replacements/Mob/0100100.img/stand/0.png, and
// are drawn in the same box as the original at any resolution, so a 4x PNG or
// an SVG simply looks sharper. Nothing is converted here.
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { extname, join, relative, sep } from 'node:path';
import {
  isCanvas,
  isProps,
  isSound,
  isVector,
  pixels,
  type WzSource,
  type Canvas,
  type Directory,
  type Props,
} from '../wz/archive.ts';
import { png } from '../wz/png.ts';
import type { Data } from '../game/data.ts';
import type { Store } from './store.ts';

/** How a player wants art drawn: the client's, ours where we have it, or ours with gaps marked. */
export type ArtMode = 'original' | 'new' | 'mark';
export const artModes: readonly ArtMode[] = ['original', 'new', 'mark'];

export interface Asset {
  path: string;
  kind: 'image' | 'sound';
  /** Size and top-left offset from the origin, in field units (images only). */
  w: number;
  h: number;
  x: number;
  y: number;
}
export interface AssetGroup {
  /** The archive path the group covers, such as Mob/0100100.img or Item/Consume/0200.img/02000000. */
  id: string;
  category: string;
  label: string;
  /** Index range into the catalog's asset list. */
  start: number;
  end: number;
}
export interface Replacement {
  /** Absolute path of the file on disk. */
  file: string;
  type: string;
  ext: string;
  bytes: number;
  modified: number;
  /** Pixel size, read from PNG headers. */
  width?: number;
  height?: number;
}
export interface Decision {
  /** Use the replacement, or keep the original even though one exists. Unset inherits. */
  use?: 'new' | 'old';
  note?: string;
  by?: string;
  updated?: number;
}
interface Manifest {
  version: 1;
  groups: Record<string, Decision>;
  assets: Record<string, Decision>;
}
export const categoryLabels: Record<string, string> = {
  'Character/Body': 'Bodies and heads',
  'Character/Face': 'Faces',
  'Character/Hair': 'Hair',
  'Character/Cap': 'Hats',
  'Character/Coat': 'Tops',
  'Character/Longcoat': 'Overalls',
  'Character/Pants': 'Bottoms',
  'Character/Shoes': 'Shoes',
  'Character/Glove': 'Gloves',
  'Character/Shield': 'Shields',
  'Character/Cape': 'Capes',
  'Character/Weapon': 'Weapons',
  'Character/Accessory': 'Accessories',
  'Character/Ring': 'Rings',
  'Character/Afterimage': 'Weapon swings',
  'Character/PetEquip': 'Pet equipment',
  'Character/TamingMob': 'Mounts',
  Mob: 'Monsters',
  Npc: 'NPCs',
  Item: 'Item icons',
  Skill: 'Skills',
  Effect: 'Effects',
  Reactor: 'Reactors',
  'Map/Back': 'Map backgrounds',
  'Map/Obj': 'Map objects',
  'Map/Tile': 'Map tiles',
  'Map/Map': 'Map previews',
  'Map/MapHelper.img': 'Map markers',
  'Map/Physics.img': 'Map physics',
  UI: 'Client interface',
  Sound: 'Sounds and music',
  Etc: 'Miscellaneous',
};
const imageTypes: Record<string, string> = {
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
};
const soundTypes: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

/** Where an asset belongs: its group and the category shown in the tracker. */
export function groupOf(path: string) {
  const parts = path.split('/');
  const top = parts[0]!;
  const img = parts.findIndex((p) => p.endsWith('.img'));
  const inner = parts.slice(img + 1);
  let depth = 0;
  if (top === 'Item' && parts[1] !== 'Pet') depth = 1;
  else if (top === 'Skill') depth = inner[0] === 'skill' ? 2 : 1;
  else if (top === 'Map' && parts[1] === 'Obj') depth = 1;
  else if (top === 'Effect' || top === 'UI' || top === 'Sound') depth = 1;
  else if (top === 'Reactor') depth = 2;
  const id = [...parts.slice(0, img + 1), ...inner.slice(0, depth)].join('/');
  const category =
    top === 'Character'
      ? 'Character/' + (parts[1]!.endsWith('.img') ? 'Body' : parts[1])
      : top === 'Map'
        ? 'Map/' + parts[1]
        : top;
  return { id, category };
}

export class ArtLibrary {
  readonly folder: string;
  private readonly archive: WzSource;
  private readonly data: Data;
  private readonly store: Store;
  private assets: Asset[] = [];
  private groups: AssetGroup[] = [];
  private byGroup = new Map<string, AssetGroup>();
  private building?: Promise<void>;
  private replacements = new Map<string, Replacement>();
  private manifest: Manifest = { version: 1, groups: {}, assets: {} };
  /** Whether decisions can be written back to the folder's manifest. */
  writable = true;
  /** Changes whenever a replacement or a decision about one does. */
  revision = '';
  scanned = 0;
  private seenPaths: Map<string, number>;
  private pending = new Map<string, number>();
  private readonly marked = new Map<string, Buffer>();
  private readonly timer: NodeJS.Timeout;

  constructor(archive: WzSource, folder: string, data: Data, store: Store) {
    this.archive = archive;
    this.folder = folder;
    this.data = data;
    this.store = store;
    this.seenPaths = store.assetsSeen();
    this.loadManifest();
    this.rescan();
    this.timer = setInterval(() => this.flush(), 60_000);
    this.timer.unref();
  }
  close() {
    clearInterval(this.timer);
    this.flush();
  }

  // ---- Catalog ----
  /** Walk the archive once, yielding between images so the game keeps running. */
  catalog() {
    this.building ??= (async () => {
      const assets: Asset[] = [];
      const groups: AssetGroup[] = [];
      let open: AssetGroup | undefined;
      const add = (asset: Asset) => {
        const { id, category } = groupOf(asset.path);
        if (open?.id !== id) {
          if (open) open.end = assets.length;
          open = { id, category, label: this.label(id), start: assets.length, end: assets.length };
          groups.push(open);
        }
        assets.push(asset);
      };
      const walk = (props: Props, path: string) => {
        for (const [key, v] of props) {
          const at = path + '/' + key;
          if (isCanvas(v)) {
            const o = v.children.get('origin');
            const origin = isVector(o) ? o : { x: 0, y: 0 };
            add({ path: at, kind: 'image', w: v.width, h: v.height, x: -origin.x, y: -origin.y });
            walk(v.children, at);
          } else if (isSound(v)) add({ path: at, kind: 'sound', w: 0, h: 0, x: 0, y: 0 });
          else if (isProps(v)) walk(v, at);
        }
      };
      let n = 0;
      const dir = async (d: Directory, path: string) => {
        for (const name of [...d.images.keys()].sort()) {
          if (path === 'String/') continue;
          const img = this.archive.image(path + name);
          if (img) walk(img, path + name);
          if (++n % 25 === 0) await new Promise((r) => setImmediate(r));
        }
        for (const name of [...d.dirs.keys()].sort()) await dir(d.dirs.get(name)!, path + name + '/');
      };
      for (const name of [...this.archive.root.dirs.keys()].sort())
        await dir(this.archive.root.dirs.get(name)!, name + '/');
      if (open) open.end = assets.length;
      // An image path can appear in more than one walk only through links,
      // which the walk skips, so the list is already unique.
      this.assets = assets;
      this.groups = groups;
      this.byGroup = new Map(groups.map((g) => [g.id, g]));
    })();
    return this.building;
  }
  private label(id: string) {
    const parts = id.split('/');
    const top = parts[0];
    const num = (s: string | undefined) => Number.parseInt((s ?? '').replace('.img', ''), 10);
    const names = this.data.names;
    if (top === 'Mob') return names.Mobs[num(parts[1])] ?? 'Monster ' + num(parts[1]);
    if (top === 'Npc') return names.Npcs[num(parts[1])] ?? 'NPC ' + num(parts[1]);
    if (top === 'Item') {
      const id = num(parts.at(-1));
      return names.Items[id] ?? 'Item ' + id;
    }
    if (top === 'Skill' && parts[2] === 'skill')
      return names.Skills[num(parts[3])] ?? 'Skill ' + parts[3];
    if (top === 'Character') {
      const id = num(parts.at(-1));
      if (parts[1] === 'Hair') return names.Items[id] ?? 'Hair ' + id;
      if (parts[1] === 'Face') return names.Items[id] ?? 'Face ' + id;
      if (parts.length === 2)
        return id < 10000 ? 'Body (skin ' + (id % 100) + ')' : 'Head (skin ' + (id % 100) + ')';
      return names.Items[id] ?? parts[1] + ' ' + id;
    }
    if (top === 'Map' && parts[1] === 'Map') {
      const id = num(parts.at(-1));
      return (names.Maps[id] ?? 'Map ' + id) + ' preview';
    }
    if (top === 'Sound') return parts.slice(1).join(' / ').replace('.img', '');
    return parts.slice(1).join(' / ').replaceAll('.img', '');
  }

  // ---- Replacements ----
  /** Index the replacement folder. Returns how many files it holds. */
  rescan() {
    const found = new Map<string, Replacement>();
    const visit = (dir: string) => {
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const file = join(dir, e.name);
        if (e.isDirectory()) visit(file);
        else if (e.isFile()) {
          const ext = extname(e.name).toLowerCase();
          const type = imageTypes[ext] ?? soundTypes[ext];
          if (!type) continue;
          const path = relative(this.folder, file).split(sep).join('/').slice(0, -ext.length);
          if (!path.includes('.img/')) continue;
          const stat = statSync(file);
          const r: Replacement = {
            file,
            type,
            ext: ext.slice(1),
            bytes: stat.size,
            modified: stat.mtimeMs,
          };
          if (ext === '.png') Object.assign(r, pngSize(file));
          // When both a PNG and an SVG exist, the vector wins.
          const there = found.get(path);
          if (!there || ext === '.svg') found.set(path, r);
        }
      }
    };
    visit(this.folder);
    this.replacements = found;
    this.marked.clear();
    this.scanned = Date.now();
    this.revise();
    return found.size;
  }
  /** The decision that applies to an asset: its own, else its group's. */
  decision(path: string): Decision {
    const own = this.manifest.assets[path];
    if (own?.use) return own;
    const group = this.manifest.groups[groupOf(path).id];
    return { ...group, ...own, use: own?.use ?? group?.use };
  }
  replacement(path: string) {
    return this.replacements.get(path);
  }
  /** The replacement to draw for an asset, unless it is missing or set to keep the original. */
  active(path: string) {
    const r = this.replacements.get(path);
    return r && this.decision(path).use !== 'old' ? r : undefined;
  }
  /** Bytes for a replacement file, read fresh so new drawings show without a restart. */
  file(r: Replacement) {
    try {
      return readFileSync(r.file);
    } catch {
      return undefined;
    }
  }
  /** Record a decision for an asset or a whole group; use null to inherit again. */
  decide(
    target: 'asset' | 'group',
    id: string,
    use: 'new' | 'old' | null,
    note: string | undefined,
    by: string,
  ) {
    const table = target === 'asset' ? this.manifest.assets : this.manifest.groups;
    const entry: Decision = { ...table[id] };
    if (use) entry.use = use;
    else delete entry.use;
    if (note !== undefined) {
      if (note.trim()) entry.note = note.trim().slice(0, 500);
      else delete entry.note;
    }
    if (entry.use || entry.note) table[id] = { ...entry, by, updated: Date.now() };
    else delete table[id];
    this.marked.clear();
    this.revise();
    return this.saveManifest();
  }
  private revise() {
    const files = [...this.replacements].map(([path, r]) => [path, r.bytes, r.modified]);
    this.revision = files.length
      ? createHash('sha1')
          .update(JSON.stringify([files, this.manifest]))
          .digest('base64url')
      : '';
  }
  private get manifestFile() {
    return join(this.folder, 'manifest.json');
  }
  private loadManifest() {
    try {
      const raw = JSON.parse(readFileSync(this.manifestFile, 'utf8')) as Partial<Manifest>;
      this.manifest = { version: 1, groups: raw.groups ?? {}, assets: raw.assets ?? {} };
    } catch {
      // No decisions yet.
    }
  }
  private saveManifest() {
    try {
      if (!existsSync(this.folder)) mkdirSync(this.folder, { recursive: true });
      const sorted = (o: Record<string, Decision>) =>
        Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
      const body = {
        version: 1,
        groups: sorted(this.manifest.groups),
        assets: sorted(this.manifest.assets),
      };
      const temp = this.manifestFile + '.tmp';
      writeFileSync(temp, JSON.stringify(body, null, 2) + '\n');
      renameSync(temp, this.manifestFile);
      this.writable = true;
    } catch {
      this.writable = false;
    }
    return this.writable;
  }

  // ---- What players see ----
  /** Note that a player was shown an asset. Counts are saved once a minute. */
  seen(path: string) {
    this.pending.set(path, (this.pending.get(path) ?? 0) + 1);
    if (!this.seenPaths.has(path)) this.seenPaths.set(path, 0);
  }
  hits(path: string) {
    return (this.seenPaths.get(path) ?? 0) + (this.pending.get(path) ?? 0);
  }
  private flush() {
    if (!this.pending.size) return;
    const batch = [...this.pending];
    this.pending.clear();
    for (const [path, n] of batch) this.seenPaths.set(path, (this.seenPaths.get(path) ?? 0) + n);
    try {
      this.store.recordAssetsSeen(batch, Date.now());
    } catch (e) {
      console.warn('Could not save asset usage', (e as Error).message);
    }
  }

  // ---- Serving ----
  /** An image for a player in the given mode; undefined means serve the original. */
  image(path: string, mode: ArtMode): { type: string; body: Buffer } | undefined {
    if (mode === 'original') return;
    const r = this.active(path);
    if (r && r.type.startsWith('image/')) {
      const body = this.file(r);
      if (body) return { type: r.type, body };
    }
    if (mode !== 'mark') return;
    // Without a replacement, the original is tinted so gaps stand out.
    let body = this.marked.get(path);
    if (!body) {
      const hit = this.archive.find(path);
      if (!hit || !isCanvas(hit.value)) return;
      body = tinted(hit.value);
      this.marked.set(path, body);
      if (this.marked.size > 3000) this.marked.delete(this.marked.keys().next().value!);
    }
    return { type: 'image/png', body };
  }
  sound(path: string, mode: ArtMode): { type: string; body: Buffer } | undefined {
    if (mode === 'original') return;
    const r = this.active(path);
    if (!r || !r.type.startsWith('audio/')) return;
    const body = this.file(r);
    return body && { type: r.type, body };
  }

  // ---- Reports for the admin portal ----
  async summary() {
    await this.catalog();
    const rows = new Map<
      string,
      {
        id: string;
        label: string;
        total: number;
        images: number;
        sounds: number;
        replaced: number;
        active: number;
        keptOld: number;
        seen: number;
        seenReplaced: number;
      }
    >();
    for (const g of this.groups) {
      let row = rows.get(g.category);
      if (!row) {
        row = {
          id: g.category,
          label: categoryLabels[g.category] ?? g.category,
          total: 0,
          images: 0,
          sounds: 0,
          replaced: 0,
          active: 0,
          keptOld: 0,
          seen: 0,
          seenReplaced: 0,
        };
        rows.set(g.category, row);
      }
      for (let i = g.start; i < g.end; i++) {
        const a = this.assets[i]!;
        const s = this.status(a.path);
        row.total++;
        if (a.kind === 'image') row.images++;
        else row.sounds++;
        if (s.replaced) row.replaced++;
        if (s.active) row.active++;
        if (s.keptOld) row.keptOld++;
        if (s.seen) {
          row.seen++;
          if (s.active) row.seenReplaced++;
        }
      }
    }
    const categories = [...rows.values()];
    const sum = (k: 'total' | 'replaced' | 'active' | 'keptOld' | 'seen' | 'seenReplaced') =>
      categories.reduce((n, c) => n + c[k], 0);
    const known = new Set(this.assets.map((a) => a.path));
    return {
      folder: this.folder,
      writable: this.writable,
      scanned: this.scanned,
      files: this.replacements.size,
      // Files whose path matches nothing in the archive, usually a typo in the name.
      strays: [...this.replacements.keys()].filter((p) => !known.has(p)).slice(0, 50),
      totals: {
        total: sum('total'),
        replaced: sum('replaced'),
        active: sum('active'),
        keptOld: sum('keptOld'),
        seen: sum('seen'),
        seenReplaced: sum('seenReplaced'),
      },
      categories,
    };
  }
  status(path: string) {
    const replaced = this.replacements.has(path);
    const use = this.decision(path).use;
    return {
      replaced,
      active: replaced && use !== 'old',
      keptOld: replaced && use === 'old',
      seen: this.seenPaths.has(path) || this.pending.has(path),
    };
  }
  /** Groups matching a category, a status filter and a search, busiest first when asked. */
  async findGroups(
    opts: {
      category?: string;
      filter?: string;
      q?: string;
      sort?: string;
      offset?: number;
      limit?: number;
    },
    all = false,
  ) {
    await this.catalog();
    const q = (opts.q ?? '').trim().toLowerCase();
    const rows = [];
    for (const g of this.groups) {
      if (opts.category && g.category !== opts.category) continue;
      if (q && !g.id.toLowerCase().includes(q) && !g.label.toLowerCase().includes(q)) continue;
      const row = this.groupRow(g);
      const f = opts.filter;
      if (f === 'missing' && row.replaced >= row.count) continue;
      if (f === 'replaced' && !row.replaced) continue;
      if (f === 'kept' && !row.keptOld) continue;
      if (f === 'seen' && !row.seen) continue;
      if (f === 'seen-missing' && !(row.seen && row.seenMissing)) continue;
      if (f === 'unseen' && row.seen) continue;
      if (f === 'noted' && !row.notes) continue;
      rows.push(row);
    }
    if (opts.sort === 'seen') rows.sort((a, b) => b.hits - a.hits || a.id.localeCompare(b.id));
    const offset = Math.max(0, opts.offset ?? 0),
      limit = all ? rows.length : Math.min(Math.max(1, opts.limit ?? 40), 200);
    return { total: rows.length, rows: rows.slice(offset, offset + limit) };
  }
  private groupRow(g: AssetGroup) {
    let replaced = 0,
      active = 0,
      keptOld = 0,
      seen = 0,
      seenMissing = 0,
      hits = 0,
      notes = 0;
    for (let i = g.start; i < g.end; i++) {
      const a = this.assets[i]!;
      const s = this.status(a.path);
      if (s.replaced) replaced++;
      if (s.active) active++;
      if (s.keptOld) keptOld++;
      if (s.seen) {
        seen++;
        if (!s.active) seenMissing++;
      }
      hits += this.hits(a.path);
      if (this.manifest.assets[a.path]?.note) notes++;
    }
    const decision = this.manifest.groups[g.id] ?? {};
    if (decision.note) notes++;
    const first = this.assets[g.start]!;
    return {
      id: g.id,
      label: g.label,
      category: g.category,
      count: g.end - g.start,
      replaced,
      active,
      keptOld,
      seen,
      seenMissing,
      hits,
      notes,
      decision,
      preview: { path: first.path, kind: first.kind, w: first.w, h: first.h },
    };
  }
  async group(id: string) {
    await this.catalog();
    const g = this.byGroup.get(id);
    if (!g) return;
    return {
      ...this.groupRow(g),
      assets: this.assets.slice(g.start, g.end).map((a) => {
        const r = this.replacements.get(a.path);
        return {
          ...a,
          ...this.status(a.path),
          hits: this.hits(a.path),
          decision: this.manifest.assets[a.path] ?? {},
          replacement: r && {
            ext: r.ext,
            bytes: r.bytes,
            width: r.width,
            height: r.height,
            modified: r.modified,
            // How many times the original's resolution the file is.
            scale: r.width && a.w ? Math.round((r.width / a.w) * 100) / 100 : undefined,
          },
        };
      }),
    };
  }
  /**
   * The work list for whoever draws replacements: every matching asset with its
   * size, origin and frame timing, where the original can be fetched, and the
   * file name a replacement should use.
   */
  async export(opts: { category?: string; filter?: string; q?: string; group?: string }, limit = 20000) {
    await this.catalog();
    const groups = opts.group
      ? [this.byGroup.get(opts.group)].filter((g): g is AssetGroup => !!g)
      : (await this.findGroups({ ...opts, offset: 0 }, true)).rows.map((r) => this.byGroup.get(r.id)!);
    const out = [];
    for (const g of groups)
      for (let i = g.start; i < g.end && out.length < limit; i++) {
        const a = this.assets[i]!;
        const s = this.status(a.path);
        if (opts.filter === 'missing' && s.replaced) continue;
        if (opts.filter === 'seen-missing' && (!s.seen || s.active)) continue;
        if (opts.filter === 'replaced' && !s.replaced) continue;
        const delay = a.kind === 'image' ? this.archive.get(a.path + '/delay') : undefined;
        out.push({
          path: a.path,
          kind: a.kind,
          group: g.id,
          label: g.label,
          category: g.category,
          ...(a.kind === 'image' && {
            width: a.w,
            height: a.h,
            originX: -a.x,
            originY: -a.y,
            ...(typeof delay === 'number' && { delay }),
          }),
          seen: s.seen,
          replaced: s.replaced,
          original: '/admin/api/assets/file/original/' + encodePath(a.path),
          // Where a finished replacement goes, inside the replacement folder.
          file: a.path + (a.kind === 'image' ? '.png' : '.mp3'),
        });
      }
    return { folder: this.folder, truncated: out.length >= limit, assets: out };
  }
  /** The original bytes for the portal's previews and exports. */
  original(path: string): { type: string; body: Buffer } | undefined {
    const v = this.archive.get(path);
    if (isCanvas(v)) return { type: 'image/png', body: png(v.width, v.height, pixels(v)) };
    if (isSound(v))
      return {
        type: v.data.toString('latin1', 0, 4) === 'RIFF' ? 'audio/wav' : 'audio/mpeg',
        body: v.data,
      };
  }
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');
/** Width and height from a PNG's header, without decoding it. */
function pngSize(file: string) {
  try {
    const head = Buffer.alloc(24);
    const fd = openSync(file, 'r');
    try {
      readSync(fd, head, 0, 24, 0);
    } finally {
      closeSync(fd);
    }
    if (head.toString('latin1', 12, 16) !== 'IHDR') return {};
    return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
  } catch {
    return {};
  }
}
/** The original canvas washed in magenta, so art without a replacement stands out. */
function tinted(c: Canvas) {
  const px = Buffer.from(pixels(c));
  for (let i = 0; i < px.length; i += 4) {
    if (!px[i + 3]) continue;
    const grey = (px[i]! + px[i + 1]! + px[i + 2]!) / 3;
    px[i] = Math.round(grey * 0.35 + 255 * 0.65);
    px[i + 1] = Math.round(grey * 0.35 + 40 * 0.65);
    px[i + 2] = Math.round(grey * 0.35 + 200 * 0.65);
  }
  return png(c.width, c.height, px);
}
