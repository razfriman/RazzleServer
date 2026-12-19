// Builds small PKG1 archives for tests, in the layout and encryption of real
// client files, so the reader can be checked against every region's key.
import { deflateSync } from 'node:zlib';
import { keyStream, type Region } from '../src/wz/archive.ts';

export type Node =
  | number
  | string
  | { int: number }
  | { vector: [number, number] }
  | { canvas: { width: number; height: number; bgra: Buffer; chunked?: boolean } }
  | { [name: string]: Node };
const isCanvas = (
  v: Node,
): v is { canvas: { width: number; height: number; bgra: Buffer; chunked?: boolean } } =>
  typeof v === 'object' && 'canvas' in v;

class Out {
  parts: Buffer[] = [];
  size = 0;
  push(b: Buffer) {
    this.parts.push(b);
    this.size += b.length;
  }
  u8(v: number) {
    this.push(Buffer.from([v & 0xff]));
  }
  u16(v: number) {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(v);
    this.push(b);
  }
  i32(v: number) {
    const b = Buffer.alloc(4);
    b.writeInt32LE(v);
    this.push(b);
  }
  u32(v: number) {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v >>> 0);
    this.push(b);
  }
  int(v: number) {
    if (v > -128 && v < 128) this.u8(v);
    else {
      this.u8(0x80);
      this.i32(v);
    }
  }
  bytes() {
    return Buffer.concat(this.parts);
  }
}

/** Write a masked, keyed string: ASCII when it can be, else UTF-16. */
function string(out: Out, text: string, region: Region) {
  if (!text) return out.u8(0);
  const key = keyStream(region).take(text.length * 2);
  if (/^[\x00-\x7f]*$/.test(text)) {
    if (text.length < 128) out.u8(-text.length);
    else {
      out.u8(0x80);
      out.i32(text.length);
    }
    out.push(Buffer.from([...text].map((ch, i) => ch.charCodeAt(0) ^ ((0xaa + i) & 0xff) ^ key[i]!)));
  } else {
    if (text.length < 127) out.u8(text.length);
    else {
      out.u8(127);
      out.i32(text.length);
    }
    const b = Buffer.alloc(text.length * 2);
    for (let i = 0; i < text.length; i++)
      b.writeUInt16LE(
        text.charCodeAt(i) ^ ((0xaaaa + i) & 0xffff) ^ (key[i * 2]! | (key[i * 2 + 1]! << 8)),
        i * 2,
      );
    out.push(b);
  }
}
const block = (out: Out, text: string, region: Region) => {
  out.u8(0x73);
  string(out, text, region);
};

function props(out: Out, node: Record<string, Node>, region: Region) {
  const entries = Object.entries(node);
  out.int(entries.length);
  for (const [name, value] of entries) {
    out.u8(0x00);
    string(out, name, region);
    if (typeof value === 'number') {
      out.u8(3);
      out.int(value);
    } else if (typeof value === 'string') {
      out.u8(8);
      block(out, value, region);
    } else if ('int' in value && typeof value.int === 'number') {
      out.u8(3);
      out.int(value.int);
    } else if ('vector' in value && Array.isArray(value.vector)) {
      out.u8(9);
      const inner = new Out();
      block(inner, 'Shape2D#Vector2D', region);
      inner.int(value.vector[0]!);
      inner.int(value.vector[1]!);
      out.u32(inner.size);
      out.push(inner.bytes());
    } else {
      out.u8(9);
      const inner = new Out();
      if (isCanvas(value)) canvas(inner, value.canvas, region);
      else {
        block(inner, 'Property', region);
        inner.u16(0);
        props(inner, value as Record<string, Node>, region);
      }
      out.u32(inner.size);
      out.push(inner.bytes());
    }
  }
}
function canvas(
  out: Out,
  c: { width: number; height: number; bgra: Buffer; chunked?: boolean },
  region: Region,
) {
  block(out, 'Canvas', region);
  out.u8(0);
  out.u8(0);
  out.int(c.width);
  out.int(c.height);
  out.int(2);
  out.u8(0);
  out.u32(0);
  let data = deflateSync(c.bgra);
  if (c.chunked) {
    // One length-prefixed block, XORed with the key stream like the client's.
    const key = keyStream(region).take(data.length);
    const xored = Buffer.from(data.map((b, i) => b ^ key[i]!));
    const head = Buffer.alloc(4);
    head.writeInt32LE(xored.length);
    data = Buffer.concat([head, xored]);
  }
  out.i32(data.length + 1);
  out.u8(0);
  out.push(data);
}

