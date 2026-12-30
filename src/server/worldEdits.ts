// Public map changes are additive overlays. Never mutate the cache shared with
// private instances or other channels. Expiry and undo remove the same layer.
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Runtime } from './runtime.ts';
import type { Channel } from '../game/field.ts';
import { point, type MapInfo, type Spawn } from '../game/data.ts';
import { privateMap } from '../game/instance.ts';

const coordinate = z.int().min(-32768).max(32767);
const id = z.int().min(0).max(999999999);
const at = { x: coordinate, y: coordinate };
const end = { x2: coordinate, y2: coordinate };
const tool = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('move'),
    ...at,
    id,
    index: id,
    source: z.enum(['npc', 'spawn']),
    fromX: coordinate,
    fromY: coordinate,
  }),
  z.strictObject({ kind: z.literal('npc'), ...at, id, flip: z.boolean() }),
  z.strictObject({
    kind: z.literal('spawn'),
    ...at,
    id,
    count: z.int().min(1).max(20),
    width: z.int().min(0).max(3000),
    seconds: z.int().min(1).max(86400),
  }),
  z.strictObject({ kind: z.literal('portal'), ...at, id, target: z.string().min(1).max(64) }),
  z.strictObject({ kind: z.literal('reactor'), ...at, id, flip: z.boolean() }),
  z.strictObject({ kind: z.literal('platform'), ...at, ...end }),
  z.strictObject({ kind: z.enum(['rope', 'ladder']), ...at, y2: coordinate }),
  z.strictObject({ kind: z.enum(['safe', 'restricted']), ...at, ...end }),
  z.strictObject({ kind: z.literal('music'), track: z.string().min(1).max(120) }),
]);
export type Tool = z.infer<typeof tool>;
const time = z.int().nonnegative();
const scope = z.discriminatedUnion('scope', [
  z.strictObject({ scope: z.literal('temporary') }),
  z.strictObject({ scope: z.literal('permanent') }),
  z.strictObject({ scope: z.literal('scheduled'), start: time, end: time }),
]);
const key = z.uuid();
const reason = z.string().trim().min(1).max(100);
const layer = z.strictObject({ id: key, tool, reason, timing: scope, actor: z.string(), created: time });
type Layer = z.infer<typeof layer>;
export const change = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('add'), tool, reason, timing: scope, revision: z.string() }),
  z.strictObject({ action: z.literal('undo'), id: key, reason, revision: z.string() }),
]);
interface Patch {
  layer: Layer;
  warning?: string;
  apply: (info: MapInfo) => void;
}
interface Plan {
  channel: Channel;
  map: number;
  patches: Patch[];
  revision: string;
  next: number;
}
export type Refuse = (status: number, message: string) => never;

function extent(info: MapInfo) {
  const bounds = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  function see({ x, y }: { x: number; y: number }) {
    bounds.left = Math.min(bounds.left, x);
    bounds.right = Math.max(bounds.right, x);
    bounds.top = Math.min(bounds.top, y);
    bounds.bottom = Math.max(bounds.bottom, y);
  }
  for (const f of info.Footholds) {
    see(point(f.Line.Start));
    see(point(f.Line.End));
  }
  for (const p of info.Portals) see(point(p.Position));
  return bounds;
}

