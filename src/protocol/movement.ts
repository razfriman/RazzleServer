import type { Body } from './character.ts';
import type { Reader } from './packet.ts';

// v40 type 8 is a one-byte state change. Keep the path intact for remote
// clients, excluding the sender's trailing keypad states.
export function movement(r: Reader, body: Body) {
  const start = r.offset;
  let position = r.point();
  let { stance, foothold } = body;
  const count = r.u8();
  for (let i = 0; i < count; i++) {
    const type = r.u8();
    switch (type) {
      case 0:
      case 5:
        position = r.point();
        r.skip(4);
        foothold = r.i16();
        stance = r.u8();
        r.i16();
        break;
      case 1:
      case 2:
      case 6:
        r.skip(4);
        stance = r.u8();
        r.i16();
        break;
      case 3:
      case 4:
      case 7:
        position = r.point();
        r.skip(4);
        stance = r.u8();
        break;
      case 8:
        r.u8();
        break;
      default:
        stance = r.u8();
        r.i16();
    }
  }
  body.position = position;
  body.foothold = foothold;
  body.stance = stance;
  return r.data.subarray(start, r.offset);
}
