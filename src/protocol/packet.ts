export class ProtocolError extends Error {}

export interface Point {
  x: number;
  y: number;
}

export const maxPacketSize = 0xffff;

export class Reader {
  readonly data: Buffer;
  private cursor = 0;
  get offset() {
    return this.cursor;
  }
  constructor(data: Buffer) {
    this.data = data;
  }
  get remaining() {
    return this.data.length - this.cursor;
  }
  private take(size: number) {
    const start = this.cursor;
    const end = start + size;
    if (end > this.data.length) throw new ProtocolError('Truncated packet');
    this.cursor = end;
    return start;
  }
  skip(size: number) {
    if (!Number.isInteger(size) || size < 0) throw new ProtocolError('Invalid byte count');
    this.take(size);
  }
  bytes(size: number) {
    const start = this.cursor;
    this.skip(size);
    return this.data.subarray(start, this.cursor);
  }
  u8() {
    return this.data[this.take(1)]!;
  }
  i16() {
    return this.data.readInt16LE(this.take(2));
  }
  u16() {
    return this.data.readUInt16LE(this.take(2));
  }
  i32() {
    return this.data.readInt32LE(this.take(4));
  }
  u32() {
    return this.data.readUInt32LE(this.take(4));
  }
  point() {
    const start = this.take(4);
    return { x: this.data.readInt16LE(start), y: this.data.readInt16LE(start + 2) };
  }
  string(max = 1024) {
    const length = this.u16();
    if (length > max) throw new ProtocolError('String too long');
    const start = this.take(length);
    return this.data.toString('latin1', start, this.cursor);
  }
}

export class Writer {
  private data: Buffer;
  private offset = 0;
  // Fits movement, mob spawn, stat and most other frequent field packets.
  constructor(opcode?: number, capacity = 48) {
    if (!Number.isInteger(capacity) || capacity < 0 || capacity > maxPacketSize)
      throw new ProtocolError('Invalid packet capacity');
    this.data = Buffer.allocUnsafe(capacity);
    if (opcode !== undefined) this.u8(opcode);
  }
  get length() {
    return this.offset;
  }
  private reserve(size: number) {
    const start = this.offset;
    const end = start + size;
    if (end > this.data.length) this.grow(end);
    return start;
  }
  private grow(end: number) {
    if (end > maxPacketSize) throw new ProtocolError('Packet too large');
    const next = Buffer.allocUnsafe(Math.min(maxPacketSize, Math.max(end, this.data.length * 2)));
    this.data.copy(next, 0, 0, this.offset);
    this.data = next;
  }
  u8(value: number) {
    const pos = this.reserve(1);
    this.offset = this.data.writeUInt8(value, pos);
    return this;
  }
  bool(value: boolean) {
    const pos = this.reserve(1);
    this.data[pos] = +value;
    this.offset++;
    return this;
  }
  i16(value: number) {
    const pos = this.reserve(2);
    this.offset = this.data.writeInt16LE(value, pos);
    return this;
  }
  u16(value: number) {
    const pos = this.reserve(2);
    this.offset = this.data.writeUInt16LE(value, pos);
    return this;
  }
  i32(value: number) {
    const pos = this.reserve(4);
    this.offset = this.data.writeInt32LE(value, pos);
    return this;
  }
  u32(value: number) {
    const pos = this.reserve(4);
    this.offset = this.data.writeUInt32LE(value, pos);
    return this;
  }
  i64(value: bigint) {
    const pos = this.reserve(8);
    this.offset = this.data.writeBigInt64LE(value, pos);
    return this;
  }
  double(value: number) {
    const pos = this.reserve(8);
    this.offset = this.data.writeDoubleLE(value, pos);
    return this;
  }
  point(value: Point) {
    const pos = this.reserve(4);
    this.data.writeInt16LE(value.x, pos);
    this.offset = this.data.writeInt16LE(value.y, pos + 2);
    return this;
  }
  zeros(length: number) {
    if (!Number.isInteger(length) || length < 0) throw new ProtocolError('Invalid byte count');
    const pos = this.reserve(length);
    this.data.fill(0, pos, pos + length);
    this.offset += length;
    return this;
  }
  bytes(value: Buffer) {
    const pos = this.reserve(value.length);
    this.data.set(value, pos);
    this.offset += value.length;
    return this;
  }
  string(value: string, width?: number) {
    // Node's Latin-1 encoder emits one byte per UTF-16 code unit.
    const length = value.length;
    if (width === undefined) {
      const pos = this.reserve(2 + length);
      this.data.writeUInt16LE(length, pos);
      this.data.write(value, pos + 2, length, 'latin1');
      this.offset = pos + 2 + length;
    } else {
      if (!Number.isInteger(width) || length > width) throw new ProtocolError('Fixed string overflow');
      const pos = this.reserve(width);
      this.data.write(value, pos, length, 'latin1');
      if (length < width) this.data.fill(0, pos + length, pos + width);
      this.offset = pos + width;
    }
    return this;
  }
  build() {
    return this.offset === this.data.length ? this.data : this.data.subarray(0, this.offset);
  }
}
