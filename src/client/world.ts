// The administrator's map is a schematic. It works without artwork, and the
// local test character runs the same Motion as the game without joining it.
import type { Directory, WorldSnapshot, WorldNode } from '../server/world.ts';
import type { Tool } from '../server/worldEdits.ts';
import { Motion, TICKS } from './physics.ts';
interface UI {
  api: <T>(path: string, body?: unknown) => Promise<T>;
  h: <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    props?: Partial<Record<string, string | boolean | ((e: Event) => void)>> | null,
    ...children: (Node | string | number | false | null | undefined)[]
  ) => HTMLElementTagNameMap[K];
  live: (render: () => Promise<void>, seconds: number) => void;
  act: (work: () => Promise<{ text: string }>) => Promise<void>;
  toast: (message: string, error?: boolean) => void;
  openAccount: (id: number) => Promise<void>;
}
const colors = {
  player: '#68f2cb',
  monster: '#ff807c',
  drop: '#fff1a1',
  npc: '#ffba61',
  spawn: '#fa94dd',
  reactor: '#a49bff',
  portal: '#69ceff',
};
const titles = {
  player: 'Players',
  monster: 'Monsters',
  drop: 'Drops',
  npc: 'NPCs',
  spawn: 'Spawns',
  reactor: 'Reactors',
  portal: 'Portals',
};
const tools: Record<Tool['kind'], string> = {
  move: 'Move placement',
  npc: 'Place NPC',
  spawn: 'Monster spawn region',
  portal: 'Connect portal',
  platform: 'Platform or wall',
  ladder: 'Ladder',
  rope: 'Rope',
  safe: 'Safe zone · block monster hits',
  restricted: 'Restricted zone · block damage to monsters',
  music: 'Map music',
  reactor: 'Place reactor',
};
const first = (a: string) => Number(a.split(' · ')[0]);
const nodeKey = (n: WorldNode) => n.kind + ':' + n.id;
type Point = { x: number; y: number };

