// The page's side of the probe (see src/browser/probe.ts): when the server has
// it on, this page reports its whole state as drawn, keeps a log of what the
// server sent, runs scripted actions and takes screenshots on request. It
// does nothing at all unless /debug/status answers, which it does only on a
// local server started with EnableProbe.
import type { Command, Event as Message, MapView, Stats } from '../browser/messages.ts';
import type { Scene } from './scene.ts';

/** What the page lends the probe. */
export interface ProbeHooks {
  scene: Scene;
  send: (msg: Command) => void;
  connected: () => boolean;
  game: () => {
    hello?: unknown;
    roster?: unknown;
    field?: MapView;
    stats?: Stats;
  };
}
type Waiter = {
  type: string;
  match: (m: Message) => boolean;
  resolve: (m: Message) => void;
  reject: (e: Error) => void;
};
export type ProbeAction =
  | { send: Command }
  | { chat: string }
  | { admin: Record<string, unknown> }
  | { key: string; ms?: number }
  | { keys: string[]; ms?: number }
  | { click: string; index?: number }
  | { clickAt: { x: number; y: number } }
  | { fill: string; value: string }
  | { wait: number }
  | { until: string; timeout?: number }
  | { message: string; timeout?: number }
  | { walk: number; within?: number; timeout?: number }
  | { talk: number | string }
  | { eval: string }
  | { state: true }
  | { shot: true }
  | { play: { account: string; password: string; character: string; channel?: number; map?: number } };

let hooks: ProbeHooks | undefined;
let id = '';
const log: { n: number; t: number; type: string; msg: unknown }[] = [];
let count = 0;
const counts: Record<string, number> = {};
const waiters = new Set<Waiter>();
let frames = 0,
  fps = 0;

/** Note a message from the server; frames are counted, not kept. */
/** The party as the server last described it, or null outside one. */
let party: unknown = null;
export function record(msg: Message) {
  counts[msg.type] = (counts[msg.type] ?? 0) + 1;
  if (msg.type === 'community') party = (msg as { party?: unknown }).party ?? null;
  if (!hooks) return;
  if (msg.type !== 'frame') {
    log.push({ n: ++count, t: Date.now(), type: msg.type, msg });
    if (log.length > 400) log.shift();
  }
  for (const w of waiters)
    if (msg.type === 'error' && w.type !== 'error') {
      waiters.delete(w);
      w.reject(new Error((msg as { text?: string }).text ?? 'Server error'));
    } else if (msg.type === w.type && w.match(msg)) {
      waiters.delete(w);
      w.resolve(msg);
    }
}
function note(type: string, msg: unknown) {
  log.push({ n: ++count, t: Date.now(), type, msg });
  if (log.length > 400) log.shift();
}
/** Turn the probe on if the server offers it. */
export async function startProbe(h: ProbeHooks) {
  try {
    const r = await fetch('/debug/status', { cache: 'no-store' });
    if (!r.ok) return;
  } catch {
    return;
  }
  hooks = h;
  const params = new URLSearchParams(location.search);
  id = params.get('probe') ?? sessionStorage.getItem('razzle.probe') ?? '';
  addEventListener('error', (e) =>
    note('client-error', { message: e.message, at: e.filename + ':' + e.lineno }),
  );
  addEventListener('unhandledrejection', (e) => note('client-error', { message: String(e.reason) }));
  const tick = () => {
    frames++;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  setInterval(() => {
    fps = frames;
    frames = 0;
  }, 1000);
  connect();
}
function connect() {
  const ws = new WebSocket(
    (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/probe',
  );
  ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', id, headless: !!navigator.webdriver }));
  ws.onmessage = (e) => {
    const msg = JSON.parse(String(e.data)) as {
      type: string;
      id?: string;
      req?: number;
      op?: string;
      args?: unknown;
    };
    if (msg.type === 'welcome' && msg.id) {
      id = msg.id;
      sessionStorage.setItem('razzle.probe', id);
      document.documentElement.dataset.probe = id;
      return;
    }
    if (msg.type === 'call' && typeof msg.req === 'number')
      void answer(msg.op ?? '', msg.args).then(
        (value) =>
          ws.send(JSON.stringify({ type: 'reply', req: msg.req, ok: true, value: value ?? null })),
        (e: Error) =>
          ws.send(
            JSON.stringify({ type: 'reply', req: msg.req, ok: false, error: e.message ?? String(e) }),
          ),
      );
  };
  ws.onclose = () => setTimeout(connect, 1000);
  const timer = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) return clearInterval(timer);
    ws.send(JSON.stringify({ type: 'summary', summary: summary() }));
  }, 1000);
}
async function answer(op: string, args: unknown) {
  switch (op) {
    case 'state': {
      const only = (args as { only?: string[] })?.only;
      const s = state();
      return only?.length ? Object.fromEntries(Object.entries(s).filter(([k]) => only.includes(k))) : s;
    }
    case 'events': {
      const {
        since = 0,
        types,
        limit = 400,
      } = (args ?? {}) as { since?: number; types?: string[]; limit?: number };
      const events = log.filter((e) => e.n > since && (!types?.length || types.includes(e.type)));
      return { next: count, events: events.slice(-limit) };
    }
    case 'shot':
      return shot();
    case 'act':
      return act(((args as { actions?: ProbeAction[] })?.actions ?? []) as ProbeAction[]);
  }
  throw new Error('Unknown probe call ' + op);
}

