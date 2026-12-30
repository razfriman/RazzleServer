import type { Runtime } from './runtime.ts';
import type { Data } from '../game/data.ts';
import type { LootTable } from '../game/loot.ts';
import { portalScripts, scriptedDestinations } from '../game/portals.ts';
import { shipRoutes, stationStops } from '../game/travel.ts';
import { catalogue } from '../game/shop.ts';
import { closedQuests } from '../game/questbook.ts';

export function connections(data: Data) {
  const incoming = new Map<number, Set<number>>();
  const outgoing = new Map<number, Map<number, string>>();
  const unknown: { from: number; script: string }[] = [];
  const broken: { from: number; to: number }[] = [];
  function link(from: number, to: number, how: string) {
    if (!data.maps.has(to)) {
      broken.push({ from, to });
      return;
    }
    if (from === to) return;
    if (!incoming.has(to)) incoming.set(to, new Set());
    incoming.get(to)!.add(from);
    if (!outgoing.has(from)) outgoing.set(from, new Map());
    outgoing.get(from)!.set(to, how);
  }
  for (const [from, m] of data.maps) {
    for (const p of m.Portals) {
      if (p.DestinationMapId !== 999999999) link(from, p.DestinationMapId ?? 0, p.Label);
      else if (p.Script) {
        for (const id of scriptedDestinations(from, p.Script)) link(from, id, p.Script);
        if (!Object.hasOwn(portalScripts, p.Script)) unknown.push({ from, script: p.Script });
      }
    }
  }
  if (data.maps.has(200000100))
    for (const [, to] of stationStops) if (data.maps.has(to)) link(200000100, to, 'Platform usher');
  if (data.maps.has(200000141) && data.maps.has(250000100)) link(200000141, 250000100, 'Hak');
  for (const [from, [waiting, ship, to]] of shipRoutes) {
    if (!data.maps.has(from)) continue;
    link(from, waiting, 'Board');
    link(waiting, ship, 'Departure');
    link(ship, to, 'Arrival');
  }
  return { incoming, outgoing, unknown, broken };
}
// Shortest candidate route. A market exit always goes back to the originating town.
export function route(graph: ReturnType<typeof connections>, start: number, end: number) {
  const queue = [start],
    parent = new Map<number, number>([[start, start]]);
  for (const id of queue) {
    if (id === end) break;
    for (const to of graph.outgoing.get(id)?.keys() ?? []) {
      if (parent.has(to) || graph.outgoing.get(id)?.get(to) === 'market00') continue;
      parent.set(to, id);
      queue.push(to);
    }
  }
  if (!parent.has(end)) return [];
  const path = [end];
  while (end !== start) {
    end = parent.get(end)!;
    path.push(end);
  }
  return path.reverse();
}

