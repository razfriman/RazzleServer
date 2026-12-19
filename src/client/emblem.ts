// Guild emblems, drawn from vector shapes so they stay sharp at any size: a
// background shape in one colour with a mark on it in another. The same paths
// draw the emblem in windows (as SVG) and beside names on the field (as Path2D).
import type { EmblemView } from '../browser/messages.ts';

/** Background shapes, in a 24 by 24 box. */
export const shapes = [
  ['Shield', 'M12 1.6 21 4.6V11c0 5.6-3.8 9.6-9 11.5C6.8 20.6 3 16.6 3 11V4.6Z'],
  ['Round', 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0Z'],
  ['Diamond', 'M12 1.4 22.6 12 12 22.6 1.4 12Z'],
  ['Hexagon', 'M12 1.5 21.1 6.75v10.5L12 22.5 2.9 17.25V6.75Z'],
  [
    'Square',
    'M5.5 2h13A3.5 3.5 0 0 1 22 5.5v13a3.5 3.5 0 0 1-3.5 3.5h-13A3.5 3.5 0 0 1 2 18.5v-13A3.5 3.5 0 0 1 5.5 2Z',
  ],
  ['Banner', 'M4 2h16v19.5l-8-4.4-8 4.4Z'],
] as const;
/** Marks, centred in the same box. */
export const marks = [
  ['Star', 'm12 5.6 1.9 3.9 4.3.6-3.1 3 .7 4.3-3.8-2-3.8 2 .7-4.3-3.1-3 4.3-.6Z'],
  [
    'Heart',
    'M12 18.2 10.9 17.2C7.6 14.3 5.6 12.5 5.6 10.1 5.6 8.2 7.1 6.7 9 6.7c1.1 0 2.2.5 3 1.4.8-.9 1.9-1.4 3-1.4 1.9 0 3.4 1.5 3.4 3.4 0 2.4-2 4.2-5.3 7.1Z',
  ],
  [
    'Leaf',
    'm12 4.8 1.3 2.8 2.6-1.1-.6 2.9 2.9-.4-1.7 2.5 2 1.5-3.1.7.4 1.9-2.8-1L12 17l-1-2.4-2.8 1 .4-1.9-3.1-.7 2-1.5-1.7-2.5 2.9.4-.6-2.9 2.6 1.1ZM11.5 16.4h1v3h-1Z',
  ],
  ['Crown', 'M6.2 16.4h11.6l1.1-7.9-3.8 3L12 6.8l-3.1 4.7-3.8-3ZM6.2 17.6h11.6v1.6H6.2Z'],
  [
    'Sword',
    'm16 5.4 2.6-.5-.5 2.6-6.4 6.4 1.1 1.1-1.2 1.2-1.1-1.1-1.7 1.7 1 1-1 1-2.8-2.8 1-1 1 1 1.7-1.7-1.1-1.1 1.2-1.2 1.1 1.1Z',
  ],
  ['Moon', 'M14.6 5.6a6.6 6.6 0 1 0 3.6 11.2 5.6 5.6 0 1 1-3.6-11.2Z'],
  [
    'Sun',
    'M8.8 12a3.2 3.2 0 1 0 6.4 0 3.2 3.2 0 1 0-6.4 0ZM11.3 4.6h1.4v2.6h-1.4ZM11.3 16.8h1.4v2.6h-1.4ZM4.6 11.3h2.6v1.4H4.6ZM16.8 11.3h2.6v1.4h-2.6ZM6.3 7.3l1-1 1.8 1.8-1 1ZM14.9 15.9l1-1 1.8 1.8-1 1ZM7.3 17.7l-1-1 1.8-1.8 1 1ZM15.9 9.1l-1-1 1.8-1.8 1 1Z',
  ],
  ['Bolt', 'M13.6 4.4 7.4 13.2h4.1l-1.2 6.4 6.4-9.2h-4.1Z'],
  [
    'Mushroom',
    'M5.6 12.3C5.6 8.7 8.5 6 12 6s6.4 2.7 6.4 6.3c0 .5-.4.9-.9.9h-11c-.5 0-.9-.4-.9-.9ZM9.8 14.1h4.4l.6 4.2c.1.7-.4 1.2-1.1 1.2h-3.4c-.7 0-1.2-.5-1.1-1.2Z',
  ],
  [
    'Wings',
    'M11.4 15.4C9.6 13.6 7 13 4.4 13.5 5.6 12.6 6.2 11.6 6.5 10.4 5.4 10.1 4.6 9.3 4.1 8.2 7 7.5 10 8.6 11.4 11ZM12.6 15.4c1.8-1.8 4.4-2.4 7-1.9-1.2-.9-1.8-1.9-2.1-3.1 1.1-.3 1.9-1.1 2.4-2.2-2.9-.7-5.9.4-7.3 2.8Z',
  ],
  [
    'Paw',
    'M12 12.6c2.4 0 4.2 2 4.2 3.8 0 1.3-1 2-2.1 2-.9 0-1.3-.4-2.1-.4s-1.2.4-2.1.4c-1.1 0-2.1-.7-2.1-2 0-1.8 1.8-3.8 4.2-3.8ZM6.2 10.8a1.6 2 0 1 0 3.2 0 1.6 2 0 1 0-3.2 0ZM14.6 10.8a1.6 2 0 1 0 3.2 0 1.6 2 0 1 0-3.2 0ZM8.8 7.6a1.6 2 0 1 0 3.2 0 1.6 2 0 1 0-3.2 0ZM12 7.6a1.6 2 0 1 0 3.2 0 1.6 2 0 1 0-3.2 0Z',
  ],
  ['Cross', 'M10.4 5.6h3.2v4.8h4.8v3.2h-4.8v4.8h-3.2v-4.8H5.6v-3.2h4.8Z'],
  ['Gem', 'M8.4 6.4h7.2l3.2 3.8L12 18.8 5.2 10.2ZM8.9 10.2h6.2L12 16.1Z'],
  [
    'Flame',
    'M12.4 4.8c.7 2.8 4.1 4.2 4.1 8a4.5 4.5 0 0 1-9 0c0-1.9 1-3.1 2.1-4.1.1 1.3.7 2.2 1.6 2.7-.4-2.3.1-4.5 1.2-6.6Z',
  ],
  ['Frost', 'M11.3 4.8h1.4v14.4h-1.4ZM5.6 8.2l.7-1.2 12.1 7-.7 1.2ZM6.3 17l-.7-1.2 12.1-7 .7 1.2Z'],
  ['Note', 'M15.2 5v8.9a2.5 2.5 0 1 1-1.5-2.3V8.3l-4 1v6.6a2.5 2.5 0 1 1-1.5-2.3V7.6Z'],
] as const;
/** Colours offered in the designer; any #rrggbb is valid. */
export const palette = [
  '#c0392b',
  '#e67e22',
  '#f1c40f',
  '#27ae60',
  '#16a085',
  '#2980b9',
  '#3b4cca',
  '#8e44ad',
  '#d35490',
  '#7f5539',
  '#ecf0f1',
  '#2c3e50',
];

/** A darker shade of a #rrggbb colour, for outlines. */
function shade(hex: string, by = 0.55) {
  const n = Number.parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.round(v * by);
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}
const shapeOf = (e: EmblemView) => shapes[e.shape]?.[1] ?? shapes[0][1];
const markOf = (e: EmblemView) => marks[e.mark]?.[1] ?? marks[0][1];

const svgNs = 'http://www.w3.org/2000/svg';
/** The emblem as an SVG element, for windows. */
export function emblemSvg(e: EmblemView, size = 32, title = 'Guild emblem') {
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.style.width = svg.style.height = size + 'px';
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', title);
  svg.classList.add('emblem');
  const id = 'eg' + Math.random().toString(36).slice(2, 8);
  const defs = document.createElementNS(svgNs, 'defs');
  const grad = document.createElementNS(svgNs, 'linearGradient');
  grad.id = id;
  grad.setAttribute('x1', '0');
  grad.setAttribute('y1', '0');
  grad.setAttribute('x2', '0');
  grad.setAttribute('y2', '1');
  for (const [offset, colour, opacity] of [
    ['0', '#fff', '0.45'],
    ['0.5', '#fff', '0'],
  ] as const) {
    const stop = document.createElementNS(svgNs, 'stop');
    stop.setAttribute('offset', offset);
    stop.setAttribute('stop-color', colour);
    stop.setAttribute('stop-opacity', opacity);
    grad.append(stop);
  }
  defs.append(grad);
  const path = (d: string, fill: string, stroke: string, width: number) => {
    const p = document.createElementNS(svgNs, 'path');
    p.setAttribute('d', d);
    p.setAttribute('fill', fill);
    if (width) {
      p.setAttribute('stroke', stroke);
      p.setAttribute('stroke-width', String(width));
      p.setAttribute('stroke-linejoin', 'round');
    }
    return p;
  };
  svg.append(
    defs,
    path(shapeOf(e), e.back, shade(e.back), 1.2),
    path(shapeOf(e), `url(#${id})`, '', 0),
    path(markOf(e), e.color, shade(e.color, 0.4), 0.6),
  );
  return svg;
}

const paths = new Map<string, Path2D>();
const path2d = (d: string) => {
  let p = paths.get(d);
  if (!p) paths.set(d, (p = new Path2D(d)));
  return p;
};
/** Draw the emblem on a canvas with its top-left corner at x, y. */
export function drawEmblem(
  c: CanvasRenderingContext2D,
  e: EmblemView,
  x: number,
  y: number,
  size: number,
) {
  c.save();
  c.translate(x, y);
  c.scale(size / 24, size / 24);
  c.lineJoin = 'round';
  const back = path2d(shapeOf(e));
  c.fillStyle = e.back;
  c.fill(back);
  const shine = c.createLinearGradient(0, 0, 0, 24);
  shine.addColorStop(0, '#ffffff73');
  shine.addColorStop(0.5, '#ffffff00');
  c.fillStyle = shine;
  c.fill(back);
  c.lineWidth = 1.4;
  c.strokeStyle = shade(e.back);
  c.stroke(back);
  const mark = path2d(markOf(e));
  c.lineWidth = 0.7;
  c.strokeStyle = shade(e.color, 0.4);
  c.stroke(mark);
  c.fillStyle = e.color;
  c.fill(mark);
  c.restore();
}