export async function worldView(view: HTMLElement, { api, h, live, act, toast }: UI) {
  const shell = h('div', { class: 'wm' }, 'Loading world…');
  view.replaceChildren(shell);
  const params = new URLSearchParams(location.hash.split('?')[1]);
  params.delete('catalogue');
  params.delete('arrivals');
  const [d, initial] = await Promise.all([
    api<Directory>('/world?catalogue'),
    api<WorldSnapshot>('/world?' + params),
  ]);
  if (!shell.isConnected) return;
  let state = initial;
  const world = Number(params.get('world') ?? d.channels[0]!.world);
  const channel = Number(params.get('channel') ?? 1);
  const path = (map: number, copy = '', w = world, ch = channel) =>
    new URLSearchParams({ world: String(w), channel: String(ch), map: String(map), copy }).toString();
  const endpoint = '/world?' + path(state.map, state.copy);
  const go = (query: string) => (location.hash = 'world?' + query);
  const names = new Map(d.maps.map((m) => [m.id, m.name]));
  const button = (label: string, run: () => void, cls = 'small') =>
    h('button', { type: 'button', class: 'btn ' + cls, onclick: run }, label);
  const label = (title: string, input: HTMLElement) => h('label', null, h('span', null, title), input);
  const option = (value: string, text: string, selected = false) =>
    h('option', { value, selected }, text);
  const source = h(
    'select',
    { 'aria-label': 'World and channel' },
    ...d.channels.map((c) =>
      option(
        path(state.map, '', c.world, c.channel),
        c.name + ' · Ch ' + c.channel,
        c.world === world && c.channel === channel,
      ),
    ),
  );
  source.onchange = () => go(source.value);
  function catalogue(rows: Directory['maps'], name: string, value: number) {
    const input = h('input', {
      type: 'search',
      list: 'wm-' + name,
      'aria-label': name,
      autocomplete: 'off',
      value: String(value),
    });
    const list = h('datalist', { id: 'wm-' + name });
    const fill = () => {
      const q = input.value.toLowerCase();
      list.replaceChildren(
        ...rows
          .filter((r) => String(r.id).includes(q) || r.name.toLowerCase().includes(q))
          .slice(0, 40)
          .map((r) => option(r.id + ' · ' + r.name, r.name)),
      );
    };
    input.onfocus = () => {
      input.select();
      fill();
    };
    input.oninput = fill;
    return { input, list };
  }
  const search = catalogue(d.maps, 'map', state.map);
  const open = () => {
    const id = first(search.input.value);
    if (!names.has(id) || !search.input.value) return toast('Choose a map from the list.', true);
    go(path(id));
  };
  search.input.onkeydown = (e) => {
    if (e.key === 'Enter') open();
  };
  const busy = h('select', { 'aria-label': 'Occupied maps' });
  busy.onchange = () => {
    if (busy.value) go(busy.value);
  };
  const status = h('span', { class: 'wm-status' });
  const title = h('h2', null, names.get(state.map), ' · ', state.map, state.copy ? ' · Instance' : '');
  const canvas = h('canvas', {
    tabindex: '0',
    'aria-label': 'World map. Click a marker to inspect, drag to pan or place, and scroll to zoom.',
  });
  const side = h('div', { class: 'wm-side' });
  const details = h('div', { class: 'wm-details' });
  const legend = h('div', { class: 'wm-legend' });
  const summary = h('div', { class: 'wm-summary' });
  const list = h('select', { 'aria-label': 'Inspect an entity' });
  const history = h('div', { class: 'wm-history' });
  const active = new Set(Object.keys(colors));
  const edit = button('Edit map', () => editor(), 'blue small');
  edit.disabled = state.readOnly || state.blocked;
  const test = button('Test walk', () => {
    testing = !testing;
    preview = undefined;
    test.textContent = testing ? 'End test' : 'Test walk';
    draw();
    if (testing) canvas.focus();
  });
  const cursor = h('small');
  const note = h('span');
  const mapCard = h(
    'section',
    { class: 'card wm-map' },
    h('header', null, title, status),
    canvas,
    h(
      'div',
      { class: 'wm-toolbar' },
      button('−', () => zoom(0.75)),
      button('Fit', fit),
      button('+', () => zoom(1.35)),
      test,
      edit,
      cursor,
    ),
    legend,
    h('div', { class: 'wm-note' }, note),
  );
  shell.replaceChildren(
    h('div', { class: 'wm-search' }, source, search.input, search.list, button('Open map', open), busy),
    h('div', { class: 'wm-grid' }, mapCard, side),
    history,
  );
  const ctx = canvas.getContext('2d')!;
  let center = { x: 0, y: 0 },
    scale = 1,
    selected = '',
    follow = false,
    testing = false,
    preview: Motion | undefined;
  let draft: Tool | undefined, place: ((start: Point, end: Point) => void) | undefined;
  function fit() {
    const xs = state.lines.flatMap((l) => [l.x, l.x2]),
      ys = state.lines.flatMap((l) => [l.y, l.y2]);
    for (const n of state.nodes) {
      xs.push(n.x);
      ys.push(n.y);
    }
    if (!xs.length) {
      xs.push(0);
      ys.push(0);
    }
    const l = Math.min(...xs),
      r = Math.max(...xs),
      t = Math.min(...ys),
      b = Math.max(...ys);
    center = { x: (l + r) / 2, y: (t + b) / 2 };
    scale = Math.min(
      2,
      (canvas.clientWidth - 60) / Math.max(100, r - l),
      (canvas.clientHeight - 80) / Math.max(100, b - t),
    );
    follow = false;
    draw();
  }
  function zoom(by: number) {
    scale = Math.min(6, Math.max(0.01, scale * by));
    draw();
  }
  function find() {
    return state.nodes.find((n) => nodeKey(n) === selected);
  }
  function locate(e: MouseEvent) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.round(center.x + (e.clientX - rect.left - rect.width / 2) / scale),
      y: Math.round(center.y + (e.clientY - rect.top - rect.height / 2) / scale),
    };
  }
  function draw() {
    const w = canvas.clientWidth,
      height = canvas.clientHeight,
      ratio = Math.min(2, devicePixelRatio);
    if (!w || !height) return;
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(height * ratio);
    }
    const current = find();
    if (follow && current) center = { x: current.x, y: current.y };
    const X = (x: number) => (x - center.x) * scale + w / 2,
      Y = (y: number) => (y - center.y) * scale + height / 2;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, height);
    const line = (x: number, y: number, x2: number, y2: number, color: string, width = 2) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(X(x), Y(y));
      ctx.lineTo(X(x2), Y(y2));
      ctx.stroke();
    };
    const circle = (x: number, y: number, r: number, color: string, outline = false) => {
      ctx.beginPath();
      ctx.arc(X(x), Y(y), r, 0, 2 * Math.PI);
      if (outline) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.stroke();
      } else {
        ctx.fillStyle = color;
        ctx.fill();
      }
    };
    const zone = (x: number, y: number, x2: number, y2: number, color: string) => {
      ctx.fillStyle = color + '30';
      ctx.fillRect(X(x), Y(y), (x2 - x) * scale, (y2 - y) * scale);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.strokeRect(X(x), Y(y), (x2 - x) * scale, (y2 - y) * scale);
    };
    for (const z of state.zones) zone(z.x, z.y, z.x2, z.y2, z.kind === 'safe' ? '#4cdfad' : '#ef7a77');
    for (const l of state.lines) line(l.x, l.y, l.x2, l.y2, '#8ea8c8');
    for (const l of state.walls) line(l.x, l.y1, l.x, l.y2, '#7890ab');
    for (const l of state.ladders)
      line(l.x, l.y1, l.x, l.y2, l.rope ? '#e1bba1' : '#e1dba1', l.rope ? 1 : 3);
    ctx.font = 'bold 12px Nunito, sans-serif';
    for (const n of state.nodes) {
      if (!active.has(n.kind)) continue;
      const radius = n.kind === 'spawn' ? 7 : n.kind === 'player' ? 6 : 5;
      circle(n.x, n.y, radius, colors[n.kind], n.kind === 'spawn' || n.kind === 'portal');
      if (n === current || n.kind === 'player') {
        if (n === current) {
          circle(n.x, n.y, 11, 'white', true);
          if (n.kind === 'npc') circle(n.x, n.y, 1000 * scale, '#ffba6180', true);
        }
        ctx.fillStyle = 'white';
        ctx.fillText(n.title, X(n.x) + 9, Y(n.y) - 9);
      }
    }
    const t = draft;
    if (t && 'x' in t) {
      const { x, y } = t,
        c = '#fff';
      ctx.setLineDash([5, 3]);
      if (t.kind === 'safe' || t.kind === 'restricted') zone(x, y, t.x2, t.y2, c);
      else if (t.kind === 'platform') line(x, y, t.x2, t.y2, c, 4);
      else if (t.kind === 'ladder' || t.kind === 'rope') line(x, y, x, t.y2, c, 4);
      else if (t.kind === 'spawn') {
        for (let i = 0; i < Math.min(20, t.count); i++)
          circle(x + (i * t.width) / Math.max(1, t.count - 1), y, 9, c, true);
      } else circle(x, y, 10, c, true);
      ctx.setLineDash([]);
    }
    if (preview) {
      circle(preview.x, preview.y - 10, 7, '#fff');
      line(preview.x, preview.y, preview.x, preview.y - 6, 'white', 3);
    }
    note.textContent = testing
      ? 'Click to place the test character. Use arrows to move and Space to jump. No live player is affected.'
      : place
        ? 'Click or drag to position the white preview. Publishing changes only this channel.'
        : 'Click a marker to inspect it. Drag to pan and scroll to zoom.';
  }
  let drag: { start: Point; cx: number; cy: number; origin: Point } | undefined;
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    const start = locate(e);
    if (testing) {
      const lines = [...state.lines],
        ladders = [...state.ladders],
        walls = [...state.walls];
      const t = draft;
      if (t?.kind === 'platform') {
        if (t.x === t.x2) walls.push({ x: t.x, y1: Math.min(t.y, t.y2), y2: Math.max(t.y, t.y2) });
        else lines.push({ ...t, id: -1 });
      }
      if (t?.kind === 'rope' || t?.kind === 'ladder')
        ladders.push({ id: -1, x: t.x, y1: t.y, y2: t.y2, rope: t.kind === 'rope' });
      if (!preview) requestAnimationFrame(animate);
      preview = new Motion(lines, start, ladders, walls);
      canvas.focus();
      draw();
      return;
    }
    drag = { start, cx: e.clientX, cy: e.clientY, origin: center };
    if (place) place(start, start);
  };
  canvas.onpointermove = (e) => {
    const p = locate(e);
    cursor.textContent = p.x + ', ' + p.y;
    if (!drag) return;
    if (place) return place(drag.start, p);
    follow = false;
    center = {
      x: drag.origin.x + (drag.cx - e.clientX) / scale,
      y: drag.origin.y + (drag.cy - e.clientY) / scale,
    };
    draw();
  };
  canvas.onpointerup = (e) => {
    if (drag && !place && Math.hypot(drag.cx - e.clientX, drag.cy - e.clientY) < 5) {
      const { x, y } = locate(e);
      let distance = 13;
      selected = '';
      for (const n of state.nodes) {
        const d = Math.hypot(n.x - x, n.y - y) * scale;
        if (active.has(n.kind) && d < distance) {
          distance = d;
          selected = nodeKey(n);
        }
      }
      list.value = selected;
      inspect();
      draw();
    }
    drag = undefined;
  };
  canvas.onlostpointercapture = () => {
    drag = undefined;
  };
  canvas.onwheel = (e) => {
    e.preventDefault();
    zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15);
  };
  canvas.onkeydown = (e) => {
    if (!preview || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code))
      return;
    e.preventDefault();
    if (e.code === 'Space' && !e.repeat) preview.jump(preview.vdir === 1);
    if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') preview.dir = e.code === 'ArrowLeft' ? -1 : 1;
    if (e.code === 'ArrowUp' || e.code === 'ArrowDown') preview.vdir = e.code === 'ArrowUp' ? -1 : 1;
  };
  canvas.onkeyup = (e) => {
    if (!preview) return;
    if (['ArrowLeft', 'ArrowRight'].includes(e.code)) preview.dir = 0;
    if (['ArrowUp', 'ArrowDown'].includes(e.code)) preview.vdir = 0;
  };
  canvas.onblur = () => {
    if (preview) preview.dir = preview.vdir = 0;
  };
  let last = 0;
  function animate(now: number) {
    if (!shell.isConnected || !preview) return;
    if (preview && now - last >= 1000 / TICKS) {
      preview.step(Math.min(0.05, (now - last) / 1000));
      last = now;
      draw();
    }
    requestAnimationFrame(animate);
  }
  function inspect() {
    const n = find();
    if (!n)
      return details.replaceChildren(
        h(
          'p',
          { class: 'muted' },
          selected
            ? 'This entity left the map.'
            : 'Select a marker or choose an entity to see its details.',
        ),
      );
    const track = button(follow ? 'Stop following' : 'Follow', () => {
      follow = !follow;
      draw();
      inspect();
    });
    details.replaceChildren(
      h('strong', null, n.title),
      h('p', null, n.detail),
      h('small', null, `Object ${n.id} · ${Math.round(n.x)}, ${Math.round(n.y)}`),
      track,
    );
    if (n.kind === 'player')
      details.append(h('a', { class: 'btn small', href: '#inspect/player/' + n.id }, 'Inspect player'));
    if (n.target !== undefined) details.append(button('Destination', () => go(path(n.target!))));
    if (!state.readOnly && !state.blocked && n.kind === 'npc')
      details.append(button('Place another', () => editor(n.template)));
    if (!state.readOnly && !state.blocked && n.index !== undefined)
      details.append(button('Move', () => editor(undefined, n)));
  }
  list.onchange = () => {
    selected = list.value;
    follow = false;
    inspect();
    draw();
  };
  function browse() {
    draft = place = undefined;
    side.replaceChildren(h('h3', null, 'Field inspector'), summary, list, details);
    inspect();
    draw();
  }
  for (const key of Object.keys(colors) as WorldNode['kind'][]) {
    const box = h('input', { type: 'checkbox', checked: true });
    box.onchange = () => {
      if (box.checked) active.add(key);
      else active.delete(key);
      draw();
    };
    const dot = h('i');
    dot.style.background = colors[key];
    legend.append(h('label', null, box, dot, titles[key]));
  }
  let changing = false;
  async function publish(data: object, revision: string) {
    if (changing) return;
    changing = true;
    try {
      await act(async () => {
        const response = await api<{ text: string }>(endpoint, { ...data, revision });
        if (shell.isConnected) {
          browse();
          await refresh();
        }
        return response;
      });
    } finally {
      changing = false;
    }
  }
  function editor(npc?: number, moving?: WorldNode) {
    const revision = state.revision;
    selected = '';
    follow = false;
    testing = false;
    preview = undefined;
    test.textContent = 'Test walk';
    const kind = h(
      'select',
      { 'aria-label': 'Tool' },
      ...Object.entries(tools)
        .filter(([k]) => (moving ? k === 'move' : k !== 'move' && (k !== 'reactor' || d.reactors)))
        .map(([k, v]) => option(k, v)),
    );
    const form = h('form', { class: 'wm-form' });
    const options = h('div', { class: 'wm-options' });
    const scope = h(
      'select',
      { 'aria-label': 'Scope' },
      option('temporary', 'Temporary · until restart'),
      option('scheduled', 'Scheduled · date range'),
      option('permanent', 'Permanent · saved'),
    );
    const start = h('input', { type: 'datetime-local' }),
      end = h('input', { type: 'datetime-local' });
    const schedule = h(
      'div',
      { hidden: true },
      label('Starts · local time', start),
      label('Ends · local time', end),
    );
    const reason = h('input', { required: true, maxlength: '100', placeholder: 'Why this change?' });
    const submit = h('button', { class: 'btn blue', type: 'submit' }, 'Review change');
    const review = h('p', { hidden: true, class: 'wm-review' });
    function reset() {
      review.hidden = true;
      submit.textContent = 'Review change';
    }
    form.oninput = reset;
    scope.onchange = () => {
      start.required = end.required = !(schedule.hidden = scope.value !== 'scheduled');
      reset();
    };
    form.append(
      h('div', { class: 'wm-head' }, h('h3', null, 'Edit map'), button('Cancel', browse)),
      kind,
      options,
      label('Scope', scope),
      schedule,
      label('Reason', reason),
      review,
      submit,
    );
    side.replaceChildren(form);
    function configure() {
      reset();
      place = undefined;
      options.replaceChildren();
      const k = kind.value as Tool['kind'];
      const initial = moving ?? state.nodes.find((n) => n.kind === 'portal') ?? center;
      const number = (title: string, value: number, min = -32768, max = 32767) => {
        const input = h('input', {
          required: true,
          type: 'number',
          value: String(Math.round(value)),
          min: String(min),
          max: String(max),
        });
        options.append(label(title, input));
        return input;
      };
      const x = number('X', initial.x),
        y = number('Y', initial.y);
      const wide = (l: HTMLElement) => {
        l.className = 'wm-wide';
        options.append(l);
      };
      const flip = h('input', { type: 'checkbox' });
      const tracks = h(
        'select',
        null,
        ...d.tracks.map((track) => option(track, track, track === state.track)),
      );
      const template =
        k === 'npc'
          ? catalogue(d.npcs, 'NPC', npc ?? 9900000)
          : k === 'spawn'
            ? catalogue(d.mobs, 'monster', 100100)
            : catalogue(d.maps, 'destination', state.map);
      const target = h('input', { value: 'sp', maxlength: '64', required: true, list: 'wm-target' });
      const arrivals = h('datalist', { id: 'wm-target' });
      if (k === 'npc' || k === 'spawn' || k === 'portal') {
        template.input.required = true;
        wide(
          label(
            k === 'portal'
              ? 'Destination map'
              : k === 'npc'
                ? 'NPC · ID or name'
                : 'Monster · ID or name',
            template.input,
          ),
        );
        options.append(template.list);
      }
      if (k === 'portal') {
        wide(label('Arrival portal', target));
        options.append(arrivals);
        const load = async () => {
          const map = first(template.input.value);
          if (!names.has(map)) return;
          const { labels } = await api<{ labels: string[] }>('/world?arrivals&map=' + map);
          if (first(template.input.value) !== map) return;
          arrivals.replaceChildren(...labels.map((l) => option(l, l)));
          target.value = labels.includes('sp') ? 'sp' : (labels[0] ?? '');
          update();
        };
        template.input.onchange = () => void load().catch((e) => toast(e.message, true));
        void load().catch((e) => toast(e.message, true));
      }
      if (k === 'music') {
        options.replaceChildren();
        wide(label('Track', tracks));
      }
      const reactor = k === 'reactor' ? number('Reactor ID', 0, 0, 999999999) : undefined;
      if (k === 'npc' || k === 'reactor') wide(h('label', null, flip, ' Face left'));
      const area = k === 'safe' || k === 'restricted';
      const x2 = area || k === 'platform' ? number('End X', initial.x + 150) : undefined;
      const y2 =
        area || k === 'platform' || k === 'rope' || k === 'ladder'
          ? number('End Y', initial.y + (k === 'platform' ? 0 : 100))
          : undefined;
      const count = k === 'spawn' ? number('Count', 1, 1, 20) : undefined;
      const width = k === 'spawn' ? number('Spread', 0, 0, 3000) : undefined;
      const seconds = k === 'spawn' ? number('Respawn · s', 7, 1, 86400) : undefined;
      function update() {
        reset();
        const at = { x: +x.value, y: +y.value },
          id = first(template.input.value);
        switch (k) {
          case 'move':
            if (moving)
              draft = {
                kind: k,
                ...at,
                source: moving.kind === 'npc' ? 'npc' : 'spawn',
                index: moving.index!,
                id: moving.template!,
                fromX: moving.x,
                fromY: moving.y,
              };
            break;
          case 'music':
            draft = { kind: k, track: tracks.value };
            break;
          case 'npc':
            draft = { kind: k, ...at, id, flip: flip.checked };
            break;
          case 'spawn':
            draft = {
              kind: k,
              ...at,
              id,
              width: +width!.value,
              count: +count!.value,
              seconds: +seconds!.value,
            };
            break;
          case 'reactor':
            draft = { kind: k, ...at, id: +reactor!.value, flip: flip.checked };
            break;
          case 'portal':
            draft = { kind: k, ...at, id, target: target.value };
            break;
          case 'platform':
          case 'safe':
          case 'restricted':
            draft = { kind: k, ...at, x2: +x2!.value, y2: +y2!.value };
            break;
          case 'ladder':
          case 'rope':
            draft = { kind: k, ...at, y2: +y2!.value };
            break;
        }
        draw();
      }
      if (k !== 'music')
        place = (a, b) => {
          x.value = String(x2 || width ? Math.min(a.x, b.x) : b.x);
          y.value = String(
            area || k === 'rope' || k === 'ladder'
              ? Math.min(a.y, b.y)
              : k === 'platform'
                ? a.x <= b.x
                  ? a.y
                  : b.y
                : b.y,
          );
          if (x2) x2.value = String(Math.max(a.x, b.x));
          if (y2) y2.value = String(k === 'platform' ? (a.x <= b.x ? b.y : a.y) : Math.max(a.y, b.y));
          if (width) width.value = String(Math.abs(b.x - a.x));
          update();
        };
      options.oninput = update;
      update();
    }
    kind.onchange = configure;
    configure();
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!draft) return;
      if (state.revision !== revision)
        return toast('The map changed. Reopen the editor and review it again.', true);
      if (review.hidden) {
        review.hidden = false;
        review.textContent = `${tools[draft.kind]} on ${source.selectedOptions[0]!.text}, map ${state.map}. ${scope.selectedOptions[0]!.text}.`;
        submit.textContent = 'Confirm publication';
        return;
      }
      const timing =
        scope.value === 'scheduled'
          ? {
              scope: scope.value,
              start: new Date(start.value).getTime(),
              end: new Date(end.value).getTime(),
            }
          : { scope: scope.value };
      void publish({ action: 'add', tool: draft, reason: reason.value, timing }, revision);
    };
  }
  let previousFields = '',
    previousNodes = '',
    previousRevision: string | undefined;
  function render() {
    const { nodes, fields, revision } = state;
    const count = (kind: WorldNode['kind']) => nodes.filter((n) => n.kind === kind).length;
    status.textContent =
      (state.readOnly ? 'Read only' : state.loaded ? 'Live' : 'Dormant') +
      ' · ' +
      new Date(state.now).toLocaleTimeString();
    const fieldKey = JSON.stringify(fields);
    if (fieldKey !== previousFields) {
      previousFields = fieldKey;
      busy.replaceChildren(
        option('', `Occupied maps (${fields.length})`),
        ...fields.map((f) =>
          option(
            path(f.id, f.copy),
            `${names.get(f.id)}${f.copy ? ' · Private' : ''} · ${f.players} online`,
          ),
        ),
      );
    }
    const nodeList = nodes.map((n) => nodeKey(n) + n.title).join('|');
    if (nodeList !== previousNodes) {
      previousNodes = nodeList;
      list.replaceChildren(
        option('', 'Choose an entity…'),
        ...nodes.map((n) => option(nodeKey(n), titles[n.kind] + ' · ' + n.title)),
      );
      list.value = selected;
    }
    summary.replaceChildren(
      h('strong', null, `${count('player')} players · ${count('monster')} monsters`),
      h('p', null, `${count('npc')} NPCs · ${count('spawn')} spawns · ${count('drop')} drops`),
      h('p', null, state.track || 'No music'),
      h('b', null, state.event),
    );
    if (previousRevision !== revision) {
      previousRevision = revision;
      history.replaceChildren(
        h(
          'h3',
          null,
          state.blocked
            ? 'Saved edits unreadable. Check server logs.'
            : 'Published changes · ' + state.edits.length,
        ),
        h(
          'small',
          null,
          'Reversing a layer removes its effects from this public channel. Rewards already collected are kept.',
        ),
      );
      for (const l of state.edits.slice().reverse()) {
        const t = l.tool,
          timing = l.timing;
        const spec = Object.entries(t)
          .filter(([k]) => k !== 'kind')
          .map(([k, v]) => k + ' ' + v)
          .join(' · ');
        const date = (time: number) => new Date(time).toLocaleString();
        const scope =
          timing.scope === 'scheduled' ? date(timing.start) + ' – ' + date(timing.end) : timing.scope;
        const undo = button('Reverse', () => {
          const why = prompt('Why reverse this change?');
          if (why?.trim()) void publish({ action: 'undo', id: l.id, reason: why }, revision);
        });
        history.append(
          h(
            'div',
            null,
            h(
              'div',
              null,
              h(
                'strong',
                null,
                tools[t.kind] + ' · ' + scope + (l.warning ? ' · Disabled — ' + l.warning : ''),
              ),
              h('small', null, spec),
              h('small', null, l.actor + ' · ' + date(l.created) + ' · ' + l.reason),
            ),
            undo,
          ),
        );
      }
    }
    inspect();
    draw();
  }
  let request = 0;
  async function refresh() {
    const seq = ++request;
    try {
      const fresh = await api<WorldSnapshot>(endpoint);
      if (seq !== request || !shell.isConnected) return;
      state = fresh;
      render();
    } catch (e) {
      status.textContent = 'Stale · ' + (e as Error).message;
      throw e;
    }
  }
  browse();
  fit();
  render();
  live(refresh, 2);
}
