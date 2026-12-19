// Read reactors from the client archive. A v40 map places a reactor as a layer
// object whose oS is "Reactor"; its l0/l1/l2 name an entry in Reactor/Reactor.img
// holding the states, what moves between them and what happens at the end.
import { isProps, type WzSource, type Props, type Value } from './archive.ts';
import type { ReactorAction, ReactorKind, ReactorSpawn, ReactorState } from '../game/reactors.ts';

const num = (p: Props | undefined, k: string, fallback = 0) => {
  const v = p?.get(k);
  return typeof v === 'number'
    ? v
    : typeof v === 'string' && v.trim()
      ? Number(v) || fallback
      : fallback;
};
const str = (p: Props | undefined, k: string) => {
  const v = p?.get(k);
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
};
const node = (v: Value | undefined) => (isProps(v) ? v : undefined);
const numbered = (p: Props) =>
  [...p.keys()].filter((k) => /^\d+$/.test(k)).sort((a, b) => Number(a) - Number(b));
const vector = (v: Value | undefined) =>
  v && typeof v === 'object' && 'x' in v && 'y' in v
    ? { x: Number(v.x), y: Number(v.y) }
    : { x: 0, y: 0 };

/** One reactor entry, with links followed. Undefined when the path is not a reactor. */
export function readReactorKind(archive: WzSource, path: string): ReactorKind | undefined {
  const root = archive.find(path);
  const entry = root && node(root.value);
  if (!root || !entry) return;
  const states: ReactorState[] = [];
  for (const k of numbered(entry)) {
    const s = node(archive.find(`${root.path}/${k}`)?.value);
    if (!s) continue;
    const state: ReactorState = { end: num(s, 'end') === 1, hitFrames: !!node(s.get('hit')) };
    for (const e of [...(node(s.get('event'))?.values() ?? [])].map(node)) {
      if (!e) continue;
      const type = num(e, 'type'),
        next = num(e, 'state');
      if (type === 100)
        state.item = {
          id: num(e, '0'),
          count: Math.max(1, num(e, '1', 1)),
          lt: vector(e.get('lt')),
          rb: vector(e.get('rb')),
          next,
        };
      else if (state.hit === undefined) state.hit = next;
    }
    states[Number(k)] = state;
  }
  const actions: ReactorAction[] = [];
  const list = node(archive.find(`${root.path}/action`)?.value);
  for (const k of list ? numbered(list) : []) {
    const a = node(list!.get(k));
    if (!a) continue;
    const at = num(a, 'state');
    switch (num(a, 'type', -1)) {
      case 0:
        actions.push({ state: at, kind: 'warp', map: num(a, '0') });
        break;
      case 1: {
        const x = a.get('4'),
          y = a.get('5');
        actions.push({
          state: at,
          kind: 'mob',
          mob: num(a, '0'),
          count: Math.max(1, num(a, '2', 1)),
          at: typeof x === 'number' && typeof y === 'number' ? { x, y } : undefined,
        });
        break;
      }
      case 2:
        actions.push(
          num(a, '0') === 1
            ? { state: at, kind: 'meso', amount: num(a, '1') }
            : { state: at, kind: 'item', item: num(a, '1'), count: Math.max(1, num(a, '2', 1)) },
        );
        break;
      case 3:
        actions.push({ state: at, kind: 'portal', portal: str(a, 'pn'), open: num(a, '0') === 1 });
        break;
    }
  }
  return { path: root.path, states, actions };
}

/** The reactors a map places, in layer order. */
export function readReactors(archive: WzSource, map: Props): ReactorSpawn[] {
  const out: ReactorSpawn[] = [];
  for (let layer = 0; layer < 8; layer++) {
    const objects = node(node(map.get(String(layer)))?.get('obj'));
    for (const k of objects ? numbered(objects) : []) {
      const o = node(objects!.get(k));
      if (!o || str(o, 'oS') !== 'Reactor') continue;
      const path = `Reactor/Reactor.img/${str(o, 'l0')}/${str(o, 'l1')}/${str(o, 'l2')}`;
      const kind = readReactorKind(archive, path);
      if (kind?.states.length)
        out.push({ kind, x: num(o, 'x'), y: num(o, 'y'), flip: num(o, 'f') === 1, layer });
    }
  }
  return out;
}
