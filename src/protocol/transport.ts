import { randomBytes } from 'node:crypto';
import { maxPacketSize, ProtocolError, Writer } from './packet.ts';
import { shuffle } from './shuffle.ts';

export const version = 40;

// Four little-endian bytes, each step followed by a 32-bit rotate.
export function nextIv(iv: number) {
  let a = 0xf2,
    b = 0x53,
    c = 0x50,
    d = 0xc6;
  let word = 0;
  for (let n = 0; n < 4; n++) {
    const byte = (iv >>> (8 * n)) & 255;
    const t = shuffle[byte]!;
    a = (a + shuffle[b]! - byte) & 255;
    b = (b - (c ^ t)) & 255;
    c = (c ^ (shuffle[d]! + byte)) & 255;
    d = (d - a + t) & 255;
    const value = a | (b << 8) | (c << 16) | (d << 24);
    word = ((value << 3) | (value >>> 29)) >>> 0;
    a = word & 255;
    b = (word >>> 8) & 255;
    c = (word >>> 16) & 255;
    d = word >>> 24;
  }
  return word;
}

function rotate(byte: number, shift: number) {
  const n = shift & 7;
  return (((byte & 255) << n) | ((byte & 255) >>> (8 - n))) & 255;
}

// v40b Shanda. Each round walks forward and back. The first pass reads
// from the caller's plaintext directly into the final output buffer.
function encrypt(source: Buffer, output: Buffer, start: number) {
  const end = start + source.length;
  let inputOffset = -start;
  for (let round = 0; round < 3; round++) {
    let key = 0;
    for (let i = start; i < end; i++) {
      key = ((rotate(source[i + inputOffset]!, 3) + end - i) ^ key) & 255;
      output[i] = ~rotate(key, i - end) + 0x48;
    }
    key = 0;
    for (let i = end - 1; i >= start; i--) {
      key = ((rotate(output[i]!, 4) + i - start + 1) ^ key) & 255;
      output[i] = rotate(key ^ 0x13, -3);
    }
    source = output;
    inputOffset = 0;
  }
}

function decrypt(data: Buffer) {
  const end = data.length;
  for (let round = 0; round < 3; round++) {
    let key = 0;
    for (let i = end - 1; i >= 0; i--) {
      const saved = rotate(data[i]!, 3) ^ 0x13;
      data[i] = rotate((saved ^ key) - i - 1, -4);
      key = saved;
    }
    key = 0;
    for (let i = 0; i < end; i++) {
      const saved = rotate(~(data[i]! - 0x48), end - i);
      data[i] = rotate((saved ^ key) - end + i, -3);
      key = saved;
    }
  }
}

// Only the header depends on the connection IV in v40b. Keep the
// prepared body local to a single fan-out, with no global cache.
export class Broadcast {
  private readonly plain: Buffer;
  readonly encrypted: Buffer;
  constructor(packet: Writer) {
    this.plain = packet.build();
    this.encrypted = Buffer.allocUnsafe(this.plain.length);
    encrypt(this.plain, this.encrypted, 0);
  }
  get length() {
    return this.plain.length;
  }
  build() {
    return this.plain;
  }
}
export type Outgoing = Writer | Broadcast;

export class Stream {
  private iv: number;
  private readonly mask: number;
  private prefix = 0;
  private prefixBytes = 0;
  private size = 0;
  private payload: Buffer | undefined;
  private used = 0;
  constructor(iv: number, toClient: boolean) {
    this.iv = iv;
    this.mask = toClient ? 0xffff ^ version : version;
  }
  private get tag() {
    return (this.iv >>> 16) ^ this.mask;
  }
  encode(packet: Buffer | Broadcast) {
    const length = packet.length;
    if (!length || length > maxPacketSize) throw new ProtocolError('Invalid frame length');
    const frame = Buffer.allocUnsafe(length + 4);
    const tag = this.tag;
    frame.writeUInt16LE(tag);
    frame.writeUInt16LE(tag ^ length, 2);
    if (packet instanceof Broadcast) frame.set(packet.encrypted, 4);
    else encrypt(packet, frame, 4);
    this.iv = nextIv(this.iv);
    return frame;
  }

  // Use receive() for caller-owned bytes. Socket reads can transfer ownership:
  // the decoder may overwrite payloads and return views into that read.
  receive(chunk: Buffer) {
    return this.decode(chunk, false);
  }
  receiveOwned(chunk: Buffer) {
    return this.decode(chunk, true);
  }
  private *decode(chunk: Buffer, owned: boolean): Generator<Buffer> {
    let start = 0;
    while (start < chunk.length) {
      if (!this.size) {
        let header: number;
        if (!this.prefixBytes && chunk.length - start >= 4) {
          header = chunk.readUInt32LE(start);
          start += 4;
        } else {
          while (this.prefixBytes < 4 && start < chunk.length) {
            this.prefix |= chunk[start++]! << (this.prefixBytes * 8);
            this.prefixBytes++;
          }
          if (this.prefixBytes < 4) return;
          header = this.prefix;
          this.prefix = this.prefixBytes = 0;
        }
        const tag = header & 0xffff;
        const size = tag ^ (header >>> 16);
        if (tag !== this.tag || !size) throw new ProtocolError('Bad frame header');
        this.size = size;
        if (start === chunk.length) return;
      }
      let body: Buffer;
      if (owned && !this.payload && chunk.length - start >= this.size) {
        body = chunk.subarray(start, start + this.size);
        start += this.size;
      } else {
        body = this.payload ??= Buffer.allocUnsafe(this.size);
        const n = Math.min(chunk.length - start, body.length - this.used);
        chunk.copy(body, this.used, start, start + n);
        start += n;
        this.used += n;
        if (this.used < body.length) return;
        this.payload = undefined;
        this.used = 0;
      }
      this.size = 0;
      decrypt(body);
      this.iv = nextIv(this.iv);
      yield body;
    }
  }
}

export function handshake() {
  const seeds = randomBytes(8);
  return {
    hello: new Writer(undefined, 16).u16(14).u16(version).string('1').bytes(seeds).u8(5).build(),
    incoming: new Stream(seeds.readUInt32LE(), false),
    outgoing: new Stream(seeds.readUInt32LE(4), true),
  };
}