type Page = 'map' | 'item' | 'monster' | 'quest' | 'npc' | 'skill';
export interface Entry {
  label: string;
  note: string;
  kind?: Page;
  id?: number;
}
function links(data: Data, loot: LootTable) {
  const sources = new Map<number, Entry[]>();
  function add(item: number, entry: Entry) {
    if (!item) return;
    if (!sources.has(item)) sources.set(item, []);
    sources.get(item)!.push(entry);
  }
  for (const [id, rs] of loot)
    for (const r of rs)
      add(r.item, {
        kind: 'monster',
        id,
        label: data.names.Mobs[id] ?? String(id),
        note: 'Drop · ' + percent(r.denominator) + (r.quest ? ' · quest ' + r.quest : ''),
      });
  for (const [id, n] of data.npcs)
    for (const i of n.ShopItems)
      add(i.MapleId, {
        kind: 'npc',
        id,
        label: data.names.Npcs[id] ?? String(id),
        note: 'Shop · ' + i.Price + ' mesos',
      });
  for (const [id, q] of data.quests)
    for (const a of q.act)
      for (const i of a.items ?? [])
        if (i.count > 0) add(i.id, { kind: 'quest', id, label: q.name, note: 'Reward × ' + i.count });
  for (const [id, p] of catalogue(data))
    add(p.item, { label: 'Cash Shop #' + id, note: p.cost + ' points' });
  for (const [map, m] of Object.entries(data.mechanics?.maps ?? {}))
    for (const r of m.reactors)
      for (const a of r.kind.actions)
        if (a.kind === 'item')
          add(a.item, {
            kind: 'map',
            id: +map,
            label: data.names.Maps[+map] ?? map,
            note: 'Interactive object',
          });
  return sources;
}
function percent(n: number) {
  return +(Math.min(1, 1 / n) * 100).toPrecision(4) + '% at 1×';
}
function index(runtime: Runtime) {
  const d = runtime.data,
    loot = runtime.channels[0]!.loot;
  const graph = connections(d),
    sources = links(d, loot),
    closed = closedQuests(d);
  const names: Record<Page, Map<number, string>> = {
    map: new Map(),
    item: new Map(),
    quest: new Map(),
    monster: new Map(),
    npc: new Map(),
    skill: new Map(),
  };
  for (const id of d.maps.keys()) names.map.set(id, d.names.Maps[id] ?? 'Map ' + id);
  for (const id of d.items.keys()) names.item.set(id, d.names.Items[id] ?? 'Item ' + id);
  for (const id of d.npcs.keys()) names.npc.set(id, d.names.Npcs[id] ?? 'NPC ' + id);
  for (const id of d.mobs.keys()) names.monster.set(id, d.names.Mobs[id] ?? 'Monster ' + id);
  for (const id of d.skills.keys()) names.skill.set(id, d.names.Skills[id] ?? 'Skill ' + id);
  for (const [id, q] of d.quests) names.quest.set(id, q.name);
  const placed = new Set([...d.maps.values()].flatMap((m) => m.SpawnPoints.map((s) => s.MapleId)));
  const speakers = new Set([...d.maps.values()].flatMap((m) => m.Npcs.map((n) => n.MapleId)));
  const flags = {
    map: new Set([...names.map.keys()].filter((id) => !graph.incoming.has(id))),
    item: new Set([...names.item.keys()].filter((id) => !sources.has(id))),
    monster: new Set([...placed].filter((id) => !loot.get(id)?.length)),
    quest: closed,
    npc: new Set([...names.npc.keys()].filter((id) => !speakers.has(id))),
    skill: new Set([...names.skill.keys()].filter((id) => !Object.keys(d.skills.get(id)!).length)),
  };
  return { graph, sources, names, flags };
}
const cache = new WeakMap<Runtime, ReturnType<typeof index>>();
export function contentView(r: Runtime, url: URL) {
  const d = r.data,
    params = url.searchParams;
  if (!cache.has(r)) cache.set(r, index(r));
  const { graph, sources, names, flags } = cache.get(r)!;
  const group = params.get('group') as Page;
  const kind: Page = Object.hasOwn(names, group) ? group : 'map';
  const id = params.has('id') ? Number(params.get('id')) : -1;
  const entry = (kind: Page, id: number, note: string): Entry => ({
    kind,
    id,
    label: names[kind].get(id) ?? String(id),
    note,
  });
  const sections: { title: string; entries: Entry[] }[] = [];
  function section(title: string, entries: Entry[]) {
    sections.push({ title, entries });
  }
  const query = (params.get('q') ?? '').trim().toLowerCase().slice(0, 80);
  const result: Entry[] = [];
  if (names[kind].has(id)) {
    const locations = (npc: boolean) =>
      [...d.maps]
        .filter(([, m]) => (npc ? m.Npcs : m.SpawnPoints).some((n) => n.MapleId === id))
        .map(([map]) => entry('map', map, 'Open map'));
    if (kind === 'map') {
      const m = d.maps.get(id)!;
      const start = Number(params.get('from') ?? r.config.DefaultMapId);
      const path = route(graph, start, id);
      section(
        'Route from ' + (names.map.get(start) ?? start),
        path.map((v, i) => entry('map', v, i ? graph.outgoing.get(path[i - 1]!)!.get(v)! : 'Start')),
      );
      section(
        'Entrances',
        [...(graph.incoming.get(id) ?? [])].map((from) =>
          entry('map', from, graph.outgoing.get(from)!.get(id)!),
        ),
      );
      section(
        'Exits',
        [...(graph.outgoing.get(id) ?? [])].map(([to, n]) => entry('map', to, n)),
      );
      section(
        'Other scripts',
        graph.unknown
          .filter((x) => x.from === id)
          .map((p) => ({ label: p.script, note: 'Check instance or event handling' })),
      );
      section(
        'NPCs and monsters',
        [...new Set(m.Npcs.map((n) => n.MapleId))]
          .map((n) => entry('npc', n, 'NPC'))
          .concat(
            [...new Set(m.SpawnPoints.map((s) => s.MapleId))].map((n) => entry('monster', n, 'Monster')),
          ),
      );
    } else if (kind === 'quest') {
      const q = d.quests.get(id)!;
      const prior: Entry[] = [];
      const visited = new Set<number>([id]);
      function walk(i: number, depth: number) {
        for (const h of d.quests.get(i)?.check ?? [])
          for (const [required, state] of h.quests ?? []) {
            prior.push(
              entry(
                'quest',
                required,
                '↳ '.repeat(Math.min(depth, 6)) +
                  ['Not started', 'Active', 'Complete'][state] +
                  ' for #' +
                  i,
              ),
            );
            if (!visited.has(required) && state > 0) {
              visited.add(required);
              walk(required, depth + 1);
            }
          }
      }
      walk(id, 0);
      section('Prerequisite chain', prior);
      section(
        'Steps',
        q.check.flatMap((h, i) => [
          ...(h.npc !== undefined ? [entry('npc', h.npc, i ? 'Finish' : 'Start')] : []),
          ...(h.items ?? []).map(([n, count]) => entry('item', n, 'Required × ' + count)),
          ...(h.mobs ?? []).map(([n, count]) => entry('monster', n, 'Defeat × ' + count)),
          ...(q.act[i]!.items ?? [])
            .filter((t) => t.count > 0)
            .map((t) => entry('item', t.id, 'Reward × ' + t.count)),
        ]),
      );
      section(
        'Dependent quests',
        [...d.quests.values()]
          .filter((v) => v.check.some((h) => h.quests?.some(([n]) => n === id)))
          .map((v) => entry('quest', v.id, 'Requires #' + id)),
      );
    } else if (kind === 'item') {
      section('Sources', sources.get(id) ?? []);
      section(
        'Quest requirements',
        [...d.quests.values()]
          .filter((q) => q.check.some((h) => h.items?.some(([n]) => n === id)))
          .map((q) => entry('quest', q.id, 'Objective')),
      );
      section(
        'Teaches',
        (d.items.get(id)?.Book?.Skills ?? []).map((n) => entry('skill', n, 'Skill book')),
      );
    } else if (kind === 'npc') {
      section('Locations', locations(true));
      section(
        'Related quests',
        [...d.quests.values()]
          .filter((q) => q.check.some((h) => h.npc === id))
          .map((q) => entry('quest', q.id, 'Quest')),
      );
    } else if (kind === 'monster') {
      section('Locations', locations(false));
      section(
        'Drop rules',
        (r.channels[0]!.loot.get(id) ?? []).map((t) =>
          t.item
            ? entry('item', t.item, percent(t.denominator) + (t.quest ? ' · quest ' + t.quest : ''))
            : { label: 'Mesos', note: percent(t.denominator) },
        ),
      );
    } else {
      section(
        'Skill books',
        [...d.items.values()]
          .filter((i) => i.Book?.Skills.includes(id))
          .map((i) => entry('item', i.MapleId, 'Master level ' + i.Book!.Master)),
      );
      section(
        'Levels',
        Object.entries(d.skills.get(id)!).map(([n, v]) => ({
          label: 'Level ' + n,
          note: Object.entries(v)
            .filter(([key]) => key !== 'MapleId' && key !== 'Level')
            .map(([k, x]) => k + ' ' + JSON.stringify(x))
            .join(' · '),
        })),
      );
    }
  }
  for (const [i, name] of names[kind]) {
    if (params.has('flag') && !flags[kind].has(i)) continue;
    if (query && !name.toLowerCase().includes(query) && !String(i).includes(query)) continue;
    result.push(entry(kind, i, flags[kind].has(i) ? 'Review' : ''));
  }
  const page = Math.max(0, Math.trunc(Number(params.get('page')) || 0));
  return {
    kind,
    id,
    title: names[kind].get(id),
    total: result.length,
    results: result.slice(page * 40, page * 40 + 40),
    sections,
    counts: (Object.keys(names) as Page[]).map((k) => ({
      kind: k,
      count: names[k].size,
      flagged: flags[k].size,
    })),
    defaultMap: r.config.DefaultMapId,
    mechanics: !!(d.mechanics || r.client),
    channels: r.channels.map((c) => ({
      world: c.world.Id,
      name: c.world.Name,
      channel: c.index + 1,
      exp: c.world.ExperienceRate * c.expBonus,
      drop: c.world.DropRate * c.dropBonus,
    })),
    disabled: r.publications.disabled,
    revisions: [...r.publications.latest.values()],
    history: params.has('history') ? r.store.contentHistory() : [],
  };
}
export function invalidate(r: Runtime) {
  cache.delete(r);
}
export type Report = ReturnType<typeof contentView>;
