// The minimap under the map name: the field's platforms, ladders and portals
// drawn once per field, with NPCs and players marked on top each frame.
import type { MapView, Point } from '../browser/messages.ts';

const width = 220,
  height = 110,
  pad = 8;

export class Minimap {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private base?: HTMLCanvasElement;
  private field?: MapView;
  private box = { x: 0, y: 0, scale: 1, w: width, h: height };
  private dpr = 1;
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
  }
  /** Lay out a new field: fit its terrain into the box and draw it once. */
  open(field: MapView) {
    this.field = field;
    const xs = field.lines.flatMap((l) => [l.x, l.x2]),
      ys = field.lines.flatMap((l) => [l.y, l.y2]);
    if (!xs.length) return;
    const left = Math.min(...xs),
      right = Math.max(...xs),
      top = Math.min(...ys) - 60,
      bottom = Math.max(...ys);
    const scale = Math.min(
      (width - pad * 2) / Math.max(1, right - left),
      (height - pad * 2) / Math.max(1, bottom - top),
    );
    const w = Math.ceil((right - left) * scale + pad * 2),
      h = Math.ceil((bottom - top) * scale + pad * 2);
    this.box = { x: left, y: top, scale, w, h };
    this.dpr = Math.min(3, devicePixelRatio || 1);
    this.canvas.width = w * this.dpr;
    this.canvas.height = h * this.dpr;
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    const base = document.createElement('canvas');
    base.width = this.canvas.width;
    base.height = this.canvas.height;
    const c = base.getContext('2d')!;
    c.scale(this.dpr, this.dpr);
    c.lineCap = 'round';
    c.strokeStyle = '#d8e6f7';
    c.lineWidth = 2;
    c.beginPath();
    for (const l of field.lines) {
      const a = this.at(l),
        b = this.at({ x: l.x2, y: l.y2 });
      // Walls are vertical footholds; they read better faint.
      if (a.x === b.x) continue;
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
    }
    c.stroke();
    c.strokeStyle = '#d8e6f780';
    c.lineWidth = 1.5;
    c.setLineDash([2, 2]);
    c.beginPath();
    for (const l of field.ladders) {
      const a = this.at({ x: l.x, y: l.y1 }),
        b = this.at({ x: l.x, y: l.y2 });
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
    }
    c.stroke();
    c.setLineDash([]);
    for (const p of field.portals) {
      const a = this.at(p);
      c.fillStyle = '#3a8dff';
      c.beginPath();
      c.ellipse(a.x, a.y - 4, 3, 5, 0, 0, Math.PI * 2);
      c.fill();
    }
    this.base = base;
  }
  private at(p: Point) {
    const { x, y, scale } = this.box;
    return { x: (p.x - x) * scale + pad, y: (p.y - y) * scale + pad };
  }
  /** Mark NPCs, other players and you. */
  draw(me: Point, players: Point[]) {
    const c = this.ctx;
    if (!this.base || !this.field) return;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    c.drawImage(this.base, 0, 0);
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const dot = (p: Point, fill: string, r: number) => {
      const a = this.at(p);
      c.fillStyle = fill;
      c.strokeStyle = '#0b1424';
      c.lineWidth = 1.5;
      c.beginPath();
      c.arc(a.x, a.y - r, r, 0, Math.PI * 2);
      c.fill();
      c.stroke();
    };
    for (const n of this.field.npcs) dot(n, '#5fd16a', 3);
    for (const p of players) dot(p, '#ff5c5c', 3);
    dot(me, '#ffd23f', 4);
  }
}
