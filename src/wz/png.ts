import { promisify } from 'node:util';
import { crc32, deflate, deflateSync } from 'node:zlib';

function chunk(type: string, body: Buffer) {
  const out = Buffer.alloc(body.length + 12);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, 'latin1');
  body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

/** The pixels as PNG scanlines, each led by its filter: none. */
function scanlines(width: number, height: number, rgba: Buffer) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  return raw;
}
function wrap(width: number, height: number, packed: Buffer) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', packed),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Encode straight RGBA bytes as a PNG. */
export const png = (width: number, height: number, rgba: Buffer) =>
  wrap(width, height, deflateSync(scanlines(width, height, rgba), { level: 6 }));
const pack = promisify<Buffer, { level: number }, Buffer>(deflate);
/** The same, compressed on another thread: a large picture takes longer than a step of the game. */
export const pngLater = async (width: number, height: number, rgba: Buffer) =>
  wrap(width, height, await pack(scanlines(width, height, rgba), { level: 6 }));
