// Pictures come in packs, one download each: a whole tile set, every frame of a
// piece of clothing, one of a monster's actions. A character takes hundreds of
// tiny pictures, and asking for them one at a time took far longer than sending
// them. A pack follows the client's own folders, so maps and characters that
// use the same art share it.

/** The pack a picture comes in, by its path in the client; none when it comes alone. */
export function packOf(src: string): string | undefined {
  const at = src.indexOf('.img/') + 4;
  if (at < 4) return;
  const file = src.slice(0, at),
    rest = src.slice(at + 1).split('/');
  const inside = (depth: number) =>
    rest.length > depth ? [file, ...rest.slice(0, depth)].join('/') : undefined;
  if (/^(Character\/(?!PetEquip)|Npc\/|Reactor\/|Map\/Tile\/|Item\/Pet\/)/.test(file)) return file;
  if (/^(Mob|Character\/PetEquip)\//.test(file)) return inside(1);
  if (file.startsWith('Map/Obj/')) return inside(2);
  if (file.startsWith('Skill/')) return inside(2);
  // Still backdrops share a folder but little else, and each is large.
  if (file.startsWith('Map/Back/') && rest[0] !== 'ani') return;
  // Anything else goes with the other frames of its animation.
  return /^\d+$/.test(rest.at(-1)!) && rest.length > 1 ? inside(rest.length - 1) : undefined;
}

/** What a pack's pictures can be. */
const types = ['image/png', 'image/webp', 'image/avif', 'image/svg+xml'];
export interface Picture {
  src: string;
  type: string;
  /** Empty for a picture too large to come along, which is asked for by itself. */
  body: Uint8Array;
}
/** Lay a picture out for a pack: how long its path and content are, its type, then both. */
export function packed({ src, type, body }: Picture) {
  const name = new TextEncoder().encode(src);
  const out = new Uint8Array(7 + name.length + body.length);
  const view = new DataView(out.buffer);
  view.setUint16(0, name.length);
  view.setUint32(2, body.length);
  view.setUint8(6, Math.max(0, types.indexOf(type)));
  out.set(name, 7);
  out.set(body, 7 + name.length);
  return out;
}
/** Take a pack apart as it arrives, handing over each picture once it is whole. */
export function unpacker(take: (picture: Picture) => void) {
  let held = new Uint8Array(0);
  return (chunk: Uint8Array) => {
    let bytes = chunk;
    if (held.length) {
      bytes = new Uint8Array(held.length + chunk.length);
      bytes.set(held);
      bytes.set(chunk, held.length);
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    let at = 0;
    while (at + 7 <= bytes.length) {
      const name = view.getUint16(at),
        size = view.getUint32(at + 2),
        end = at + 7 + name + size;
      if (end > bytes.length) break;
      take({
        src: new TextDecoder().decode(bytes.subarray(at + 7, at + 7 + name)),
        type: types[view.getUint8(at + 6)] ?? types[0]!,
        body: bytes.slice(at + 7 + name, end),
      });
      at = end;
    }
    held = bytes.slice(at);
  };
}