/** Compile once so a spawn retains its identity and respawn clock on later edits. */
function compile(channel: Channel, map: number, layer: Layer, refuse: Refuse): Patch {
  const base = channel.data.maps.get(map)!;
  const t = layer.tool;
  const bad = (message: string) => refuse(400, message);
  const result = (apply: Patch['apply']) => ({ layer, apply });
  if (t.kind === 'music') {
    if (![...channel.data.maps.values()].some((m: MapInfo) => m.Bgm === t.track))
      return bad('Choose a track from the map catalogue.');
    return result((info) => {
      info.music = t.track;
    });
  }
  const { x, y } = t;
  const b = extent(base);
  const inside = (x: number, y: number) =>
    x >= b.left - 400 && x <= b.right + 400 && y >= b.top - 600 && y <= b.bottom + 250;
  if (!inside(x, y) || ('y2' in t && !inside('x2' in t ? t.x2 : x, t.y2)))
    return bad('Place the change within the map bounds.');
  const Position = { X: x, Y: y };
  switch (t.kind) {
    case 'move': {
      const collection = t.source === 'npc' ? 'Npcs' : 'SpawnPoints';
      const old = base[collection][t.index];
      if (
        !old ||
        old.MapleId !== t.id ||
        point(old.Position).x !== t.fromX ||
        point(old.Position).y !== t.fromY
      )
        return bad('This placement has changed.');
      const moved = { ...old, Position, MinimumClickX: x - 50, MaximumClickX: x + 50, Foothold: 0 };
      return result((info) => {
        info[collection] = info[collection].with(t.index, moved);
      });
    }
    case 'npc': {
      if (!channel.data.npcs.has(t.id)) return bad('Unknown NPC.');
      const npc = {
        MapleId: t.id,
        Position,
        FacesLeft: t.flip,
        MinimumClickX: x - 50,
        MaximumClickX: x + 50,
      };
      return result((info) => {
        info.Npcs = info.Npcs.concat(npc);
      });
    }
    case 'spawn': {
      const mob = channel.data.mobs.get(t.id);
      if (!mob?.MaxHealth || mob.SummonType === 12)
        return bad('Choose a monster that can be placed directly.');
      if (!inside(x + t.width, y)) return bad('That spawn region extends beyond the map.');
      const spawns: Spawn[] = Array.from({ length: t.count }, (_, i) => ({
        MapleId: t.id,
        Position: { X: x + Math.round((i * t.width) / Math.max(1, t.count - 1)), Y: y },
        RespawnTime: t.seconds,
      }));
      return result((info) => {
        info.SpawnPoints = info.SpawnPoints.concat(spawns);
      });
    }
    case 'portal': {
      const dest = channel.data.maps.get(t.id);
      if (privateMap(t.id) || !dest?.Portals.some((p) => p.Label === t.target))
        return bad('Choose an existing public destination and arrival label.');
      const portal = {
        Position,
        Type: 2,
        Label: 'wm' + layer.id.slice(0, 12),
        DestinationMapId: t.id,
        DestinationLabel: t.target,
      };
      return result((info) => {
        info.Portals = info.Portals.concat(portal);
      });
    }
    case 'reactor': {
      const kind = channel.reactorKind?.(t.id);
      if (!kind) return bad('The installed archive does not contain that reactor.');
      const r = { kind, x, y, flip: t.flip, layer: 0 };
      return result((info) => {
        info.additions = [...(info.additions ?? []), r];
      });
    }
    case 'platform': {
      if (t.x2 < x || (x === t.x2 && y === t.y2))
        return bad('Draw a platform left to right, or a vertical wall.');
      return result((info) => {
        const Id = 1 + info.Footholds.reduce((max, f) => Math.max(max, f.Id), 0);
        info.Footholds = info.Footholds.concat({
          Id,
          Line: { Start: Position, End: { X: t.x2, Y: t.y2 } },
        });
      });
    }
    case 'ladder':
    case 'rope': {
      if (y >= t.y2) return bad('The bottom must be below the top.');
      return result((info) => {
        info.climbs = [
          ...(info.climbs ?? []),
          { id: -1 - (info.climbs?.length ?? 0), x, y1: y, y2: t.y2, rope: t.kind === 'rope' },
        ];
      });
    }
    case 'safe':
    case 'restricted': {
      if (x >= t.x2 || y >= t.y2) return bad('Draw a rectangle from top left to bottom right.');
      return result((info) => {
        info.zones = [...(info.zones ?? []), t];
      });
    }
  }
}

const address = (ch: Channel, map: number) => [ch.world.Id, ch.index, map].join('/');
const ended = (l: Layer, now: number) => l.timing.scope === 'scheduled' && l.timing.end <= now;
const active = (l: Layer, now: number) =>
  l.timing.scope !== 'scheduled' || (l.timing.start <= now && now < l.timing.end);
