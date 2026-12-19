import type { Frame, MapView, Point } from '../browser/messages.ts';
import { hero, monster, treasure } from './sprites.ts';
type Pen = CanvasRenderingContext2D;
function label(c: Pen, text: string, x: number, y: number, fg = '#fff', bg = '#152538dc') {
  c.font = '900 14px Nunito, sans-serif';
  c.textAlign = 'center';
  c.fillStyle = bg;
  const width = c.measureText(text).width + 16;
  c.beginPath();
  c.roundRect(x - width / 2, y - 15, width, 21, 6);
  c.fill();
  c.fillStyle = fg;
  c.fillText(text, x, y);
}
function shadow(c: Pen, x: number, y: number) {
  c.fillStyle = '#232b3544';
  c.beginPath();
  c.ellipse(x, y, 23, 5, 0, 0, 2 * Math.PI);
  c.fill();
}
// Tile the actual sloping footholds. Decoration is seeded by position so it stays still as the camera moves.
function ledge(c: Pen, x: number, y: number, x2: number, y2: number, id: number) {
  const w = x2 - x;
  c.save();
  c.translate(x, y);
  c.transform(1, (y2 - y) / w, 0, 1, 0, 0);
  const band = (dy: number, h: number, color: string) => {
    c.fillStyle = color;
    c.fillRect(0, dy, w + 1, h);
  };
  band(0, 31, '#573630');
  band(10, 17, '#955039');
  band(14, 7, '#b86d41');
  band(0, 14, '#295d3a');
  band(-2, 12, '#509834');
  band(-3, 8, '#90cf24');
  band(-4, 4, '#e2f866');
  for (let i = 0; i < w; i += 7) {
    const v = Math.abs((id * 91 + i * 37) % 53);
    c.fillStyle = v % 2 ? '#7a4831' : '#db9353';
    c.fillRect(i, 17 + (v % 7), 5, 3);
    c.fillStyle = '#264e3c';
    c.fillRect(i, 10, 6, v % 10);
    c.fillStyle = '#498832';
    c.fillRect(i, 7, 6, v % 10);
    c.fillStyle = '#91d12c';
    c.fillRect(i, 2, 6, v % 9);
    c.fillStyle = '#dffa76';
    c.fillRect(i, -3 - (v % 5), 3, 5);
    if (v < 3) {
      c.fillStyle = '#548728';
      c.fillRect(i, -14, 3, 11);
      c.fillStyle = id % 2 ? '#fff9cc' : '#ffadbb';
      c.fillRect(i - 4, -15, 11, 5);
      c.fillRect(i - 1, -18, 5, 11);
      c.fillStyle = '#ffb019';
      c.fillRect(i, -14, 3, 3);
    }
  }
  c.restore();
}
export class Scene {
  private canvas: HTMLCanvasElement;
  private ctx: Pen;
  private backdrop = new Image();
  private field?: MapView;
  private frame?: Frame;
  private positions = new Map<number, Point>();
  private swings = new Map<number, number>();
  private pops: { text: string; at: Point; start: number; color: string }[] = [];
  private camera?: Point;
  private last = 0;
  private transform = { ox: 0, oy: 0, zoom: 1 };
  npcAt(x: number, y: number) {
    const { ox, oy, zoom } = this.transform;
    return this.field?.npcs.find(
      (n) => Math.abs(x / zoom - ox - n.x) < 38 && Math.abs(y / zoom - oy - n.y + 45) < 61,
    )?.id;
  }
  private active = false;
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
  }
  open(field: MapView) {
    this.field = field;
    this.frame = undefined;
    this.camera = undefined;
    this.positions.clear();
    this.swings.clear();
    this.pops = [];
    this.backdrop.src = field.id < 100000000 ? '/valley.png' : '/woods.png';
    if (!this.active) {
      this.active = true;
      requestAnimationFrame(this.render);
    }
  }
  stop() {
    this.active = false;
    this.field = undefined;
  }
  update(frame: Frame) {
    this.frame = frame;
    for (const id of this.positions.keys())
      if (!frame.players.some((p) => p.id === id)) {
        this.positions.delete(id);
        this.swings.delete(id);
      }
  }
  strike(id: number) {
    this.swings.set(id, performance.now());
  }
  pop(text: string, color = '#ffe473', at?: Point) {
    const pos = at ?? this.positions.get(this.field?.self ?? -1);
    if (pos) this.pops.push({ text, color, at: { ...pos }, start: performance.now() });
  }
  private render = (now: number) => {
    if (!this.active) return;
    requestAnimationFrame(this.render);
    const field = this.field,
      frame = this.frame;
    if (!field || !frame) return;
    const c = this.ctx,
      canvas = this.canvas,
      dpr = Math.min(devicePixelRatio, 2);
    const cw = Math.round(innerWidth * dpr),
      ch = Math.round(innerHeight * dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    const scale = dpr * Math.max(0.66, Math.min(innerWidth / 980, innerHeight / 620, 1.75));
    const w = cw / scale,
      h = ch / scale;
    const dt = Math.min(80, now - this.last);
    this.last = now;
    const me = frame.players.find((p) => p.id === field.self);
    if (!me) return;
    const center = (this.camera ??= { x: me.x, y: me.y });
    center.x += (me.x - center.x) * (1 - Math.exp(-dt / 90));
    center.y += (me.y - center.y) * (1 - Math.exp(-dt / 210));
    const ox = Math.round(w / 2 - center.x),
      oy = Math.round(h * (innerHeight < 510 ? 0.47 : 0.59) - center.y);
    this.transform = { ox, oy, zoom: scale / dpr };
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.fillStyle = '#87d6e7';
    c.fillRect(0, 0, w, h);
    const bg = this.backdrop;
    if (bg.complete && bg.naturalWidth) {
      const zoom = Math.max(w / bg.naturalWidth, h / bg.naturalHeight) * 1.18;
      const bw = bg.naturalWidth * zoom,
        bh = bg.naturalHeight * zoom;
      c.drawImage(
        bg,
        (w - bw) * (0.5 + 0.45 * Math.tanh(center.x / 2200)),
        (h - bh) * (0.5 + 0.4 * Math.tanh(center.y / 1000)),
        bw,
        bh,
      );
    }
    c.translate(ox, oy);
    for (const line of field.lines) {
      if (line.x + ox > w || line.x2 + ox < 0 || line.y + oy > h + 140 || line.y + oy < -140) continue;
      ledge(c, line.x, line.y, line.x2, line.y2, line.id);
    }
    for (const { x, y, name } of field.portals) {
      c.save();
      c.translate(x, y - 29);
      for (let i = 0; i < 3; i++) {
        c.beginPath();
        c.ellipse(0, 0, 16 + i * 5 + Math.sin(now / 280), 33 + i * 4, 0, 0, Math.PI * 2);
        c.fillStyle = '#58eaff55';
        c.fill();
        c.strokeStyle = i === 1 ? 'white' : '#1960d8';
        c.lineWidth = 2;
        c.stroke();
      }
      label(c, '↑ ' + name, 0, -52);
      c.restore();
    }
    for (const n of field.npcs) {
      if (n.x + ox < -80 || n.x + ox > w + 80 || n.y + oy < -40 || n.y + oy > h + 130) continue;
      shadow(c, n.x, n.y);
      c.save();
      c.translate(n.x, n.y + Math.sin(now / 420));
      c.scale(2.6, 2.6);
      hero(c, 3, me.x < n.x, 0, 0, true);
      c.restore();
      label(c, n.name, n.x, n.y + 17, '#ffdd76');
      label(c, 'E', n.x, n.y - 93 + Math.sin(now / 220) * 3, '#633719', '#ffe17b');
    }
    for (const m of frame.mobs) {
      if (m.x + ox < -70 || m.x + ox > w + 70 || m.y + oy < -40 || m.y + oy > h + 70) continue;
      shadow(c, m.x, m.y);
      c.save();
      c.translate(m.x, m.y + 2 * Math.sin(now / 260 + m.id));
      c.scale(me.x < m.x ? -2.6 : 2.6, 2.6);
      monster(c, m.template);
      c.restore();
      if (m.hp < m.max || Math.hypot(me.x - m.x, me.y - m.y) < 130) {
        label(c, m.name, m.x, m.y - 48);
        c.fillStyle = '#492535';
        c.fillRect(m.x - 22, m.y - 42, 44, 5);
        c.fillStyle = '#94dc50';
        c.fillRect(m.x - 21, m.y - 41, (42 * m.hp) / m.max, 3);
      }
    }
    for (const d of frame.drops) {
      c.save();
      c.translate(d.x, d.y - 5 + 3 * Math.sin(now / 205 + d.id));
      c.scale(2.5, 2.5);
      treasure(c, d.item);
      c.restore();
    }
    for (const p of frame.players) {
      const prev = this.positions.get(p.id) ?? { x: p.x, y: p.y };
      const moving = Math.abs(p.x - prev.x) > 1;
      const a = 1 - Math.exp(-dt / 38);
      prev.x += (p.x - prev.x) * a;
      prev.y += (p.y - prev.y) * a;
      this.positions.set(p.id, prev);
      const x = Math.round(prev.x),
        y = Math.round(prev.y);
      shadow(c, x, y);
      const t = (now - (this.swings.get(p.id) ?? -1000)) / 255;
      const attacking = t >= 0 && t < 1;
      c.save();
      c.translate(x, y + (moving ? 0 : Math.sin(now / 360) * 1.4));
      if (attacking) {
        c.save();
        c.scale(p.left ? -1 : 1, 1);
        c.beginPath();
        c.arc(4, -25, 69, -1.4, t * 2.6 - 1.4);
        c.lineWidth = 10;
        c.strokeStyle = '#ffec8bd9';
        c.stroke();
        c.lineWidth = 4;
        c.strokeStyle = 'white';
        c.stroke();
        c.restore();
      }
      c.scale(2.6, 2.6);
      hero(c, p.style, p.left, moving ? Math.round(Math.sin(now / 68) * 2) : 0, attacking ? t : 0);
      c.restore();
      label(c, p.name, x, y + 18, p.id === me.id ? '#fff' : '#94f3ff');
    }
    this.pops = this.pops.filter((v) => now - v.start < 900);
    for (const pop of this.pops) {
      const t = (now - pop.start) / 900;
      c.globalAlpha = Math.min(1, 3 * (1 - t));
      c.font = '1000 25px Nunito';
      c.textAlign = 'center';
      c.strokeStyle = '#522233';
      c.lineWidth = 5;
      c.lineJoin = 'round';
      c.fillStyle = pop.color;
      c.strokeText(pop.text, pop.at.x, pop.at.y - 66 - t * 55);
      c.fillText(pop.text, pop.at.x, pop.at.y - 66 - t * 55);
      c.globalAlpha = 1;
    }
  };
}
