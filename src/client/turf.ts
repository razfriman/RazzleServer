// The drawn turf that stands in for a field's own scenery is thousands of
// little blades and stones, none of which ever move. It is baked into square
// tiles at the screen's own resolution, and a frame copies the few in view.
import { release, still, type Still } from './kept.ts';
type Pen = CanvasRenderingContext2D;

/** Something that never changes, and the box it covers in field units. */
export interface Piece {
  left: number;
  top: number;
  right: number;
  bottom: number;
  draw(c: Pen): void;
}
/** Tiles are this many device pixels square. */
const side = 512;

export class Turf {
  private readonly pieces: Piece[];
  private tiles = new Map<string, Still | undefined>();
  private scale = 0;
  private visible?: {
    left: number;
    right: number;
    top: number;
    bottom: number;
    tiles: { x: number; y: number; picture: Still }[];
  };
  constructor(pieces: Piece[]) {
    this.pieces = pieces;
  }
  /**
   * Draw what is in view. The camera is at (ox, oy) in field units, which must
   * fall on whole device pixels; width and height are the canvas's own.
   */
  draw(c: Pen, scale: number, ox: number, oy: number, width: number, height: number) {
    if (scale !== this.scale) this.close();
    this.scale = scale;
    const dx = Math.round(ox * scale),
      dy = Math.round(oy * scale);
    const left = Math.floor(-dx / side),
      right = Math.ceil((width - dx) / side);
    const top = Math.floor(-dy / side),
      bottom = Math.ceil((height - dy) / side);
    const last = this.visible;
    // A moving camera usually sees exactly the same tiles as the preceding
    // frame. Only update cache order when a tile edge crosses the viewport.
    if (
      !last ||
      left !== last.left ||
      right !== last.right ||
      top !== last.top ||
      bottom !== last.bottom
    ) {
      const tiles = [];
      let count = 0;
      for (let j = top; j < bottom; j++)
        for (let i = left; i < right; i++) {
          const key = i + ',' + j;
          const picture = this.tiles.has(key) ? this.tiles.get(key) : this.bake(i, j);
          this.tiles.delete(key);
          this.tiles.set(key, picture);
          count++;
          if (picture) tiles.push({ x: i * side, y: j * side, picture });
        }
      while (this.tiles.size > Math.max(48, count)) {
        const key = this.tiles.keys().next().value!;
        const tile = this.tiles.get(key);
        if (tile) release(tile);
        this.tiles.delete(key);
      }
      this.visible = { left, right, top, bottom, tiles };
    }
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    for (const tile of this.visible!.tiles) c.drawImage(tile.picture, tile.x + dx, tile.y + dy);
    c.restore();
  }
  /** One tile, or nothing where there is no turf. */
  private bake(i: number, j: number): Still | undefined {
    const near = (n: number) => (n * side) / this.scale;
    const inside = this.pieces.filter(
      (p) => p.left < near(i + 1) && p.right > near(i) && p.top < near(j + 1) && p.bottom > near(j),
    );
    if (!inside.length) return;
    return still(side, side, (c) => {
      c.setTransform(this.scale, 0, 0, this.scale, -i * side, -j * side);
      for (const p of inside) p.draw(c);
    });
  }
  /** Free every tile. */
  close() {
    for (const tile of this.tiles.values()) if (tile) release(tile);
    this.tiles.clear();
    this.visible = undefined;
  }
}