const visible = (e: Element) =>
  (e as HTMLElement).checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) ??
  (e as HTMLElement).offsetParent !== null;
const text = (e: Element | null | undefined, max = 1500) =>
  (e as HTMLElement | null)?.innerText?.replace(/\s+\n/g, '\n').trim().slice(0, max) ?? '';
const label = (e: Element) =>
  ((e as HTMLElement).innerText || e.getAttribute('aria-label') || e.getAttribute('title') || '')
    .replace(/\s+/g, ' ')
    .trim();
const controls = (root: Element) =>
  [...root.querySelectorAll('button, [role="button"], a[href], select, input, textarea')]
    .filter(visible)
    .map((e) => {
      const input = e as HTMLInputElement;
      return e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' || e.tagName === 'SELECT'
        ? {
            input: e.id || input.name || e.getAttribute('aria-label') || e.tagName.toLowerCase(),
            value: input.value,
          }
        : { button: label(e), ...((e as HTMLButtonElement).disabled && { disabled: true }) };
    })
    .filter((c) => !('button' in c) || c.button);

function screen() {
  if (!document.getElementById('game')?.hidden) return 'game';
  const step = [...document.querySelectorAll('#stage .step')].find(visible) as HTMLElement | undefined;
  return 'login:' + (step?.dataset.for ?? 'title');
}
/** What the page shows outside the field: dialogs, windows, notices and chat. */
function ui() {
  const dialog = document.querySelector('dialog[open]');
  const shown = (id: string) => {
    const e = document.getElementById(id);
    return e && visible(e) && !e.hidden ? text(e, 400) || undefined : undefined;
  };
  return {
    focus:
      (document.activeElement as HTMLElement | null)?.id ||
      document.activeElement?.tagName.toLowerCase(),
    dialog: dialog && {
      title: text(dialog.querySelector('h2, h3, header'), 200),
      text: text(dialog),
      controls: controls(dialog),
    },
    windows: [...document.querySelectorAll('#desk > *')].filter(visible).map((w) => ({
      kind:
        (w as HTMLElement).dataset.kind ??
        [...w.classList].find((c) => c.startsWith('w-'))?.slice(2) ??
        '',
      title: text(w.querySelector('h2, h3, header, .title'), 200),
      text: text(w),
      controls: controls(w),
    })),
    popover: shown('sb-pop'),
    place: shown('place'),
    clock: shown('clock'),
    announce: shown('announce'),
    toast: shown('toast'),
    ticker: shown('ticker'),
    shout: shown('shout'),
    invites: shown('invites'),
    log: [...document.querySelectorAll('#log > *')].map((e) => text(e, 300)),
    login:
      screen() === 'game'
        ? undefined
        : [...document.querySelectorAll('#stage .step, #corner')]
            .filter(visible)
            .map((s) => ({ step: (s as HTMLElement).dataset.for ?? s.id, controls: controls(s) })),
  };
}
function summary() {
  const g = hooks!.game();
  return {
    screen: screen(),
    name: g.stats?.name,
    level: g.stats?.level,
    map: g.field?.id,
    place: g.field?.name,
    hp: g.stats?.hp,
    maxHp: g.stats?.maxHp,
  };
}
/** The whole state of this client: what the server last said, what is drawn and what the page shows. */
function state() {
  const h = hooks!;
  const g = h.game();
  return {
    id,
    t: Date.now(),
    url: location.pathname + location.search,
    screen: screen(),
    connected: h.connected(),
    fps,
    me: g.stats,
    party,
    field: h.scene.probe(),
    ui: ui(),
    received: { ...counts },
    lastEvent: count,
  };
}
function shot() {
  const canvas = document.getElementById('world') as HTMLCanvasElement | null;
  if (!canvas) throw new Error('No field canvas');
  const whole = document.createElement('canvas');
  // At the finer canvas's size, so neither loses anything.
  const words = document.getElementById('words') as HTMLCanvasElement;
  whole.width = Math.max(canvas.width, words.width);
  whole.height = Math.max(canvas.height, words.height);
  const c = whole.getContext('2d')!;
  c.imageSmoothingEnabled = false;
  for (const layer of [canvas, words]) c.drawImage(layer, 0, 0, whole.width, whole.height);
  return whole.toDataURL('image/png');
}

