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
    const old = this.tiles;
    this.tiles = new Map();
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    for (let j = Math.floor(-dy / side); j * side + dy < height; j++)
      for (let i = Math.floor(-dx / side); i * side + dx < width; i++) {
        const key = i + ',' + j;
        const tile = old.has(key) ? old.get(key) : this.bake(i, j);
        old.delete(key);
        this.tiles.set(key, tile);
        if (tile) c.drawImage(tile, i * side + dx, j * side + dy);
      }
    c.restore();
    // Tiles just out of view stay, for whoever paces back and forth.
    for (const [key, tile] of [...old].reverse())
      if (this.tiles.size < 48) this.tiles.set(key, tile);
      else if (tile) release(tile);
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
  }
}
