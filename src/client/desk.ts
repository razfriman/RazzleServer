// Floating game windows. Several can be open at once; each is dragged by its
// title, comes to the front when touched and reopens where it was left. The
// game keeps the keyboard while they are open.

export interface Spec {
  /** Builds the window's frame: a .w section with a header. */
  build: () => HTMLElement;
  /** Where it first opens, as fractions of the free space across and down. */
  at: [number, number];
}

const storeKey = 'razzle.desk.v1';

export class Desk {
  private readonly root: HTMLElement;
  private readonly open = new Map<string, HTMLElement>();
  private readonly specs = new Map<string, Spec>();
  private places: Record<string, [number, number]> = {};
  private z = 1;
  onClose?: (kind: string) => void;
  constructor(root: HTMLElement) {
    this.root = root;
    try {
      this.places = JSON.parse(localStorage.getItem(storeKey) ?? '{}') as typeof this.places;
    } catch {
      this.places = {};
    }
    addEventListener('resize', () => {
      for (const w of this.open.values()) this.clamp(w);
    });
  }
  has(kind: string) {
    return this.open.has(kind);
  }
  kinds() {
    return [...this.open.keys()];
  }
  show(kind: string, spec: Spec) {
    this.specs.set(kind, spec);
    const existing = this.open.get(kind);
    if (existing) {
      this.render(kind);
      this.front(existing);
      return existing;
    }
    const w = document.createElement('div');
    w.className = 'fw';
    w.dataset.kind = kind;
    w.addEventListener('pointerdown', () => this.front(w), true);
    this.root.append(w);
    this.open.set(kind, w);
    this.render(kind);
    this.place(kind, w, spec);
    this.front(w);
    return w;
  }
  toggle(kind: string, spec: Spec) {
    if (this.open.has(kind)) this.close(kind);
    else this.show(kind, spec);
  }
  close(kind: string) {
    const w = this.open.get(kind);
    if (!w) return false;
    w.remove();
    this.open.delete(kind);
    this.onClose?.(kind);
    return true;
  }
  /** Close the window in front, if any. */
  closeTop() {
    let top: string | undefined,
      z = -1;
    for (const [kind, w] of this.open)
      if (Number(w.style.zIndex) > z) {
        z = Number(w.style.zIndex);
        top = kind;
      }
    return top ? this.close(top) : false;
  }
  closeAll() {
    for (const kind of [...this.open.keys()]) this.close(kind);
  }
  /** Rebuild open windows, keeping their scroll positions and focused control. */
  refresh(...kinds: string[]) {
    for (const kind of kinds.length ? kinds : this.open.keys())
      if (this.open.has(kind)) this.render(kind);
  }
  private render(kind: string) {
    const w = this.open.get(kind)!,
      spec = this.specs.get(kind)!;
    const scrolls = [...w.querySelectorAll<HTMLElement>('[data-scroll]')].map((e) => [
      e.dataset.scroll!,
      e.scrollTop,
    ]);
    const focusables = () => [...w.querySelectorAll<HTMLElement>('button, input, select')];
    const focus = w.contains(document.activeElement)
      ? focusables().indexOf(document.activeElement as HTMLElement)
      : -1;
    const frame = spec.build();
    w.replaceChildren(frame);
    const header = frame.querySelector('header');
    if (header) {
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'x';
      x.textContent = '×';
      x.setAttribute('aria-label', 'Close');
      x.onclick = () => this.close(kind);
      header.append(x);
      this.draggable(w, header);
    }
    for (const [name, top] of scrolls) {
      const e = w.querySelector<HTMLElement>(`[data-scroll="${name}"]`);
      if (e) e.scrollTop = Number(top);
    }
    if (focus >= 0) focusables()[focus]?.focus({ preventScroll: true });
    // A window that grew keeps its bottom on screen.
    if (w.style.top) this.clamp(w);
  }
  private front(w: HTMLElement) {
    w.style.zIndex = String(++this.z);
    for (const other of this.open.values()) other.classList.toggle('top', other === w);
  }
  private place(kind: string, w: HTMLElement, spec: Spec) {
    const saved = this.places[kind];
    const rect = w.getBoundingClientRect();
    const fx = Math.max(0, innerWidth - rect.width),
      fy = Math.max(0, innerHeight - rect.height - this.reserve());
    let [x, y] = (saved ?? spec.at).map((f, i) => f * (i ? fy : fx)) as [number, number];
    // A window that has not been moved opens where it covers the least of the
    // others, preferring spots near its usual corner.
    if (!saved) {
      const others = [...this.open.values()]
        .filter((o) => o !== w)
        .map((o) => o.getBoundingClientRect());
      const cover = (cx: number, cy: number) =>
        others.reduce(
          (sum, o) =>
            sum +
            Math.max(0, Math.min(cx + rect.width, o.right) - Math.max(cx, o.left)) *
              Math.max(0, Math.min(cy + rect.height, o.bottom) - Math.max(cy, o.top)),
          0,
        );
      let best = cover(x, y) * 4,
        home = [x, y];
      for (let i = 0; i <= 12 && best > 0; i++)
        for (let j = 0; j <= 6; j++) {
          const cx = (fx * i) / 12,
            cy = (fy * j) / 6;
          const score = cover(cx, cy) * 4 + Math.hypot(cx - home[0]!, cy - home[1]!);
          if (score < best) {
            best = score;
            x = cx;
            y = cy;
          }
        }
    }
    w.style.left = Math.round(x) + 'px';
    w.style.top = Math.round(y) + 'px';
    this.clamp(w);
  }
  /** Space kept clear for the status bar at the bottom. */
  private reserve() {
    return document.getElementById('statusbar')?.getBoundingClientRect().height ?? 0;
  }
  private clamp(w: HTMLElement) {
    const r = w.getBoundingClientRect();
    const x = Math.min(Math.max(0, r.left), Math.max(0, innerWidth - r.width));
    // Whole windows stay above the status bar; one taller than the space sits at the top.
    const y = Math.min(Math.max(0, r.top), Math.max(0, innerHeight - this.reserve() - r.height));
    w.style.left = Math.round(x) + 'px';
    w.style.top = Math.round(y) + 'px';
  }
  private draggable(w: HTMLElement, handle: HTMLElement) {
    handle.onpointerdown = (e) => {
      if ((e.target as HTMLElement).closest('button') || e.button !== 0) return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      const start = w.getBoundingClientRect(),
        dx = e.clientX - start.left,
        dy = e.clientY - start.top;
      w.classList.add('dragging');
      handle.onpointermove = (m) => {
        w.style.left = Math.round(m.clientX - dx) + 'px';
        w.style.top = Math.round(m.clientY - dy) + 'px';
        this.clamp(w);
      };
      handle.onpointerup = handle.onpointercancel = () => {
        handle.onpointermove = handle.onpointerup = handle.onpointercancel = null;
        w.classList.remove('dragging');
        const r = w.getBoundingClientRect();
        const fx = Math.max(1, innerWidth - r.width),
          fy = Math.max(1, innerHeight - r.height - this.reserve());
        this.places[w.dataset.kind!] = [
          Math.min(1, Math.max(0, r.left / fx)),
          Math.min(1, Math.max(0, r.top / fy)),
        ];
        try {
          localStorage.setItem(storeKey, JSON.stringify(this.places));
        } catch {
          // Positions just reset next visit.
        }
      };
    };
  }
}