export class WorldEdits {
  private plans = new Map<string, Plan>();
  private blocked = new Set<string>();
  private readonly runtime: Runtime;
  private next = Infinity;
  constructor(runtime: Runtime) {
    this.runtime = runtime;
    const now = Date.now();
    for (const row of runtime.store.worldEdits()) {
      const { map } = row;
      const channel = runtime.channel(row.world, row.channel);
      if (!channel || !channel.data.maps.has(map)) continue;
      // A content update may remove a template. Keep the layer reversible
      // while other maps (and the other layers here) continue to work.
      try {
        const entries = z.array(layer).max(64).parse(JSON.parse(row.edits));
        const patches = entries
          .filter((l) => !ended(l, now))
          .map((l) => {
            try {
              return compile(channel, map, l, (_, msg) => {
                throw Error(msg);
              });
            } catch (e) {
              return { layer: l, warning: (e as Error).message, apply: () => {} };
            }
          });
        if (patches.length) this.install(channel, map, patches, now);
      } catch (e) {
        this.blocked.add(address(channel, map));
        runtime.failed('Cannot read saved changes for map ' + map, e);
      }
    }
  }
  view(channel: Channel, map: number) {
    const plan = this.plans.get(address(channel, map));
    return {
      blocked: this.blocked.has(address(channel, map)),
      revision: plan?.revision ?? '',
      edits: plan?.patches.map((p) => ({ ...p.layer, warning: p.warning })) ?? [],
    };
  }
  apply(channel: Channel, map: number, body: unknown, actor: string, refuse: Refuse) {
    const result = change.safeParse(body);
    if (!result.success) return refuse(400, 'Check the coordinates, parameters, scope and reason.');
    if (this.blocked.has(address(channel, map))) return refuse(409, 'Saved world edits need repair.');
    if (privateMap(map)) return refuse(400, 'Private maps cannot be edited.');
    const c = result.data;
    const plan = this.plans.get(address(channel, map));
    if (c.revision !== (plan?.revision ?? ''))
      return refuse(409, 'The map changed. Reload it before publishing.');
    const now = channel.now();
    let patches = (plan?.patches ?? []).filter((p) => !ended(p.layer, now));
    let detail: string;
    if (c.action === 'undo') {
      const old = patches.find((p) => p.layer.id === c.id);
      if (!old) return refuse(404, 'That change is no longer active.');
      patches = patches.filter((p) => p !== old);
      detail = 'Undo ' + old.layer.tool.kind + ' ' + c.id;
    } else {
      if (patches.length >= 64) return refuse(400, 'Remove a layer first. A map supports 64 edits.');
      const { timing, tool } = c;
      if (
        timing.scope === 'scheduled' &&
        (timing.start >= timing.end || timing.end <= now || timing.end > now + 366 * 86400000)
      )
        return refuse(400, 'Choose an end within the next year and after the start.');
      if (
        tool.kind === 'spawn' &&
        patches.reduce(
          (sum, p) => sum + (p.layer.tool.kind === 'spawn' ? p.layer.tool.count : 0),
          tool.count,
        ) > 60
      )
        return refuse(400, 'A map supports at most 60 additional spawn points.');
      const id = randomUUID();
      patches.push(
        compile(channel, map, { id, tool, reason: c.reason, timing, actor, created: now }, refuse),
      );
      detail = `${timing.scope} ${tool.kind} ${id} ${JSON.stringify(tool)}`;
    }
    const durable = patches.map((p) => p.layer).filter((l) => l.timing.scope !== 'temporary');
    this.runtime.store.saveWorldEdits(
      channel.world.Id,
      channel.index,
      map,
      JSON.stringify(durable),
      actor,
      c.reason + ' · ' + detail,
    );
    this.install(channel, map, patches, now);
    return {
      text:
        c.action === 'undo'
          ? 'Change reversed.'
          : c.timing.scope === 'scheduled'
            ? 'Schedule saved.'
            : 'Published to this channel.',
    };
  }
  private install(channel: Channel, map: number, patches: Patch[], now: number) {
    const key = address(channel, map);
    const base = channel.data.maps.get(map)!;
    let next = Infinity;
    const info = { ...base };
    for (const { layer: l, apply } of patches) {
      if (active(l, now)) apply(info);
      if (l.timing.scope === 'scheduled')
        next = Math.min(next, l.timing.start > now ? l.timing.start : l.timing.end);
    }
    // Retain shared terrain and avoid resetting movement when unrelated edits go live.
    const last = channel.overrides.get(map);
    if (last) {
      if (isDeepStrictEqual(info.Footholds, last.Footholds)) info.Footholds = last.Footholds;
      if (isDeepStrictEqual(info.climbs, last.climbs)) info.climbs = last.climbs;
      if (isDeepStrictEqual(info.Portals, last.Portals)) info.Portals = last.Portals;
    }
    this.next = Math.min(next, this.next);
    if (patches.length) this.plans.set(key, { channel, map, patches, next, revision: randomUUID() });
    else this.plans.delete(key);
    if (patches.some((p) => active(p.layer, now))) channel.overrides.set(map, info);
    else channel.overrides.delete(map);
    const f = channel.fields.get(map);
    if (f) f.revise(channel.overrides.get(map) ?? base);
  }
  tick(now: number) {
    if (now < this.next) return;
    this.next = Infinity;
    for (const p of this.plans.values()) {
      if (p.next > now) this.next = Math.min(this.next, p.next);
      else
        p.channel.guard('Timed world edit', () =>
          this.install(
            p.channel,
            p.map,
            p.patches.filter((q) => !ended(q.layer, now)),
            now,
          ),
        );
    }
  }
}
