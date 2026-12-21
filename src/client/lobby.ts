// The login screens, over the client's UI/MapLogin.img or, without the client's
// files, a painted backdrop with ledges to stand on. Like the original,
// one tall field stacks the title, world, roster and creation stages, and the
// camera pans between them. The HTML controls in #stage share the camera, so
// they line up with the signboards they sit on.
import * as art from './art.ts';
import { hero } from './sprites.ts';
import { music } from './sound.ts';

export type Step = 'title' | 'world' | 'roster' | 'create';
/** Camera centre of each stage in field coordinates, on the stage's signboards
 * so a wide window that crops the 600-unit stage height loses only scenery. */
const stages: Record<Step, number> = { title: -85, world: -640, roster: -1176, create: -1790 };
/** The field area every screen keeps in view, wide enough for the signboards. */
const keep = { left: -305, right: 350 };
/** The title backdrop is 800 units wide with a ragged left edge the client's frame hid. */
const backdrop = { left: -385, right: 400 };

export interface Standee {
  look?: string;
  /** Which drawn hero stands in without the client's art. */
  style: number;
  name: string;
  x: number;
  y: number;
  selected?: boolean;
}

export class Lobby {
  step: Step = 'title';
  /** Set once it is known whether the client's login field can be had. */
  settled = false;
  /** Characters drawn standing on the roster bridge or the creation platform. */
  standees: Standee[] = [];
  private camera = { x: 0, y: 0 };
  private active = false;
  private last = 0;
  private readonly opened = performance.now();
  private readonly ctx: CanvasRenderingContext2D;
  private readonly logo = new Image();
  private readonly painted = [new Image(), new Image()];
  private selectedAt = 0;
  private selectedName = '';
  private tuned = false;
  private zoom = 0;
  private transform = '';

  private readonly canvas: HTMLCanvasElement;
  private readonly stage: HTMLElement;
  constructor(canvas: HTMLCanvasElement, stage: HTMLElement) {
    this.canvas = canvas;
    this.stage = stage;
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.logo.src = '/logo.webp';
  }
  start() {
    this.tuned = false;
    if (this.active) return;
    this.active = true;
    this.last = performance.now();
    requestAnimationFrame(this.render);
  }
  stop() {
    this.active = false;
  }
  go(step: Step, instant = false) {
    this.step = step;
    this.stage.dataset.step = step;
    if (instant) this.camera.y = stages[step];
    this.stage.parentElement!.dataset.step = step;
  }

