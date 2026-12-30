// Reads must not instantiate sleeping fields or wake their AI.
import { randomUUID } from 'node:crypto';
import type { Runtime } from './runtime.ts';
import { point } from '../game/data.ts';
import { scriptedDestinations } from '../game/portals.ts';
import { privateMap } from '../game/instance.ts';
import { terrain, walls } from '../game/terrain.ts';
import type { Channel, Field } from '../game/field.ts';
import type { Refuse } from './worldEdits.ts';

const copies = new WeakMap<Field, string>();
function copyId(field: Field) {
  let id = copies.get(field);
  if (!id) copies.set(field, (id = randomUUID()));
  return id;
}
function directory(runtime: Runtime) {
  const d = runtime.data;
  const list = (ids: Iterable<number>, names: Record<number, string>) =>
    Array.from(ids, (id) => ({ id, name: names[id] ?? '#' + id }));
  return {
    channels: runtime.channels.map((ch) => ({
      world: ch.world.Id,
      name: ch.world.Name,
      channel: ch.index + 1,
    })),
    maps: list(d.maps.keys(), d.names.Maps),
    mobs: list(d.mobs.keys(), d.names.Mobs),
    npcs: list(d.npcs.keys(), d.names.Npcs),
    tracks: [...new Set([...d.maps.values()].flatMap((m) => (m.Bgm ? [m.Bgm] : [])))].sort(),
    reactors: !!runtime.client || !!Object.keys(d.mechanics?.templates ?? {}).length,
  };
}
export type Directory = ReturnType<typeof directory>;
function fields(channel: Channel) {
  return [...channel.awake]
    .map((f) => ({
      id: f.id,
      copy: channel.fields.get(f.id) === f ? '' : copyId(f),
      players: f.players.size,
      mobs: f.mobs.size,
    }))
    .sort((a, b) => b.players - a.players);
}
function snapshot(runtime: Runtime, ch: Channel, map: number, copy: string, refuse: Refuse) {
  const { data } = ch;
  const f = copy
    ? [...ch.awake].find((f) => f.id === map && copies.get(f) === copy)
    : ch.fields.get(map);
  if (copy && !f) return refuse(404, 'This instance has ended.');
  const base = data.maps.get(map)!;
  const info = f?.info ?? ch.overrides.get(map) ?? data.maps.get(map)!;
  const now = ch.now();
  const countdown = (time: number) =>
    Number.isFinite(time) ? Math.max(0, Math.ceil((time - now) / 1000)) + 's' : 'paused';
  const name = (s: string | undefined, id: number) => (s ?? 'Unknown') + ' · ' + id;
  const labels = new Map(Array.from(f?.players.values() ?? [], (p) => [p.c.id, p.c.name]));
  const nodes: WorldNode[] = [];
  for (const p of f?.players.values() ?? [])
    nodes.push({
      kind: 'player',
      id: p.c.id,
      ...p.body.position,
      title: p.c.name,
      detail: `Lv ${p.c.level} · HP ${p.c.hp}/${p.c.maxHp} · ${p.busy ? 'Interacting' : 'Free'}`,
    });
  for (const m of f?.mobs.values() ?? [])
    nodes.push({
      kind: 'monster',
      id: m.oid,
      ...m.position,
      title: name(data.names.Mobs[m.spawn.MapleId], m.spawn.MapleId),
      detail: `HP ${m.hp}/${m.info.MaxHealth} · ${m.busy?.act ?? 'Idle'}`,
    });
  for (const d of f?.drops.values() ?? [])
    nodes.push({
      kind: 'drop',
      id: d.oid,
      ...d.position,
      title: d.item ? name(data.names.Items[d.item], d.item) : 'Mesos',
      detail: `×${d.amount} · Owner ${labels.get(d.owner) ?? (d.owner || 'none')} · ${countdown(d.created + 90000)} left`,
    });
  for (const [i, s] of info.SpawnPoints.entries()) {
    const died = f?.waiting.get(s);
    nodes.push({
      kind: 'spawn',
      id: i,
      index: base.SpawnPoints[i] === s ? i : undefined,
      template: s.MapleId,
      ...point(s.Position),
      title: name(data.names.Mobs[s.MapleId], s.MapleId),
      detail:
        `Respawn ${s.RespawnTime || 7}s at 1×` +
        (f && died !== undefined ? ' · Returns in ' + countdown(f.due(s, died)) : ''),
    });
  }
  for (const [id, n] of f?.npcs ?? info.Npcs.entries()) {
    const script = data.npcs.get(n.MapleId)?.Script;
    const index = base.Npcs.indexOf(n);
    nodes.push({
      kind: 'npc',
      id,
      index: index < 0 ? undefined : index,
      ...point(n.Position),
      title: name(data.names.Npcs[n.MapleId], n.MapleId),
      detail: (script ? 'Script ' + script : 'NPC') + ' · Reach 1,000',
      template: n.MapleId,
    });
  }
  for (const [i, p] of info.Portals.entries()) {
    const dest = p.DestinationMapId ?? 0;
    nodes.push({
      kind: 'portal',
      id: i,
      ...point(p.Position),
      title: p.Label,
      detail:
        p.Script ??
        (data.maps.has(dest) ? name(data.names.Maps[dest], dest) + ' · ' + p.DestinationLabel : 'Entry'),
      target: data.maps.has(dest) ? dest : scriptedDestinations(map, p.Script ?? '')[0],
    });
  }
  if (f)
    for (const [id, r] of f.reactors.list)
      nodes.push({
        kind: 'reactor',
        id,
        x: r.spawn.x,
        y: r.spawn.y,
        title: r.spawn.name || r.spawn.kind.path,
        detail:
          `State ${r.state} · ${r.hits} hits` +
          (r.resetAt ? ' · Resets in ' + countdown(r.resetAt) : ''),
      });
  else
    for (const [id, r] of [...(ch.reactors?.(map) ?? []), ...(info.additions ?? [])].entries())
      nodes.push({
        kind: 'reactor',
        id,
        x: r.x,
        y: r.y,
        title: r.name || r.kind.path,
        detail: 'Dormant',
      });
  const event = ch.events.spec;
  return {
    map,
    copy,
    now,
    readOnly: !!copy || privateMap(map),
    loaded: !!f,
    fields: fields(ch),
    nodes,
    lines: terrain(info),
    walls: walls(info),
    ladders: [
      ...(runtime.client?.ladders(map) ?? runtime.data.mechanics?.maps[map]?.ladders ?? []),
      ...(info.climbs ?? []),
    ],
    zones: info.zones ?? [],
    track: info.music ?? info.Bgm,
    event: event?.maps.includes(map) ? event.title + ' · ' + ch.events.phase : '',
    ...(copy ? { edits: [], revision: '', blocked: false } : runtime.edits.view(ch, map)),
  };
}
export interface WorldNode {
  kind: 'player' | 'monster' | 'npc' | 'spawn' | 'reactor' | 'portal' | 'drop';
  id: number;
  x: number;
  y: number;
  title: string;
  detail: string;
  target?: number;
  index?: number;
  template?: number;
}
export type WorldSnapshot = ReturnType<typeof snapshot>;
export function worldRequest(
  runtime: Runtime,
  url: URL,
  post: boolean,
  body: unknown,
  actor: string,
  refuse: Refuse,
) {
  const q = url.searchParams;
  if (!post && q.has('catalogue')) return directory(runtime);
  const number = (key: string, fallback: number) => {
    const v = q.get(key);
    return v === null ? fallback : /^\d{1,9}$/.test(v) ? Number(v) : refuse(400, 'Invalid ' + key + '.');
  };
  const ch = runtime.channel(number('world', runtime.channels[0]!.world.Id), number('channel', 1) - 1);
  if (!ch) return refuse(404, 'No such channel.');
  const map = number('map', runtime.config.DefaultMapId);
  const base = ch.data.maps.get(map);
  if (!base) return refuse(404, 'No such map.');
  const copy = q.get('copy') ?? '';
  if (post) {
    if (copy || !q.has('world') || !q.has('channel') || !q.has('map'))
      return refuse(400, 'Select a public map, world and channel.');
    return runtime.edits.apply(ch, map, body, actor, refuse);
  }
  if (q.has('arrivals'))
    return { labels: [...new Set(base.Portals.map((p) => p.Label).filter(Boolean))] };
  return snapshot(runtime, ch, map, copy, refuse);
}