/** A message short enough to read in a result: a field by its id and name, anything long by its keys. */
function compact(m: Message) {
  if (m.type === 'field') return { type: m.type, id: m.id, name: m.name, channel: m.channel };
  const json = JSON.stringify(m);
  return json.length < 3000 ? m : { type: m.type, keys: Object.keys(m), size: json.length };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function waitMessage(type: string, timeout = 10000, match: (m: Message) => boolean = () => true) {
  return new Promise<Message>((resolve, reject) => {
    const w: Waiter = { type, match, resolve, reject };
    waiters.add(w);
    setTimeout(() => {
      if (waiters.delete(w)) reject(new Error(`No ${type} message within ${timeout} ms`));
    }, timeout);
  });
}
function keyName(code: string) {
  if (code.startsWith('Key')) return code.slice(3).toLowerCase();
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'Space') return ' ';
  return code;
}
function keyEvent(type: 'keydown' | 'keyup', code: string) {
  const target = document.activeElement ?? document.body;
  target.dispatchEvent(
    new KeyboardEvent(type, { key: keyName(code), code, bubbles: true, cancelable: true }),
  );
}
function find(target: string, index = 0) {
  const selector = /^[#.[]/.test(target) || target.includes('>');
  if (selector) {
    const found = [...document.querySelectorAll(target)].filter(visible);
    return found[index];
  }
  const want = target.replace(/\s+/g, ' ').trim().toLowerCase();
  const all = [
    ...document.querySelectorAll('button, [role="button"], a, summary, label, li, [tabindex]'),
  ].filter(visible);
  const exact = all.filter((e) => label(e).toLowerCase() === want);
  const near = all.filter((e) => label(e).toLowerCase().includes(want));
  // The innermost element that matches, so a list item does not win over its button.
  const pick = (list: Element[]) => list.filter((e) => !list.some((o) => o !== e && e.contains(o)));
  return (pick(exact).length ? pick(exact) : pick(near))[index];
}
function clickAt(x: number, y: number) {
  const target = document.elementFromPoint(x, y);
  if (!target) throw new Error(`Nothing at ${x},${y}`);
  const opts = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 };
  target.dispatchEvent(new PointerEvent('pointerdown', opts));
  target.dispatchEvent(new MouseEvent('mousedown', opts));
  target.dispatchEvent(new PointerEvent('pointerup', opts));
  target.dispatchEvent(new MouseEvent('mouseup', opts));
  target.dispatchEvent(new MouseEvent('click', opts));
  return target.id || target.tagName.toLowerCase();
}
function test(expr: string) {
  return new Function('s', 'state', `return (${expr});`) as (
    s: unknown,
    state: () => unknown,
  ) => unknown;
}
/** Run actions in order; each one's result, or the first failure with its place in the list. */
/**
 * Messages a batch of actions has already waited for: a `message` action takes
 * the first one of its type that arrived since the batch began and that no
 * earlier action took, so a warp that lands while a click is still running
 * still counts.
 */