  private render = (now: number) => {
    if (!this.active) return;
    requestAnimationFrame(this.render);
    const s = art.login();
    if (!s && !this.settled) return;
    if (s && !this.tuned) {
      this.tuned = true;
      music(s.bgm);
    }
    const c = this.ctx,
      dpr = Math.min(devicePixelRatio, 2);
    const cw = Math.round(innerWidth * dpr),
      ch = Math.round(innerHeight * dpr);
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    // Fill the window, but always keep 560 field units of height and the
    // signboards' width in view.
    // Never zoom out past the edges of the backdrop.
    const zoom = Math.max(
      innerWidth / (backdrop.right - backdrop.left - 15),
      Math.min(
        Math.max(innerWidth / (backdrop.right - backdrop.left - 15), innerHeight / 570),
        innerHeight / 450,
        innerWidth / (keep.right - keep.left),
      ),
    );
    if (zoom !== this.zoom) {
      this.zoom = zoom;
      document.documentElement.style.setProperty('--zoom', String(zoom));
    }
    const w = innerWidth / zoom,
      h = innerHeight / zoom;
    const dt = Math.min(80, now - this.last);
    this.last = now;
    // Pan like the client: ease toward the stage, quickly at first.
    const cam = this.camera;
    const { top, bottom } = s?.bounds ?? { top: -3200, bottom: 1300 };
    const goal = Math.min(bottom - h / 2, Math.max(top + h / 2, stages[this.step]));
    cam.y += (goal - cam.y) * (1 - Math.exp(-dt / 160));
    if (Math.abs(goal - cam.y) < 0.5) cam.y = goal;
    const middle = (keep.left + keep.right) / 2;
    cam.x = Math.min(backdrop.right - w / 2, Math.max(backdrop.left + w / 2, middle));
    const ox = Math.round((w / 2 - cam.x) * zoom * dpr) / (zoom * dpr),
      oy = Math.round((h / 2 - cam.y) * zoom * dpr) / (zoom * dpr);
    art.pixelGrid(zoom * dpr);
    const t = now - this.opened;
    c.setTransform(zoom * dpr, 0, 0, zoom * dpr, 0, 0);
    c.imageSmoothingEnabled = false;
    c.fillStyle = '#10141c';
    c.fillRect(0, 0, w, h);
    if (s) art.backs(c, s, false, t, w, h, cam.x, cam.y, ox, oy);
    else this.paint(c, w, h);
    c.save();
    c.translate(ox, oy);
    for (const layer of s?.layers ?? [])
      for (const p of layer) {
        const src = p.frames[0]?.src ?? '';
        if (src.includes('/Title/logo/')) {
          this.drawLogo(c, p.x, p.y, t);
          continue;
        }
        // The client's signboards carry low-resolution text; the HTML panels replace them.
        if (src.includes('/signboard/')) continue;
        art.animate(c, p.frames, t, p.x, p.y, p.flip, 1, 0.6);
      }
    if (!s) {
      // A tall window reaches into the neighbouring stages, so each stage's props fade with it.
      const near = (step: Step) =>
        (c.globalAlpha = Math.max(0, 1 - Math.abs(cam.y - stages[step]) / 260));
      if (near('title')) this.drawLogo(c, 135, -190, t);
      if (near('roster')) ledge(c, -215, -1130, 390);
      if (near('create')) ledge(c, -45, -1762, 150);
      c.globalAlpha = 1;
    }
    for (const st of this.standees) this.drawStandee(c, st, now);
    c.restore();
    if (s) art.backs(c, s, true, t, w, h, cam.x, cam.y, ox, oy);
    // The HTML layer follows the same camera in CSS pixels.
    const transform = `translate(${ox * zoom}px, ${oy * zoom}px) scale(${zoom})`;
    if (transform !== this.transform) this.stage.style.transform = this.transform = transform;
  };

  /** The painted backdrop: it drifts down as the camera climbs, from the valley into the woods. */
  private paint(c: CanvasRenderingContext2D, w: number, h: number) {
    const climbed = (stages.title - this.camera.y) / (stages.title - stages.create);
    const woods = Math.max(0, Math.min(1, climbed * 3 - 0.8));
    c.imageSmoothingEnabled = true;
    for (const [i, img] of this.painted.entries()) {
      img.src ||= i ? '/woods.webp' : '/valley.webp';
      const alpha = i ? woods : 1;
      if (!alpha || !img.complete || !img.naturalWidth) continue;
      const scale = Math.max(w / img.naturalWidth, (h * 1.15) / img.naturalHeight);
      const pw = img.naturalWidth * scale,
        ph = img.naturalHeight * scale;
      c.globalAlpha = alpha;
      c.drawImage(img, (w - pw) / 2, (h - ph) * (1 - Math.max(0, Math.min(1, climbed))), pw, ph);
    }
    c.globalAlpha = 1;
    c.imageSmoothingEnabled = false;
  }

  // The RazzleServer logo takes the place of the client's title logo, fading in as it did.
  private drawLogo(c: CanvasRenderingContext2D, x: number, y: number, t: number) {
    const img = this.logo;
    if (!img.complete || !img.naturalWidth) return;
    const width = 360,
      height = (width * img.naturalHeight) / img.naturalWidth;
    c.save();
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    c.globalAlpha *= Math.min(1, t / 1200);
    c.drawImage(img, x - width / 2, y - height / 2, width, height);
    c.restore();
  }

  private drawStandee(c: CanvasRenderingContext2D, st: Standee, now: number) {
    if (st.selected && this.selectedName !== st.name) {
      this.selectedName = st.name;
      this.selectedAt = now;
    }
    const t = now - this.selectedAt;
    if (st.selected) spotlight(c, st.x, st.y, t, now);
    const look = st.look ? art.look(st.look) : undefined;
    if (look) art.drawLook(c, look, st.selected ? look.walk : look.stand, now, st.x, st.y, true);
    else if (!art.available) {
      c.save();
      c.translate(st.x, st.y);
      c.scale(2, 2);
      hero(c, st.style, false, 0, 0);
      c.restore();
    }
    if (st.name.trim()) nameTag(c, st.name, st.x, st.y + 4, !!st.selected);
  }
}

