// Pictures drawn once and kept: names, bars, balloons and characters look the
// same from one frame to the next, so they are painted at the screen's own
// resolution the first time and copied after that.
type Pen = CanvasRenderingContext2D;

export type Still = ImageBitmap | HTMLCanvasElement;
/**
 * Paint a picture that will not change again. Copying from a live canvas makes
 * the browser finish that canvas on the spot; a bitmap it can copy whenever it
 * gets to it. Browsers without off-screen canvases keep the canvas.
 */
export function still(width: number, height: number, paint: (c: Pen) => void): Still {
  if (typeof OffscreenCanvas === 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    paint(canvas.getContext('2d')!);
    return canvas;
  }
  const canvas = new OffscreenCanvas(width, height);
  // An off-screen pen lacks only what draws the page's focus rings.
  paint(canvas.getContext('2d') as unknown as Pen);
  return canvas.transferToImageBitmap();
}
/** Free a picture's memory now rather than when it is next collected. */
export const release = (s: Still) => 'close' in s && s.close();

/** A picture to make: the box it covers around its anchor, in field units, and how to paint it. */
export interface Drawing {
  left: number;
  top: number;
  width: number;
  height: number;
  paint(c: Pen): void;
}
interface Kept {
  picture: Still;
  /** Where the picture's corner is from its anchor, and its size, in field units. */
  left: number;
  top: number;
  width: number;
  height: number;
}
/** The most device pixels each set keeps, at four bytes each; those used longest ago go first. */
const most = 6e6;
const sizeOf = (k: Kept) => k.picture.width * k.picture.height;

/** The pictures kept for one canvas, all painted for its pixels. */
export class Pictures {
  private readonly pictures = new Map<unknown, Kept>();
  private held = 0;
  /** How many device pixels one field unit covers. */
  private grid = 1;
  constructor() {
    // Names painted before the font arrives are in the wrong one.
    if (typeof document !== 'undefined')
      document.fonts?.addEventListener('loadingdone', () => this.forget());
  }
  /** Set the canvas's pixels to a field unit, which makes every picture anew when it changes. */
  pixelGrid(devicePixelsPerUnit: number) {
    if (devicePixelsPerUnit === this.grid) return;
    this.grid = devicePixelsPerUnit;
    this.forget();
  }
  /** The nearest whole device pixel, so motion moves in single-pixel steps. */
  snap = (v: number) => Math.round(v * this.grid) / this.grid;
  /** Drop every picture, as when the art or the font they were painted with changes. */
  forget() {
    for (const k of this.pictures.values()) release(k.picture);
    this.pictures.clear();
    this.held = 0;
  }
  /**
   * Draw the picture kept under a key with its anchor at (x, y), making it on
   * first use. The key must name everything the picture shows.
   */
  keep(c: Pen, key: unknown, x: number, y: number, make: () => Drawing, flip = false) {
    const { grid, pictures, snap } = this;
    let k = pictures.get(key);
    // Taking it out and putting it back keeps the least recently used first.
    if (k) pictures.delete(key);
    else {
      const d = make();
      // The box grows to whole device pixels, so painting here lands as it would on the screen.
      const left = Math.floor(d.left * grid),
        top = Math.floor(d.top * grid);
      const width = Math.max(1, Math.ceil((d.left + d.width) * grid) - left),
        height = Math.max(1, Math.ceil((d.top + d.height) * grid) - top);
      const picture = still(width, height, (pen) => {
        pen.setTransform(grid, 0, 0, grid, -left, -top);
        pen.imageSmoothingEnabled = false;
        d.paint(pen);
      });
      k = { picture, left: left / grid, top: top / grid, width: width / grid, height: height / grid };
      this.held += sizeOf(k);
      for (const [old, stale] of pictures) {
        if (this.held <= most) break;
        pictures.delete(old);
        this.held -= sizeOf(stale);
        release(stale.picture);
      }
    }
    pictures.set(key, k);
    if (flip) {
      c.save();
      c.translate(snap(x), snap(y));
      c.scale(-1, 1);
      c.drawImage(k.picture, k.left, k.top, k.width, k.height);
      c.restore();
    } else c.drawImage(k.picture, snap(x) + k.left, snap(y) + k.top, k.width, k.height);
  }
}
/** Characters and shadows, on the canvas with the field's art. */
export const figures = new Pictures();
/** Names, balloons, numbers and bars, on the canvas above it. */
export const words = new Pictures();

let ruler: Pen | undefined;
/** How wide a line of text is. */
export function measure(font: string, text: string) {
  ruler ??= document.createElement('canvas').getContext('2d')!;
  ruler.font = font;
  return ruler.measureText(text).width;
}
