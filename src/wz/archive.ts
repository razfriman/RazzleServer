// Reader for PKG1 client archives: the single Data.wz of the v40b client, and the
// split Character.wz, Map.wz and so on of later clients such as GMS v55. Names and
// string values are masked, and from GMS clients also XORed with a key stream: AES
// over the region's IV. The v40 archive's IV is zero, which makes that stream zero.
// Images are parsed lazily. Canvas and sound bytes stay compressed until asked for.
import { createCipheriv } from 'node:crypto';
import { closeSync, existsSync, openSync, readdirSync, readSync, fstatSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { constants, inflateSync } from 'node:zlib';

// Client streams often end without the zlib trailer.
const inflate = (b: Buffer) => inflateSync(b, { finishFlush: constants.Z_SYNC_FLUSH });

export class WzError extends Error {}

// The client's AES key, and the IVs that seed each region's key stream.
const userKey = Buffer.from([
  0x13, 0, 0, 0, 0x08, 0, 0, 0, 0x06, 0, 0, 0, 0xb4, 0, 0, 0, 0x1b, 0, 0, 0, 0x0f, 0, 0, 0, 0x33, 0, 0,
  0, 0x52, 0, 0, 0,
]);
export const ivs = {
  none: [0, 0, 0, 0],
  gms: [0x4d, 0x23, 0xc7, 0x2b],
  kms: [0xb9, 0x7d, 0x63, 0xe9],
} as const;
export type Region = keyof typeof ivs;
/** A key stream that grows on demand: AES-ECB of the IV, then of each previous block. */
export class KeyStream {
  private bytes = Buffer.alloc(0);
  readonly zero: boolean;
  private readonly iv: readonly number[];
  constructor(iv: readonly number[]) {
    this.iv = iv;
    this.zero = iv.every((b) => b === 0);
  }
  /** At least n bytes of the stream. A zero IV gives zeros, which change nothing. */
  take(n: number) {
    if (this.bytes.length >= n) return this.bytes;
    const size = Math.max(n, this.bytes.length * 2, 0x10000);
    const out = Buffer.alloc(Math.ceil(size / 16) * 16);
    if (!this.zero) {
      const aes = createCipheriv('aes-256-ecb', userKey, null).setAutoPadding(false);
      let block = Buffer.from(Array.from({ length: 16 }, (_, i) => this.iv[i % 4]!));
      for (let i = 0; i < out.length; i += 16) {
        block = aes.update(i === 0 ? block : out.subarray(i - 16, i));
        block.copy(out, i);
      }
    }
    this.bytes = out;
    return out;
  }
}
const streams = new Map<Region, KeyStream>();
export const keyStream = (region: Region) => {
  let s = streams.get(region);
  if (!s) streams.set(region, (s = new KeyStream(ivs[region])));
  return s;
};

export interface Vector {
  x: number;
  y: number;
}
export interface Canvas {
  kind: 'canvas';
  width: number;
  height: number;
  format: number;
  children: Props;
  /** Compressed pixel data inside the image buffer. */
  data: Buffer;
  /** The key stream that chunked pixel data is XORed with. */
  key?: KeyStream;
}
export interface Sound {
  kind: 'sound';
  duration: number;
  data: Buffer;
}
export interface Link {
  kind: 'uol';
  path: string;
}
export type Value =
  null | number | string | Vector | Canvas | Sound | Link | { kind: 'convex'; points: Value[] } | Props;
export type Props = Map<string, Value>;

export const isProps = (v: Value | undefined): v is Props => v instanceof Map;
export const isCanvas = (v: Value | undefined): v is Canvas =>
  !!v && typeof v === 'object' && 'kind' in v && v.kind === 'canvas';
export const isSound = (v: Value | undefined): v is Sound =>
  !!v && typeof v === 'object' && 'kind' in v && v.kind === 'sound';
export const isLink = (v: Value | undefined): v is Link =>
  !!v && typeof v === 'object' && 'kind' in v && v.kind === 'uol';
export const isVector = (v: Value | undefined): v is Vector =>
  !!v && typeof v === 'object' && !(v instanceof Map) && !('kind' in v) && 'x' in v;

// Masks used by the archive for ASCII and UTF-16 strings, on top of the key stream.
function ascii(bytes: Buffer, key: KeyStream) {
  const k = key.take(bytes.length);
  let out = '';
  for (let i = 0; i < bytes.length; i++)
    out += String.fromCharCode(bytes[i]! ^ ((0xaa + i) & 0xff) ^ k[i]!);
  return out;
}
function utf16(bytes: Buffer, key: KeyStream) {
  const k = key.take(bytes.length);
  let out = '';
  for (let i = 0; i < bytes.length; i += 2)
    out += String.fromCharCode(
      bytes.readUInt16LE(i) ^ ((0xaaaa + i / 2) & 0xffff) ^ (k[i]! | (k[i + 1]! << 8)),
    );
  return out;
}

class Cursor {
  readonly buf: Buffer;
  pos: number;
  readonly key: KeyStream;
  constructor(buf: Buffer, pos = 0, key = keyStream('none')) {
    this.buf = buf;
    this.pos = pos;
    this.key = key;
  }
  at(pos: number) {
    return new Cursor(this.buf, pos, this.key);
  }
  private need(n: number) {
    if (this.pos + n > this.buf.length) throw new WzError('Truncated archive data');
    const at = this.pos;
    this.pos += n;
    return at;
  }
  u8() {
    return this.buf[this.need(1)]!;
  }
  i8() {
    return this.buf.readInt8(this.need(1));
  }
  i16() {
    return this.buf.readInt16LE(this.need(2));
  }
  u16() {
    return this.buf.readUInt16LE(this.need(2));
  }
  i32() {
    return this.buf.readInt32LE(this.need(4));
  }
  u32() {
    return this.buf.readUInt32LE(this.need(4));
  }
  f32() {
    return this.buf.readFloatLE(this.need(4));
  }
  f64() {
    return this.buf.readDoubleLE(this.need(8));
  }
  bytes(n: number) {
    const at = this.need(n);
    return this.buf.subarray(at, at + n);
  }
  int() {
    const v = this.i8();
    return v === -128 ? this.i32() : v;
  }
  long() {
    const v = this.i8();
    return v === -128 ? Number(this.buf.readBigInt64LE(this.need(8))) : v;
  }
  string() {
    const len = this.i8();
    if (len === 0) return '';
    if (len > 0) {
      const n = len === 127 ? this.i32() : len;
      return utf16(this.bytes(n * 2), this.key);
    }
    const n = len === -128 ? this.i32() : -len;
    return ascii(this.bytes(n), this.key);
  }
}

interface Entry {
  name: string;
  size: number;
  offset: number;
}
export interface Directory {
  dirs: Map<string, Directory>;
  images: Map<string, Entry>;
}

/** Everything that reads client data: one archive file, or a folder of split ones. */
export interface WzSource {
  readonly version: number;
  /** Tells these files from any others: their names, sizes and when they last changed. */
  readonly stamp: string;
  readonly root: Directory;
  has(path: string): boolean;
  list(path: string): { dirs: string[]; images: string[] } | undefined;
  image(path: string): Props | undefined;
  get(path: string): Value | undefined;
  find(path: string): { value: Value; path: string } | undefined;
  close(): void;
}
export interface ArchiveOptions {
  /** The client version. Unset, it is found from the archive's header. */
  version?: number;
  /** Whose key stream the strings use. Unset or 'auto', each is tried. */
  region?: Region | 'auto';
  cacheSize?: number;
}
const versionHash = (version: number) => {
  let hash = 0;
  for (const ch of String(version)) hash = (hash * 32 + ch.charCodeAt(0) + 1) >>> 0;
  return hash;
};
const versionCheck = (hash: number) =>
  0xff ^ ((hash >>> 24) & 0xff) ^ ((hash >>> 16) & 0xff) ^ ((hash >>> 8) & 0xff) ^ (hash & 0xff);
/** Whether a parsed directory looks real: readable names, and images named *.img. */
function plausible(dir: Directory, depth = 0): boolean {
  const names = [...dir.dirs.keys(), ...dir.images.keys()];
  if (!names.length) return depth > 0;
  if (!names.every((n) => /^[\x20-\x7e]{1,128}$/.test(n))) return false;
  if (![...dir.images.keys()].every((n) => n.endsWith('.img'))) return false;
  return depth > 1 || [...dir.dirs.values()].every((d) => plausible(d, depth + 1));
}

export class Archive implements WzSource {
  private readonly fd: number;
  private readonly start: number;
  private hash = 0;
  readonly version: number;
  readonly stamp: string;
  readonly region: Region;
  private readonly key: KeyStream;
  /**
   * The key images are read with. Usually the directory's, but some repacked
   * clients (such as one GMS v55 set) keep plain folder names while encrypting
   * images with another region's key, so it is found from the first image read.
   */
  private imageRegion?: Region;
  readonly root: Directory;
  private readonly cache = new Map<string, Props>();
  private readonly limit: number;

  constructor(path: string, options: number | ArchiveOptions = {}, cacheSize = 256) {
    const opts =
      typeof options === 'number' ? { version: options, cacheSize } : { cacheSize, ...options };
    this.fd = openSync(path, 'r');
    const { size: bytes, mtimeMs } = fstatSync(this.fd);
    this.stamp = [basename(path), bytes, mtimeMs].join(':');
    this.limit = opts.cacheSize ?? 256;
    try {
      const head = this.read(0, 16);
      if (head.toString('latin1', 0, 4) !== 'PKG1') throw new WzError('Not a PKG1 archive');
      const start = head.readUInt32LE(12);
      const size = fstatSync(this.fd).size;
      const check = this.read(start, 2).readUInt16LE(0);
      // The header keeps only a checksum of the version, so every version whose
      // checksum matches is tried, with each region's key, until the directory
      // reads as real names.
      const versions = opts.version
        ? [opts.version]
        : [40, 55, ...Array.from({ length: 400 }, (_, i) => i + 1)].filter(
            (v, i, all) => all.indexOf(v) === i && versionCheck(versionHash(v)) === check,
          );
      const regions: Region[] =
        opts.region && opts.region !== 'auto' ? [opts.region] : ['none', 'gms', 'kms'];
      // The directory tree is small. Read it once with a generous window.
      const window = this.read(0, Math.min(size, 4 << 20));
      this.start = start;
      let found: { version: number; region: Region; root: Directory } | undefined;
      search: for (const version of versions) {
        this.hash = versionHash(version);
        if (versionCheck(this.hash) !== check) continue;
        for (const region of regions) {
          try {
            const root = this.directory(new Cursor(window, start + 2, keyStream(region)));
            if (plausible(root)) {
              found = { version, region, root };
              break search;
            }
          } catch {
            // Not this version or key.
          }
        }
      }
      if (!found)
        throw new WzError(
          opts.version ? `Archive is not client version ${opts.version}` : 'Could not read the archive',
        );
      this.version = found.version;
      this.region = found.region;
      this.key = keyStream(found.region);
      this.root = found.root;
    } catch (e) {
      closeSync(this.fd);
      throw e;
    }
  }
  close() {
    closeSync(this.fd);
  }
  private read(offset: number, size: number) {
    const buf = Buffer.allocUnsafe(size);
    const n = readSync(this.fd, buf, 0, size, offset);
    return n === size ? buf : buf.subarray(0, n);
  }
  private offset(c: Cursor) {
    let v = ((c.pos - this.start) ^ 0xffffffff) >>> 0;
    v = Math.imul(v, this.hash) >>> 0;
    v = (v - 0x581c3f6d) >>> 0;
    const r = v & 0x1f;
    v = ((v << r) | (v >>> (32 - r))) >>> 0;
    return ((v ^ c.u32()) + this.start * 2) >>> 0;
  }
  private directory(c: Cursor): Directory {
    const dir: Directory = { dirs: new Map(), images: new Map() };
    const pending: [string, number][] = [];
    for (let i = c.int(); i > 0; i--) {
      let type = c.u8();
      let name: string;
      if (type === 1) {
        c.pos += 10;
        continue;
      } else if (type === 2) {
        const ref = c.at(this.start + c.i32());
        type = ref.u8();
        name = ref.string();
      } else if (type === 3 || type === 4) name = c.string();
      else throw new WzError('Unknown directory entry ' + type);
      const size = c.int();
      c.int(); // checksum
      const offset = this.offset(c);
      if (type === 3) pending.push([name, offset]);
      else dir.images.set(name, { name, size, offset });
    }
    for (const [name, offset] of pending) dir.dirs.set(name, this.directory(c.at(offset)));
    return dir;
  }
  private entry(path: string) {
    const parts = path.split('/').filter(Boolean);
    let dir: Directory | undefined = this.root;
    for (let i = 0; i < parts.length - 1 && dir; i++) dir = dir.dirs.get(parts[i]!);
    return dir?.images.get(parts.at(-1)!);
  }
  has(path: string) {
    return !!this.entry(path);
  }
  /** List image names inside a directory such as "Map/Map/Map1". */
  list(path: string) {
    let dir: Directory | undefined = this.root;
    for (const part of path.split('/').filter(Boolean)) dir = dir?.dirs.get(part);
    return dir ? { dirs: [...dir.dirs.keys()], images: [...dir.images.keys()] } : undefined;
  }
  /** Parse an image such as "Mob/0100100.img". */
  image(path: string): Props | undefined {
    const hit = this.cache.get(path);
    if (hit) {
      this.cache.delete(path);
      this.cache.set(path, hit);
      return hit;
    }
    const e = this.entry(path);
    if (!e) return;
    const buf = this.read(e.offset, e.size);
    const tried = this.imageRegion
      ? [this.imageRegion, ...(['none', 'gms', 'kms'] as const).filter((r) => r !== this.imageRegion)]
      : [this.region, ...(['none', 'gms', 'kms'] as const).filter((r) => r !== this.region)];
    let c: Cursor | undefined;
    let kind = '';
    for (const region of tried) {
      const at = new Cursor(buf, 0, region === this.region ? this.key : keyStream(region));
      try {
        kind = this.block(at);
      } catch {
        continue;
      }
      if (kind === 'Property') {
        c = at;
        this.imageRegion = region;
        break;
      }
    }
    if (!c) throw new WzError(`Unexpected image type ${kind} in ${path}`);
    c.u16();
    const props = this.props(c);
    this.cache.set(path, props);
    if (this.cache.size > this.limit) this.cache.delete(this.cache.keys().next().value!);
    return props;
  }
  /** Resolve "Mob/0100100.img/stand/0" and follow UOL links. */
  get(path: string): Value | undefined {
    return this.find(path)?.value;
  }
  /** Resolve a path and report the canonical path after following links. */
  find(path: string): { value: Value; path: string } | undefined {
    const at = path.indexOf('.img');
    if (at < 0) return;
    const file = path.slice(0, at + 4);
    const root = this.image(file);
    if (!root) return;
    const parts = path
      .slice(at + 4)
      .split('/')
      .filter(Boolean);
    const hit = resolve(root, parts);
    return hit && { value: hit.value, path: [file, ...hit.parts].join('/') };
  }
  private block(c: Cursor) {
    const type = c.u8();
    if (type === 0x00 || type === 0x73) return c.string();
    if (type === 0x01 || type === 0x1b) return c.at(c.i32()).string();
    throw new WzError('Unknown string block ' + type);
  }
  private props(c: Cursor): Props {
    const out: Props = new Map();
    for (let n = c.int(); n > 0; n--) {
      const name = this.block(c);
      const type = c.u8();
      switch (type) {
        case 0:
          out.set(name, null);
          break;
        case 2:
        case 11:
          out.set(name, c.i16());
          break;
        case 3:
        case 19:
          out.set(name, c.int());
          break;
        case 20:
          out.set(name, c.long());
          break;
        case 4:
          out.set(name, c.u8() === 0x80 ? c.f32() : 0);
          break;
        case 5:
          out.set(name, c.f64());
          break;
        case 8:
          out.set(name, this.block(c));
          break;
        case 9: {
          const size = c.u32();
          const end = c.pos + size;
          out.set(name, this.extended(c, end));
          c.pos = end;
          break;
        }
        default:
          throw new WzError(`Unknown property type ${type} at ${name}`);
      }
    }
    return out;
  }
  private extended(c: Cursor, end: number): Value {
    const kind = this.block(c);
    switch (kind) {
      case 'Property':
        c.u16();
        return this.props(c);
      case 'Canvas': {
        c.u8();
        const children: Props = c.u8() === 1 ? (c.u16(), this.props(c)) : new Map();
        const width = c.int(),
          height = c.int(),
          format = c.int() + c.u8();
        c.u32();
        const length = c.i32();
        c.u8();
        return {
          kind: 'canvas',
          width,
          height,
          format,
          children,
          data: c.buf.subarray(c.pos, c.pos + length - 1),
          key: c.key,
        };
      }
      case 'Shape2D#Vector2D':
        return { x: c.int(), y: c.int() };
      case 'Shape2D#Convex2D': {
        const points: Value[] = [];
        for (let n = c.int(); n > 0; n--) points.push(this.extended(c, end));
        return { kind: 'convex', points };
      }
      case 'Sound_DX8': {
        c.u8();
        const length = c.int(),
          duration = c.int();
        return { kind: 'sound', duration, data: c.buf.subarray(end - length, end) };
      }
      case 'UOL':
        c.u8();
        return { kind: 'uol', path: this.block(c) };
      default:
        throw new WzError('Unknown extended property ' + kind);
    }
  }
}

/** Walk a property path, following relative UOL links. */
export function resolve(
  root: Props,
  parts: string[],
  depth = 0,
): { value: Value; parts: string[] } | undefined {
  let node: Value | undefined = root;
  for (let i = 0; i < parts.length; i++) {
    if (isCanvas(node)) node = node.children;
    if (!isProps(node)) return;
    node = node.get(parts[i]!);
    if (isLink(node)) {
      if (depth > 8) return;
      // A link is relative to the property that contains it.
      const norm: string[] = [];
      for (const t of [...parts.slice(0, i), ...node.path.split('/')]) {
        if (t === '..') norm.pop();
        else if (t && t !== '.') norm.push(t);
      }
      return resolve(root, [...norm, ...parts.slice(i + 1)], depth + 1);
    }
  }
  return node === undefined ? undefined : { value: node, parts };
}

/** Decode a canvas to straight RGBA bytes. */
export function pixels(canvas: Canvas): Buffer {
  const { width: w, height: h, format } = canvas;
  let raw: Buffer;
  const d = canvas.data;
  if (d.length >= 2 && d[0] === 0x78 && d.readUInt16BE(0) % 31 === 0) raw = inflate(d);
  else {
    // Chunked layout: little-endian length-prefixed zlib blocks, each XORed with
    // the key stream from its start.
    const parts: Buffer[] = [];
    const key = canvas.key && !canvas.key.zero ? canvas.key : undefined;
    for (let i = 0; i + 4 <= d.length;) {
      const n = d.readInt32LE(i);
      i += 4;
      const block = d.subarray(i, i + n);
      if (key) {
        const k = key.take(n),
          plain = Buffer.allocUnsafe(block.length);
        for (let j = 0; j < block.length; j++) plain[j] = block[j]! ^ k[j]!;
        parts.push(plain);
      } else parts.push(block);
      i += n;
    }
    raw = inflate(Buffer.concat(parts));
  }
  const out = Buffer.alloc(w * h * 4);
  if (format === 1) {
    for (let i = 0, o = 0; i + 1 < raw.length && o < out.length; i += 2, o += 4) {
      const lo = raw[i]!,
        hi = raw[i + 1]!;
      out[o] = (hi & 0x0f) * 17;
      out[o + 1] = (lo >> 4) * 17;
      out[o + 2] = (lo & 0x0f) * 17;
      out[o + 3] = (hi >> 4) * 17;
    }
  } else if (format === 2) {
    for (let i = 0; i + 3 < raw.length && i < out.length; i += 4) {
      out[i] = raw[i + 2]!;
      out[i + 1] = raw[i + 1]!;
      out[i + 2] = raw[i]!;
      out[i + 3] = raw[i + 3]!;
    }
  } else if (format === 513) {
    for (let i = 0, o = 0; i + 1 < raw.length && o < out.length; i += 2, o += 4)
      rgb565(raw.readUInt16LE(i), out, o);
  } else if (format === 517) {
    // 16x16 blocks of a single RGB565 colour.
    for (let by = 0, i = 0; by < h; by += 16)
      for (let bx = 0; bx < w; bx += 16, i += 2) {
        const v = raw.readUInt16LE(i);
        for (let y = by; y < Math.min(h, by + 16); y++)
          for (let x = bx; x < Math.min(w, bx + 16); x++) rgb565(v, out, (y * w + x) * 4);
      }
  } else throw new WzError('Unsupported canvas format ' + format);
  return out;
}
function rgb565(v: number, out: Buffer, o: number) {
  out[o] = (((v >> 11) & 0x1f) * 255) / 31;
  out[o + 1] = (((v >> 5) & 0x3f) * 255) / 63;
  out[o + 2] = ((v & 0x1f) * 255) / 31;
  out[o + 3] = 255;
}

/**
 * A client whose data is split across Character.wz, Map.wz and so on, read as one
 * tree: each file becomes the folder it is named after, as in a single Data.wz.
 * Base.wz contributes only its root images (smap.img and zmap.img).
 */
export class ArchiveSet implements WzSource {
  readonly version: number;
  readonly stamp: string;
  readonly root: Directory;
  private readonly parts = new Map<string, Archive>();
  private base?: Archive;

  constructor(files: string[], options: ArchiveOptions = {}) {
    try {
      for (const file of files) {
        const name = basename(file).replace(/\.wz$/i, '');
        if (name === 'List') continue;
        const archive = new Archive(file, {
          ...options,
          version: options.version ?? this.parts.values().next().value?.version,
        });
        if (name === 'Base' || name === 'Data') this.base = archive;
        else this.parts.set(name, archive);
      }
    } catch (e) {
      this.close();
      throw e;
    }
    if (!this.parts.size && !this.base) throw new WzError('No client archives found');
    this.version = (this.parts.values().next().value ?? this.base)!.version;
    this.stamp = [this.base, ...this.parts.values()].map((a) => a?.stamp).join();
    const dirs = new Map<string, Directory>();
    // A lone Data.wz keeps its own folders; split files add theirs.
    if (this.base)
      for (const [k, d] of this.base.root.dirs) if (d.dirs.size || d.images.size) dirs.set(k, d);
    for (const [name, a] of this.parts) dirs.set(name, a.root);
    this.root = { dirs, images: this.base?.root.images ?? new Map() };
  }
  private route(path: string): [Archive, string] | undefined {
    const slash = path.indexOf('/');
    const top = slash < 0 ? path : path.slice(0, slash);
    const part = this.parts.get(top);
    if (part) return [part, slash < 0 ? '' : path.slice(slash + 1)];
    return this.base && [this.base, path];
  }
  has(path: string) {
    const r = this.route(path);
    return !!r && r[0].has(r[1]);
  }
  list(path: string) {
    if (!path.split('/').filter(Boolean).length)
      return { dirs: [...this.root.dirs.keys()], images: [...this.root.images.keys()] };
    const r = this.route(path);
    return r && r[0].list(r[1]);
  }
  image(path: string) {
    const r = this.route(path);
    return r && r[0].image(r[1]);
  }
  get(path: string) {
    return this.find(path)?.value;
  }
  find(path: string) {
    const r = this.route(path);
    const hit = r && r[0].find(r[1]);
    if (!hit || !r) return;
    const prefix = r[0] === this.base ? '' : path.slice(0, path.length - r[1].length);
    return { value: hit.value, path: prefix + hit.path };
  }
  close() {
    for (const a of this.parts.values()) a.close();
    this.base?.close();
  }
}

/**
 * Open a client: a Data.wz file, or a folder holding either Data.wz or the split
 * files of later clients. Returns undefined when nothing is there.
 */
export function openClient(
  path: string | undefined,
  options: ArchiveOptions = {},
): WzSource | undefined {
  if (!path || !existsSync(path)) return;
  if (!statSync(path).isDirectory()) return new Archive(path, options);
  const files = readdirSync(path)
    .filter((f) => /\.wz$/i.test(f) && statSync(join(path, f)).isFile())
    .map((f) => join(path, f));
  if (!files.length) return;
  const single = files.find((f) => /^data\.wz$/i.test(basename(f)));
  return single && files.length === 1 ? new Archive(single, options) : new ArchiveSet(files, options);
}