/** A grassy ledge like the drawn field's, its top at y. */
function ledge(c: CanvasRenderingContext2D, x: number, y: number, width: number) {
  c.save();
  c.fillStyle = '#5a2f22';
  c.beginPath();
  c.roundRect(x, y, width, 26, 7);
  c.fill();
  c.fillStyle = '#9b5534';
  c.beginPath();
  c.roundRect(x + 2, y + 2, width - 4, 21, 5);
  c.fill();
  c.fillStyle = '#7a3f2a';
  for (let i = 0; i < width / 26 - 1; i++) c.fillRect(x + 10 + i * 26, y + 13 + (i % 2) * 5, 9, 2);
  c.fillStyle = '#4d8f2c';
  c.beginPath();
  c.roundRect(x - 1, y - 1, width + 2, 11, 5);
  c.fill();
  c.fillStyle = '#8fd442';
  c.beginPath();
  c.roundRect(x, y - 1, width, 6, 3);
  c.fill();
  c.restore();
}

// A rounded name tag under a character, gold when selected.
function nameTag(c: CanvasRenderingContext2D, text: string, x: number, y: number, selected: boolean) {
  c.save();
  c.font = '800 12px Nunito, system-ui, sans-serif';
  const w = Math.ceil(c.measureText(text).width) + 14;
  c.beginPath();
  c.roundRect(x - w / 2, y + 2, w, 18, 5);
  c.fillStyle = selected ? '#5a3214f0' : '#000000b0';
  c.fill();
  if (selected) {
    c.strokeStyle = '#ffc76b';
    c.lineWidth = 1.5;
    c.stroke();
  }
  c.fillStyle = selected ? '#ffe9a6' : '#fff';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, x, y + 11.5);
  c.restore();
}

// The selected character stands in a soft beam of light that opens once, with
// a glow at their feet and sparkles drifting up through it.
function spotlight(c: CanvasRenderingContext2D, x: number, y: number, t: number, now: number) {
  const open = Math.min(1, t / 420),
    ease = 1 - (1 - open) ** 3;
  const pulse = 0.85 + 0.15 * Math.sin(now / 520);
  const width = 34 + 10 * ease;
  c.save();
  c.globalCompositeOperation = 'lighter';
  const beam = c.createLinearGradient(0, y - 260, 0, y);
  beam.addColorStop(0, '#fff3c000');
  beam.addColorStop(0.55, `rgba(255, 236, 170, ${0.22 * ease * pulse})`);
  beam.addColorStop(1, `rgba(255, 246, 210, ${0.42 * ease * pulse})`);
  c.fillStyle = beam;
  c.beginPath();
  c.moveTo(x - width * 0.55, y - 260);
  c.lineTo(x + width * 0.55, y - 260);
  c.lineTo(x + width, y);
  c.lineTo(x - width, y);
  c.closePath();
  c.fill();
  const glow = c.createRadialGradient(x, y, 0, x, y, 46);
  glow.addColorStop(0, `rgba(255, 230, 150, ${0.55 * ease})`);
  glow.addColorStop(1, 'rgba(255, 200, 90, 0)');
  c.fillStyle = glow;
  c.beginPath();
  c.ellipse(x, y, 46, 11, 0, 0, Math.PI * 2);
  c.fill();
  for (let i = 0; i < 14; i++) {
    const life = ((now / 1000) * (0.35 + (i % 5) * 0.06) + i * 0.137) % 1;
    const px = x + Math.sin(i * 12.9 + now / 700) * (width * 0.7) * (1 - life * 0.4);
    const py = y - 6 - life * 150;
    const r = (1.2 + (i % 3) * 0.6) * (1 - life);
    c.fillStyle = `rgba(255, 244, 200, ${ease * (1 - life) * 0.9})`;
    c.beginPath();
    c.arc(px, py, r, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}
