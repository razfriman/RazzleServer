import { randomBytes } from 'node:crypto';

/** Numbers from 0 up to 1, as Math.random gives. */
export type Dice = () => number;
/**
 * A channel's dice (the sfc32 generator). The same seed rolls the same numbers,
 * so a test can repeat a fight exactly; without one they start from 128 random bits.
 */
export function dice(seed?: number): Dice {
  const start = seed === undefined ? randomBytes(16) : undefined;
  let a = start?.readInt32LE(0) ?? 0,
    b = start?.readInt32LE(4) ?? 0,
    c = start?.readInt32LE(8) ?? seed! | 0,
    d = start?.readInt32LE(12) ?? 1;
  const roll = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  // A small seed takes a few rolls to spread through all four words.
  for (let i = 0; i < 12; i++) roll();
  return roll;
}
