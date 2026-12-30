// Persist just the physical objects. A running server does not need to
// mount a graphics archive to resolve climbs, strikes and item puzzles.
import type { Props, WzSource } from './archive.ts';
import type { Ladder } from './assets.ts';
import type { ReactorKind, ReactorSpawn } from '../game/reactors.ts';
import { readReactors, readReactorKind } from './reactors.ts';
import { isProps } from './archive.ts';

export interface Mechanics {
  maps: Record<number, { ladders: Ladder[]; reactors: ReactorSpawn[] }>;
  templates: Record<number, ReactorKind>;
}
export function readLadders(list: unknown) {
  const out: Ladder[] = [];
  if (list instanceof Map)
    for (const [k, entry] of list) {
      if (!isProps(entry) || !Number.isInteger(Number(k))) continue;
      const a = Number(entry.get('y1') ?? 0),
        b = Number(entry.get('y2') ?? 0),
        x = Number(entry.get('x') ?? 0);
      if (!Number.isFinite(a + b + x) || a === b) continue;
      out.push({
        id: Number(k),
        x,
        y1: Math.min(a, b),
        y2: Math.max(a, b),
        rope: !Number(entry.get('l')),
      });
    }
  return out;
}
export function collectMechanics(source: WzSource, cache: Mechanics, id: number, img: Props) {
  const ladders = readLadders(img.get('ladderRope'));
  const reactors = readReactors(source, img, cache.templates);
  const carnival = img.get('monsterCarnival');
  if (isProps(carnival))
    for (const k of ['reactorRed', 'reactorBlue']) {
      const n = Number(carnival.get(k) ?? 9980000);
      if (!cache.templates[n]) {
        const kind = readReactorKind(source, 'Reactor/' + String(n).padStart(7, '0') + '.img');
        if (kind) cache.templates[n] = kind;
      }
    }
  if (ladders.length || reactors.length) cache.maps[id] = { ladders, reactors };
}