let batchFrom = 0;
async function act(actions: ProbeAction[]) {
  const results: unknown[] = [];
  batchFrom = count;
  for (const [i, a] of actions.entries()) {
    try {
      results.push((await step(a)) ?? null);
    } catch (e) {
      throw new Error(`Action ${i + 1} (${Object.keys(a)[0]}): ${(e as Error).message}`);
    }
  }
  return results;
}
async function step(a: ProbeAction): Promise<unknown> {
  const h = hooks!;
  if ('send' in a) return h.send(a.send);
  if ('chat' in a) return h.send({ type: 'chat', text: a.chat } as Command);
  if ('admin' in a) return h.send({ type: 'admin', ...a.admin } as Command);
  if ('key' in a) {
    keyEvent('keydown', a.key);
    await sleep(a.ms ?? 60);
    keyEvent('keyup', a.key);
    return;
  }
  if ('keys' in a) {
    for (const k of a.keys) keyEvent('keydown', k);
    await sleep(a.ms ?? 60);
    for (const k of [...a.keys].reverse()) keyEvent('keyup', k);
    return;
  }
  if ('click' in a) {
    const e = find(a.click, a.index);
    if (!e) throw new Error(`Nothing visible matches "${a.click}"`);
    (e as HTMLElement).click();
    await sleep(50);
    return label(e) || e.id;
  }
  if ('clickAt' in a) return clickAt(a.clickAt.x, a.clickAt.y);
  if ('fill' in a) {
    const e = find(a.fill) as HTMLInputElement | undefined;
    if (!e || !('value' in e)) throw new Error(`No field matches "${a.fill}"`);
    e.focus();
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value')?.set;
    setter?.call(e, a.value);
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  if ('wait' in a) return sleep(Math.min(60000, a.wait));
  if ('until' in a) {
    const check = test(a.until);
    const end = Date.now() + (a.timeout ?? 5000);
    for (;;) {
      const s = state();
      const v = check(s, state);
      if (v) return v;
      if (Date.now() > end) throw new Error(`Still false after ${a.timeout ?? 5000} ms: ${a.until}`);
      await sleep(50);
    }
  }
  if ('message' in a) {
    const early = log.find((e) => e.n > batchFrom && e.type === a.message);
    if (early) {
      batchFrom = early.n;
      return compact(early.msg as Message);
    }
    const m = await waitMessage(a.message, a.timeout);
    batchFrom = count;
    return compact(m);
  }
  if ('walk' in a) {
    // Hold left or right until standing within reach of x.
    const within = a.within ?? 20;
    const end = Date.now() + (a.timeout ?? 10000);
    const me = () => h.scene.probe()?.players.find((p) => p.me);
    let held = '';
    try {
      for (;;) {
        const p = me();
        if (!p) throw new Error('Not in the field');
        const dx = a.walk - p.x;
        if (Math.abs(dx) <= within) return { x: p.x, y: p.y };
        if (Date.now() > end) throw new Error(`Stopped at x=${p.x}, short of ${a.walk}`);
        const want = dx < 0 ? 'ArrowLeft' : 'ArrowRight';
        if (held !== want) {
          if (held) keyEvent('keyup', held);
          keyEvent('keydown', want);
          held = want;
        }
        await sleep(30);
      }
    } finally {
      if (held) keyEvent('keyup', held);
    }
  }
  if ('talk' in a) {
    const npcs = h.game().field?.npcs ?? [];
    const n =
      typeof a.talk === 'number'
        ? npcs.find((x) => x.id === a.talk || x.template === a.talk)
        : npcs.find((x) => x.name.toLowerCase().includes(String(a.talk).toLowerCase()));
    if (!n) throw new Error(`No NPC ${a.talk} here`);
    h.send({ type: 'npc', id: n.id } as Command);
    return { id: n.id, name: n.name };
  }
  if ('eval' in a) return test(a.eval)(state(), state);
  if ('state' in a) return state();
  if ('shot' in a) return shot();
  if ('play' in a) {
    const { account, password, character, channel = 0, map } = a.play;
    const g = h.game();
    if (g.field) return { already: g.field.id };
    h.send({ type: 'login', name: account, password, register: true } as Command);
    let roster = (await waitMessage('roster')) as Extract<Message, { type: 'roster' }>;
    if (!roster.characters.length) {
      h.send({
        type: 'create',
        name: character,
        style: 0,
        choice: [0, 0, 0, 0, 0, 0, 0, 0],
        stats: [4, 13, 4, 4],
      } as Command);
      roster = (await waitMessage('roster')) as Extract<Message, { type: 'roster' }>;
    }
    const c =
      roster.characters.find((x) => x.name.toLowerCase() === character.toLowerCase()) ??
      roster.characters[0];
    if (!c) throw new Error('No character to play');
    h.send({ type: 'enter', channel, id: c.id } as Command);
    let field = (await waitMessage('field')) as MapView;
    if (map && field.id !== map) {
      h.send({ type: 'chat', text: '!map ' + map } as Command);
      field = (await waitMessage('field', 10000, (m) => (m as MapView).id === map)) as MapView;
    }
    return { character: c.name, map: field.id };
  }
  throw new Error('Unknown action ' + JSON.stringify(a));
}
