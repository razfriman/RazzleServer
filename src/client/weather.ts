// Weather from cash items: the client's own particles (snow, petals, presents,
// bubbles) drifting over the field for as long as the server says, drawn on a
// canvas of their own above the map so the field's renderer stays untouched.
import * as art from './art.ts';
import type { Sprite } from '../wz/assets.ts';

interface Flake {
  x: number;
  y: number;
  vx: number;
  vy: number;
  spin: number;
  angle: number;
  sway: number;
  phase: number;
  frame: number;
  scale: number;
}

/** Bubbles rise; everything else falls. */
const rising = new Set(['soap']);

export class Weather {
  private readonly ctx: CanvasRenderingContext2D;
  private flakes: Flake[] = [];
  private sprites?: Sprite[];
  private src = '';
  private until = 0;
  private last = 0;
  private frame = 0;
  private rise = false;
  private spinning = false;
  private readonly canvas: HTMLCanvasElement;
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
  }
  get active() {
    return !!this.src;
  }
  /** Start the weather named by the client's art, for ms milliseconds. */
  start(name: string, float: number, ms: number) {
    if (!name || ms <= 0) return this.stop();
    this.src = 'Map/MapHelper.img/weather/' + name;
    this.rise = rising.has(name);
    // Float types above zero tumble as they drift, like the client's presents and petals.
    this.spinning = float > 0;
    this.until = performance.now() + ms;
    this.flakes = [];
    this.sprites = undefined;
    this.canvas.hidden = false;
    if (!this.frame) this.frame = requestAnimationFrame((t) => this.tick(t));
  }
  /** Let the flakes already in the air fall away. */
  stop() {
    if (!this.src) return;
    this.until = Math.min(this.until, performance.now());
  }
  private spawn(w: number, h: number, anywhere: boolean): Flake {
    const count = this.sprites?.length ?? 1;
    const scale = 0.85 + Math.random() * 0.5;
    return {
      x: Math.random() * w,
      y: anywhere ? Math.random() * h : this.rise ? h + 30 : -30,
      vx: (Math.random() - 0.5) * 30,
      vy: (this.rise ? -1 : 1) * (40 + Math.random() * 60) * (this.spinning ? 1.1 : 0.9),
      spin: this.spinning ? (Math.random() - 0.5) * 2.4 : 0,
      angle: Math.random() * Math.PI * 2,
      sway: 12 + Math.random() * 26,
      phase: Math.random() * Math.PI * 2,
      frame: Math.floor(Math.random() * count),
      scale,
    };
  }
  private tick(now: number) {
    this.frame = 0;
    const { canvas, ctx } = this;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const dt = Math.min(0.05, this.last ? (now - this.last) / 1000 : 0);
    this.last = now;
    this.sprites ??= art.frames(this.src);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const live = now < this.until;
    // About one flake for every 9,000 square pixels, like a steady snowfall.
    const want = live ? Math.min(160, Math.round((w * h) / 9000)) : 0;
    if (this.sprites?.length) {
      if (!this.flakes.length && live)
        for (let i = 0; i < want; i++) this.flakes.push(this.spawn(w, h, true));
      while (this.flakes.length < want) this.flakes.push(this.spawn(w, h, false));
      const kept: Flake[] = [];
      for (const f of this.flakes) {
        f.phase += dt * 1.4;
        f.angle += f.spin * dt;
        f.x += (f.vx + Math.cos(f.phase) * f.sway) * dt;
        f.y += f.vy * dt;
        const gone = this.rise ? f.y < -40 : f.y > h + 40;
        if (gone) {
          if (live && kept.length < want) kept.push(this.spawn(w, h, false));
          continue;
        }
        if (f.x < -40) f.x += w + 80;
        else if (f.x > w + 40) f.x -= w + 80;
        kept.push(f);
        const s = this.sprites[f.frame % this.sprites.length]!;
        ctx.save();
        ctx.translate(f.x, f.y);
        if (f.angle && this.spinning) ctx.rotate(f.angle);
        ctx.scale(f.scale, f.scale);
        art.draw(ctx, s, 0, 0);
        ctx.restore();
      }
      this.flakes = kept;
    }
    if (!live && !this.flakes.length) {
      this.src = '';
      this.last = 0;
      ctx.clearRect(0, 0, w, h);
      canvas.hidden = true;
      return;
    }
    this.frame = requestAnimationFrame((t) => this.tick(t));
  }
}