const versionHash = (version: number) => {
  let hash = 0;
  for (const ch of String(version)) hash = (hash * 32 + ch.charCodeAt(0) + 1) >>> 0;
  return hash;
};

/**
 * An archive file holding the given images, each a tree of properties, keyed
 * by path such as "Mob/0100100.img".
 */
export function writeArchive(
  images: Record<string, Record<string, Node>>,
  version: number,
  region: Region,
) {
  const start = 60;
  const hash = versionHash(version);
  const check =
    0xff ^ ((hash >>> 24) & 0xff) ^ ((hash >>> 16) & 0xff) ^ ((hash >>> 8) & 0xff) ^ (hash & 0xff);
  // Folders and images as a tree.
  type Dir = { dirs: Map<string, Dir>; images: Map<string, Buffer> };
  const root: Dir = { dirs: new Map(), images: new Map() };
  for (const [path, tree] of Object.entries(images)) {
    const parts = path.split('/');
    let dir = root;
    for (const p of parts.slice(0, -1)) {
      if (!dir.dirs.has(p)) dir.dirs.set(p, { dirs: new Map(), images: new Map() });
      dir = dir.dirs.get(p)!;
    }
    const body = new Out();
    block(body, 'Property', region);
    body.u16(0);
    props(body, tree, region);
    dir.images.set(parts.at(-1)!, body.bytes());
  }
  // Directories are written breadth-first; offsets are encoded against their own position.
  const encode = (pos: number, target: number) => {
    let v = ((pos - start) ^ 0xffffffff) >>> 0;
    v = Math.imul(v, hash) >>> 0;
    v = (v - 0x581c3f6d) >>> 0;
    const r = v & 0x1f;
    v = ((v << r) | (v >>> (32 - r))) >>> 0;
    return (v ^ ((target - start * 2) >>> 0)) >>> 0;
  };
  const layout = (offsets: Map<object, number>) => {
    const out = new Out();
    const blobs: Buffer[] = [];
    const queue: Dir[] = [root];
    const base = start + 2;
    let dataAt = 0;
    const writeDir = (dir: Dir) => {
      out.int(dir.dirs.size + dir.images.size);
      for (const [name, sub] of dir.dirs) {
        out.u8(3);
        string(out, name, region);
        out.int(0);
        out.int(0);
        out.u32(encode(base + out.size, offsets.get(sub) ?? 0));
        queue.push(sub);
      }
      for (const [name, img] of dir.images) {
        out.u8(4);
        string(out, name, region);
        out.int(img.length);
        out.int(0);
        out.u32(encode(base + out.size, offsets.get(img) ?? 0));
      }
    };
    const placed = new Map<object, number>();
    while (queue.length) {
      const dir = queue.shift()!;
      placed.set(dir, base + out.size);
      writeDir(dir);
    }
    dataAt = base + out.size;
    const walk = (dir: Dir) => {
      for (const img of dir.images.values()) {
        placed.set(img, dataAt + blobs.reduce((n, b) => n + b.length, 0));
        blobs.push(img);
      }
      for (const sub of dir.dirs.values()) walk(sub);
    };
    walk(root);
    return { directory: out.bytes(), blobs, placed };
  };
  const first = layout(new Map());
  const final = layout(first.placed);
  const head = Buffer.alloc(start);
  head.write('PKG1', 0, 'latin1');
  head.writeUInt32LE(start, 12);
  head.write('Package file v1.0 Copyright 2002 Wizet, ZMS', 16, 'latin1');
  const ver = Buffer.alloc(2);
  ver.writeUInt16LE(check);
  const file = Buffer.concat([head, ver, final.directory, ...final.blobs]);
  file.writeBigUInt64LE(BigInt(file.length - start), 4);
  return file;
}
