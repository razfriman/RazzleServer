// The minimap under the map name: a small picture of the field itself, drawn
// from the client's own backgrounds, tiles and objects, with portals, NPCs and
// players marked on top each frame. A very wide or tall field is shown a
// little closer, in a window that follows you. Without client art it falls
// back to the field's platforms and ladders.
import type { MapView, Point } from '../browser/messages.ts';
import type { MapScene } from '../wz/assets.ts';
import * as art from './art.ts';

const maxWidth = 236,
  maxHeight = 140,
  // The least a field is shown at, so a long strip of a map still reads.
  minWidth = 120,
  minHeight = 76,
  pad = 4;

export class Minimap {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private base?: HTMLCanvasElement;
  private field?: MapView;
  /** The field's corner and scale; cw by ch is the whole picture, w by h the window shown. */
  private box = { x: 0, y: 0, scale: 1, cw: maxWidth, ch: maxHeight, w: maxWidth, h: maxHeight };
  private view = { x: 0, y: 0 };
  private dpr = 1;
  private retry?: ReturnType<typeof setTimeout>;
  private tries = 0;
  /** What the last picture showed: the markers, over which base and with which NPCs. */
  private readonly shown: number[] = [];
  private shownOn?: HTMLCanvasElement;
  private shownNpcs?: MapView['npcs'];
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    art.onArtMode(() => this.field && this.open(this.field));
  }
  /** Lay out a new field and paint it; the picture fills in as its art arrives. */
  open(field: MapView) {
    this.field = field;
    this.tries = 0;
    clearTimeout(this.retry);
    this.paint();
  }
  private paint() {
    const field = this.field;
    if (!field) return;
    const scene = art.scene(field.id);
    if (!this.layout(field, scene)) return;
    const base = document.createElement('canvas');
    base.width = Math.round(this.box.cw * this.dpr);
    base.height = Math.round(this.box.ch * this.dpr);
    const c = base.getContext('2d')!;
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    const missing = scene ? this.picture(c, scene) : this.lines(c, field);
    this.portals(c, scene, field);
    this.base = base;
    // Keep repainting while the scene or its images are still on their way.
    if ((missing || (art.available && !scene)) && this.tries++ < 40) {
      clearTimeout(this.retry);
      this.retry = setTimeout(() => this.field === field && this.paint(), 300);
    }
  }
  /** Fit the field into the minimap box, keeping its shape. */
  private layout(field: MapView, scene?: MapScene) {
    let left: number, right: number, top: number, bottom: number;
    if (scene) ({ left, right, top, bottom } = scene.bounds);
    else {
      const xs = field.lines.flatMap((l) => [l.x, l.x2]),
        ys = field.lines.flatMap((l) => [l.y, l.y2]);
      if (!xs.length) return false;
      [left, right, top, bottom] = [
        Math.min(...xs),
        Math.max(...xs),
        Math.min(...ys) - 60,
        Math.max(...ys),
      ];
    }
    const fw = Math.max(1, right - left),
      fh = Math.max(1, bottom - top);
    const fit = Math.min((maxWidth - pad * 2) / fw, (maxHeight - pad * 2) / fh),
      need = Math.max((minWidth - pad * 2) / fw, (minHeight - pad * 2) / fh);
    const scale = Math.max(fit, Math.min(fit * 3, need));
    const cw = Math.round(fw * scale + pad * 2),
      ch = Math.round(fh * scale + pad * 2);
    const w = Math.min(cw, maxWidth),
      h = Math.min(ch, maxHeight);
    this.box = { x: left, y: top, scale, cw, ch, w, h };
    const ui = Number(getComputedStyle(document.documentElement).getPropertyValue('--ui')) || 1;
    this.dpr = Math.min(4, (devicePixelRatio || 1) * ui);
    const pw = Math.round(w * this.dpr),
      ph = Math.round(h * this.dpr);
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
      this.canvas.style.width = w + 'px';
      this.canvas.style.height = h + 'px';
    }
    return true;
  }
  /** The field's backgrounds, tiles and objects, shrunk to fit; how many images were not ready. */
  private picture(c: CanvasRenderingContext2D, s: MapScene) {
    const { x, y, scale, cw: w, ch: h } = this.box;
    const k = scale * this.dpr;
    c.fillStyle = '#0d1522';
    c.fillRect(0, 0, w * this.dpr, h * this.dpr);
    c.save();
    c.beginPath();
    c.rect(pad * this.dpr, pad * this.dpr, (w - pad * 2) * this.dpr, (h - pad * 2) * this.dpr);
    c.clip();
    const fw = w / scale - (pad * 2) / scale,
      fh = h / scale - (pad * 2) / scale;
    // Backgrounds belong to the screen, not the field: most barely move with
    // the camera, so a sky drawn once for the whole field would cover a patch
    // of it. Paint one game screen, shaped a little like the field, with the
    // camera on the field's centre, and stretch it over the whole field.
    const aspect = fw / fh;
    const vw = Math.min(1600, Math.max(800, 600 * aspect)),
      vh = Math.min(1600, Math.max(600, vw / aspect));
    const stretch = Math.max(fw / vw, fh / vh),
      ks = k * stretch;
    const cx = x + fw / 2,
      cy = y + fh / 2;
    c.setTransform(
      ks,
      0,
      0,
      ks,
      pad * this.dpr + k * (cx - x) - (ks * vw) / 2,
      pad * this.dpr + k * (cy - y) - (ks * vh) / 2,
    );
    // Tiles overlap by a device pixel or two, or their seams show as a grid this small.
    art.backs(c, s, false, 0, vw, vh, cx, cy, vw / 2 - cx, vh / 2 - cy, 1.5 / ks);
    let missing = s.backs.filter((b) => !b.front && b.frames[0] && !art.image(b.frames[0].src)).length;
    // The field itself, in field units.
    const seam = 1.5 / k;
    c.setTransform(k, 0, 0, k, pad * this.dpr, pad * this.dpr);
    c.translate(-x, -y);
    for (const layer of s.layers)
      for (const p of layer) if (!art.animate(c, p.frames, 0, p.x, p.y, p.flip, 1, seam)) missing++;
    c.restore();
    // A soft inner shade keeps the markers readable on bright maps.
    const shade = c.createLinearGradient(0, 0, 0, h * this.dpr);
    shade.addColorStop(0, '#0d152214');
    shade.addColorStop(1, '#0d152240');
    c.fillStyle = shade;
    c.fillRect(0, 0, w * this.dpr, h * this.dpr);
    return missing;
  }
  /** Without client art: the platforms and ladders as lines. */
  private lines(c: CanvasRenderingContext2D, field: MapView) {
    const { cw: w, ch: h } = this.box;
    c.scale(this.dpr, this.dpr);
    const bg = c.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#1b2d47');
    bg.addColorStop(1, '#0d1522');
    c.fillStyle = bg;
    c.fillRect(0, 0, w, h);
    c.lineCap = 'round';
    c.strokeStyle = '#d8e6f7';
    c.lineWidth = 2;
    c.beginPath();
    for (const l of field.lines) {
      const a = this.at(l),
        b = this.at({ x: l.x2, y: l.y2 });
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
    c.setTransform(1, 0, 0, 1, 0, 0);
    return 0;
  }
  private portals(c: CanvasRenderingContext2D, scene: MapScene | undefined, field: MapView) {
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    for (const p of scene?.portals ?? field.portals.filter((x) => !x.hidden)) {
      const a = this.at(p);
      const glow = c.createRadialGradient(a.x, a.y - 4, 0, a.x, a.y - 4, 6);
      glow.addColorStop(0, '#9fe3ff');
      glow.addColorStop(0.45, '#3a8dffcc');
      glow.addColorStop(1, '#3a8dff00');
      c.fillStyle = glow;
      c.beginPath();
      c.ellipse(a.x, a.y - 4, 4, 6, 0, 0, Math.PI * 2);
      c.fill();
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
  }
  /** Where a field point lands in the whole picture. */
  private at(p: Point) {
    const { x, y, scale } = this.box;
    return { x: (p.x - x) * scale + pad, y: (p.y - y) * scale + pad };
  }
  /** Mark NPCs, other players and you. */
  draw(me: Point, players: Point[], self: Point) {
    const c = this.ctx;
    if (!this.base || !this.field) return;
    const { cw, ch, w, h } = this.box;
    // The window follows you across a field too big to show whole.
    const mine = this.at(me);
    const view = this.view;
    view.x = Math.round(Math.min(cw - w, Math.max(0, mine.x - w / 2)) * this.dpr) / this.dpr;
    view.y = Math.round(Math.min(ch - h, Math.max(0, mine.y - h / 2)) * this.dpr) / this.dpr;
    // Nothing to do while every marker stays within a fraction of a pixel.
    // Compare numeric markers in place instead of allocating a string
    // and two arrays every animation frame, even on a motionless map.
    let same = this.shownOn === this.base && this.shownNpcs === this.field.npcs;
    let offset = 0;
    const record = (a: Point) => {
      const x = Math.round(a.x * this.dpr * 2),
        y = Math.round(a.y * this.dpr * 2);
      if (this.shown[offset] !== x || this.shown[offset + 1] !== y) same = false;
      this.shown[offset++] = x;
      this.shown[offset++] = y;
    };
    record(mine);
    for (const p of players) if (p !== self) record(this.at(p));
    if (same && this.shown.length === offset) return;
    this.shown.length = offset;
    this.shownOn = this.base;
    this.shownNpcs = this.field.npcs;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, this.canvas.width, this.canvas.height);
    c.drawImage(this.base, -view.x * this.dpr, -view.y * this.dpr);
    c.setTransform(this.dpr, 0, 0, this.dpr, -view.x * this.dpr, -view.y * this.dpr);
    const dot = (p: Point, fill: string, r: number, ring = 1.5) => {
      const a = this.at(p);
      c.fillStyle = fill;
      c.strokeStyle = '#0b1424cc';
      c.lineWidth = ring;
      c.beginPath();
      c.arc(a.x, a.y - r, r, 0, Math.PI * 2);
      c.fill();
      c.stroke();
    };
    for (const n of this.field.npcs) dot(n, '#6ee07a', 2.2, 1);
    for (const p of players) if (p !== self) dot(p, '#ff5c5c', 3);
    // You: a gold marker with a white ring, easy to find at a glance.
    const a = mine;
    c.fillStyle = '#ffffffcc';
    c.beginPath();
    c.arc(a.x, a.y - 4, 5.5, 0, Math.PI * 2);
    c.fill();
    dot(me, '#ffc928', 4);
  }
}
