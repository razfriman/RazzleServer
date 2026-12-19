// The login screens drawn from the client's UI/MapLogin.img. Like the original,
// one tall field stacks the title, world, roster and creation stages, and the
// camera pans between them. The HTML controls in #stage share the camera, so
// they line up with the signboards they sit on.
import * as art from './art.ts';
import { music } from './sound.ts';

export type Step = 'title' | 'world' | 'roster' | 'create';
/** Camera centre of each stage in field coordinates, on the stage's signboards
 * so a wide window that crops the 600-unit stage height loses only scenery. */
const stages: Record<Step, number> = { title: -50, world: -640, roster: -1176, create: -1790 };
/** The field area every screen keeps in view, wide enough for the signboards. */
const keep = { left: -240, right: 340 };
/** The title backdrop is 800 units wide with a ragged left edge the client's frame hid. */
const backdrop = { left: -385, right: 400 };

export interface Standee {
  look?: string;
  name: string;
  x: number;
  y: number;
  selected?: boolean;
}

export class Lobby {
  step: Step = 'title';
  /** Characters drawn standing on the roster bridge or the creation platform. */
  standees: Standee[] = [];
  private camera = { x: 0, y: 0 };
  private active = false;
  private last = 0;
  private readonly opened = performance.now();
  private readonly ctx: CanvasRenderingContext2D;
  private readonly logo = new Image();
  private selectedAt = 0;
  private selectedName = '';
  private tuned = false;
  private zoom = 0;

  private readonly canvas: HTMLCanvasElement;
  private readonly stage: HTMLElement;
  constructor(canvas: HTMLCanvasElement, stage: HTMLElement) {
    this.canvas = canvas;
    this.stage = stage;
    this.ctx = canvas.getContext('2d')!;
    this.logo.src = '/logo.png';
  }
  /** True once the login field has loaded from the client archive. */
  get ready() {
    return !!art.login();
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
    if (!s) return;
    if (!this.tuned) {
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
    const zoom = Math.min(
      Math.max(innerWidth / (backdrop.right - backdrop.left - 15), innerHeight / 570),
      innerHeight / 450,
      innerWidth / (keep.right - keep.left),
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
    const { top, bottom } = s.bounds;
    const goal = Math.min(bottom - h / 2, Math.max(top + h / 2, stages[this.step]));
    cam.y += (goal - cam.y) * (1 - Math.exp(-dt / 160));
    if (Math.abs(goal - cam.y) < 0.5) cam.y = goal;
    const middle = (keep.left + keep.right) / 2;
    cam.x = Math.min(backdrop.right - w / 2, Math.max(backdrop.left + w / 2, middle));
    const ox = w / 2 - cam.x,
      oy = h / 2 - cam.y;
    const t = now - this.opened;
    c.setTransform(zoom * dpr, 0, 0, zoom * dpr, 0, 0);
    c.imageSmoothingEnabled = false;
    c.fillStyle = '#10141c';
    c.fillRect(0, 0, w, h);
    art.backs(c, s, false, t, w, h, cam.x, cam.y, ox, oy);
    c.save();
    c.translate(ox, oy);
    for (const layer of s.layers)
      for (const p of layer) {
        if (p.frames[0]?.src.includes('/Title/logo/')) {
          this.drawLogo(c, p.x, p.y, t);
          continue;
        }
        art.animate(c, p.frames, t, p.x, p.y, p.flip, 1, 0.6);
      }
    for (const st of this.standees) this.drawStandee(c, st, now);
    c.restore();
    art.backs(c, s, true, t, w, h, cam.x, cam.y, ox, oy);
    // The HTML layer follows the same camera in CSS pixels.
    this.stage.style.transform = `translate(${ox * zoom}px, ${oy * zoom}px) scale(${zoom})`;
  };

  // The RazzleServer logo takes the place of the client's title logo, fading in as it did.
  private drawLogo(c: CanvasRenderingContext2D, x: number, y: number, t: number) {
    const img = this.logo;
    if (!img.complete || !img.naturalWidth) return;
    const width = 360,
      height = (width * img.naturalHeight) / img.naturalWidth;
    c.save();
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'high';
    c.globalAlpha = Math.min(1, t / 1200);
    c.drawImage(img, x - width / 2, y - height / 2, width, height);
    c.restore();
  }

  private drawStandee(c: CanvasRenderingContext2D, st: Standee, now: number) {
    if (st.selected && this.selectedName !== st.name) {
      this.selectedName = st.name;
      this.selectedAt = now;
    }
    const t = now - this.selectedAt;
    // The selection beam opens once, then sparkles rise through it.
    if (st.selected) {
      const beam = art.frames('UI/Login.img/CharSelect/effect/1'),
        rise = art.frames('UI/Login.img/CharSelect/effect/0');
      if (beam) art.animate(c, beam, Math.min(t, 449), st.x, st.y - 330, false, 0.8, 0);
      if (rise) art.animate(c, rise, t, st.x, st.y);
    }
    const look = st.look ? art.look(st.look) : undefined;
    if (look) art.drawLook(c, look, st.selected ? look.walk : look.stand, now, st.x, st.y, true);
    if (st.name.trim()) nameTag(c, st.name, st.x, st.y + 4, !!st.selected);
  }
}

// The client's three-part name tag, from UI/Login.img/CharSelect/nameTag.
function nameTag(c: CanvasRenderingContext2D, text: string, x: number, y: number, selected: boolean) {
  const base = `UI/Login.img/CharSelect/nameTag/${selected ? 1 : 0}/`;
  const [l, m, r] = [0, 1, 2].map((i) => art.image(base + i));
  c.save();
  c.font = '700 11px Nunito, system-ui, sans-serif';
  const tw = Math.ceil(c.measureText(text).width) + 6;
  const left = Math.round(x - tw / 2);
  if (l && m && r) {
    c.drawImage(l, left - l.width, y);
    c.drawImage(m, left, y, tw, m.height);
    c.drawImage(r, left + tw, y);
  } else {
    c.fillStyle = '#000a';
    c.fillRect(left - 4, y, tw + 8, 18);
  }
  c.fillStyle = selected ? '#ffe9a6' : '#fff';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, x, y + (selected ? 11 : 10));
  c.restore();
}
