// Original puzzle layouts for private rooms without a mechanics cache.
// Installed archive layouts always take precedence over these substitutes.
import { point, type Point } from './data.ts';
import type { Field } from './field.ts';
import type { ReactorAction, ReactorSpawn } from './reactors.ts';

function place(f: Field, spawn: ReactorSpawn) {
  f.reactors.add(spawn, f.oid());
}
function box(f: Field, at: Point, actions: ReactorAction[] = [], template = 0, name?: string, hits = 1) {
  place(f, {
    ...at,
    flip: false,
    layer: 0,
    name,
    kind: {
      path: 'Reactor/' + template + '.img',
      states: [
        ...Array.from({ length: hits }, (_, i) => ({ hit: i + 1, end: false, hitFrames: true })),
        { end: true, hitFrames: false },
      ],
      actions,
    },
  });
}
function prize(item: number, count = 1, chance?: number): ReactorAction {
  return { state: 1, kind: 'item', item, count, chance };
}
function entry(f: Field) {
  return f.ground(point(f.info.Portals.find((p) => p.Label === 'sp')?.Position));
}
function row(f: Field, count: number, build: (at: Point, i: number) => void) {
  const start = entry(f);
  const sites = f.info.Footholds.flatMap(({ Line }) => {
    const a = point(Line.Start),
      b = point(Line.End);
    return b.x - a.x >= 50 && a.y === b.y ? [{ x: Math.round((a.x + b.x) / 2), y: a.y }] : [];
  });
  const distance = (a: Point) => Math.hypot(a.x - start.x, a.y - start.y);
  const nearest = sites.sort((a, b) => distance(a) - distance(b)).slice(0, count);
  for (const [i, at] of nearest.entries()) build(at, i);
}
export function questObjects(f: Field) {
  if (f.reactors.list.size) return;
  const { id } = f;
  if (id === 670010600) {
    for (const portal of f.info.Portals) {
      const key = /^gt0([0-6])PCS$/.exec(portal.Label);
      if (key) box(f, point(portal.Position), [], 0, 'gate0' + key[1], 4);
    }
  } else if (id === 670010750 || id === 670010800) {
    row(f, 12, (at) => box(f, at, [prize(2022180), prize(2022179, 1, id === 670010750 ? 6 : 10)]));
  } else if (id >= 809050000 && id <= 809050015) {
    box(f, entry(f), [], 8091000);
  } else if (id === 922010200 || (id >= 922010501 && id <= 922010506)) {
    const total = id === 922010200 ? 15 : 4;
    row(f, 1, (at) => box(f, at, [prize(4001022, total)]));
  } else if (id === 922010700 || id === 922010900) {
    row(f, id === 922010700 ? 3 : 1, (at) => box(f, at, [], 2201003));
  } else if (id === 910010000) {
    // Supply each seed next to its bed. The party still has to pick it up,
    // plant it on the correct platform and defend the bunny.
    const beds = [
      [4, -690],
      [182, -452],
      [0, -210],
      [-358, -210],
      [-535, -449],
      [-359, -692],
    ] as const;
    for (const [i, [x, y]] of beds.entries()) {
      const item = 4001095 + i;
      box(f, { x: x + 36, y }, [prize(item)]);
      place(f, {
        x,
        y,
        flip: false,
        layer: 0,
        name: 'moonflower' + i,
        kind: {
          path: 'Reactor/0.img',
          actions: [],
          states: [
            {
              hitFrames: false,
              end: false,
              item: { id: item, count: 1, lt: { x: -60, y: -70 }, rb: { x: 60, y: 35 }, next: 1 },
            },
            { hitFrames: false, end: true },
          ],
        },
      });
    }
  }
}
