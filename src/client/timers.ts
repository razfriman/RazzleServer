// The buffs on the player, counting down in a row at the top of the field,
// and the cooldown of each skill on the quick slots.
import type { Timer } from '../browser/messages.ts';

interface Running extends Timer {
  /** When it ends, on this page's clock. */
  end: number;
}
/** Time left, as short as it can be said. */
export function brief(ms: number) {
  const s = Math.ceil(ms / 1000);
  return s >= 3600 ? Math.floor(s / 3600) + 'h' : s >= 60 ? Math.floor(s / 60) + 'm' : String(s);
}
export class Timers {
  private animation?: number;
  private buffs: Running[] = [];
  private cooldowns = new Map<number, Running>();
  private readonly row: HTMLElement;
  private readonly slots: HTMLElement;
  private readonly picture: (id: number, into: HTMLElement) => void;
  private readonly cancel: (id: number) => void;
  constructor(
    row: HTMLElement,
    slots: HTMLElement,
    /** Puts the picture of a skill, or an item as a negative id, into an element. */
    picture: (id: number, into: HTMLElement) => void,
    cancel: (id: number) => void,
  ) {
    this.row = row;
    this.slots = slots;
    this.picture = picture;
    this.cancel = cancel;
  }
  set(buffs: Timer[], cooldowns: Timer[]) {
    const now = performance.now();
    const run = (t: Timer) => ({ ...t, end: now + t.left });
    this.buffs = buffs.map(run);
    this.cooldowns = new Map(cooldowns.map((t) => [t.id, run(t)]));
    const old = new Map([...this.row.children].map((e) => [(e as HTMLElement).dataset.id, e]));
    this.row.replaceChildren(...this.buffs.map((b) => old.get(String(b.id)) ?? this.badge(b)));
    this.draw();
  }
  private badge(b: Running) {
    const e = document.createElement('button');
    e.type = 'button';
    e.dataset.id = String(b.id);
    this.picture(b.id, e);
    e.append(document.createElement('i'), document.createElement('b'));
    e.oncontextmenu = (event) => {
      event.preventDefault();
      this.cancel(b.id);
    };
    return e;
  }
  remaining(id: number, now: number) {
    return Math.max(0, (this.cooldowns.get(id)?.end ?? now) - now);
  }
  draw() {
    const now = performance.now();
    let active = false;
    for (const [i, b] of this.buffs.entries()) {
      const e = this.row.children[i] as HTMLElement | undefined;
      if (!e) continue;
      const left = Math.max(0, b.end - now);
      if (left) active = true;
      e.style.setProperty('--spent', String(1 - Math.min(1, left / b.total)));
      e.classList.toggle('ending', left < 10000);
      const label = brief(left);
      const text = e.querySelector('b')!;
      if (text.textContent !== label) {
        text.textContent = label;
        e.title = `${b.name} · ${label}${/\d$/.test(label) ? 's' : ''} left · right-click to end it`;
        e.setAttribute('aria-label', b.name);
      }
    }
    for (const cap of this.slots.querySelectorAll<HTMLElement>('[data-skill]')) {
      const c = this.cooldowns.get(Number(cap.dataset.skill));
      const left = c ? c.end - now : 0;
      let veil = cap.querySelector<HTMLElement>('.cool');
      if (!c || left <= 0) {
        veil?.remove();
        continue;
      }
      if (!veil) {
        veil = document.createElement('span');
        veil.className = 'cool';
        cap.append(veil);
      }
      veil.style.setProperty('--left', String(Math.min(1, left / c.total)));
      const label = brief(left);
      if (veil.textContent !== label) veil.textContent = label;
      active = true;
    }
    // Sleep when no visible animation needs a redraw, including during login.
    if (active && this.animation === undefined)
      this.animation = window.setInterval(() => this.draw(), 200);
    else if (!active && this.animation !== undefined) {
      clearInterval(this.animation);
      this.animation = undefined;
    }
  }
}
