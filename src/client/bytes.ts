// Whole numbers in as few bytes as they need, for the frames that go out 30
// times a second. Small ones, positive or negative, take one byte.

/** Writes numbers into a buffer it uses again for the next message. */
export class ByteWriter {
  private bytes = new Uint8Array(4096);
  private at = 0;
  start() {
    this.at = 0;
  }
  private room(n: number) {
    if (this.at + n <= this.bytes.length) return;
    const more = new Uint8Array(Math.max(this.bytes.length * 2, this.at + n));
    more.set(this.bytes);
    this.bytes = more;
  }
  /** A whole number from 0 up. */
  count(n: number) {
    this.room(8);
    // Numbers here can pass 32 bits, as the clock does, so no bitwise operators.
    while (n >= 128) {
      this.bytes[this.at++] = (n % 128) + 128;
      n = Math.floor(n / 128);
    }
    this.bytes[this.at++] = n;
  }
  /** A whole number either side of 0. */
  number(n: number) {
    this.count(n < 0 ? -2 * n - 1 : 2 * n);
  }
  raw(bytes: Uint8Array) {
    this.room(bytes.length);
    this.bytes.set(bytes, this.at);
    this.at += bytes.length;
  }
  /** A copy of what was written since the start. */
  finish() {
    return this.bytes.slice(0, this.at);
  }
}
export class ByteReader {
  private readonly bytes: Uint8Array;
  private at = 0;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }
  count() {
    let n = 0;
    for (let scale = 1; ; scale *= 128) {
      const b = this.bytes[this.at++];
      if (b === undefined) throw Error('The message ends early');
      if (b < 128) return n + b * scale;
      n += (b - 128) * scale;
    }
  }
  number() {
    const n = this.count();
    return n % 2 ? -(n + 1) / 2 : n / 2;
  }
  /** Everything not read yet. */
  rest() {
    return this.bytes.subarray(this.at);
  }
}
