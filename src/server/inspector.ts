// Administrator-only search, support and read-only snapshots. Portal authenticates
// and checks the request origin before dispatching here.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Runtime } from './runtime.ts';
import type { Character } from '../game/character.ts';
import type { Data } from '../game/data.ts';
import { jobList } from '../game/jobs.ts';
import { canTrade, grant, held, remove } from '../game/inventory.ts';
import { scripts } from '../scripts/npcs.ts';
import { labels, settingKeys } from './settings.ts';

type Problem = new (status: number, message: string) => Error;
const jobs = new Map(jobList().map((j) => [j.id, j.name]));
const mapLink = (map: number) => '#world?map=' + map;
const inspectLink = (kind: string, id: number | string) =>
  '#inspect/' + kind + '/' + encodeURIComponent(id);
export interface Destination {
  kind: string;
  name: string;
  hint: string;
  href: string;
}
export interface Entry {
  title: string;
  kind: string;
  data: unknown;
  links: Destination[];
}
// Keep only lowercase keys alongside the original names and numeric IDs.
// Resolve URLs on demand and skip whole categories in a filtered search.
interface Category {
  kind: string;
  rows: { name: string; key: string; id: number }[];
}
const index = new WeakMap<Data['quests'], Category[]>();
function content(d: Data) {
  const cached = index.get(d.quests);
  if (cached) return cached;
  function group(
    kind: string,
    ids: Iterable<number>,
    lookup: (id: number) => string | undefined,
  ): Category {
    const rows: Category['rows'] = [];
    for (const id of ids) {
      const name = lookup(id) || kind + ' ' + id;
      rows.push({ name, key: name.toLowerCase(), id });
    }
    return { kind, rows };
  }
  const groups = [
    group('Map', d.maps.keys(), (id) => d.names.Maps[id]),
    group('Item', d.items.keys(), (id) => d.names.Items[id]),
    group('Monster', d.mobs.keys(), (id) => d.names.Mobs[id]),
    group('NPC', d.npcs.keys(), (id) => d.names.Npcs[id]),
    group('Quest', d.quests.keys(), (id) => d.quests.get(id)?.name),
    group('Skill', d.skills.keys(), (id) => d.names.Skills[id]),
  ];
  index.set(d.quests, groups);
  return groups;
}

function search(runtime: Runtime, raw: string) {
  const prefix = /^(player|account|map|item|monster|npc|quest|skill|script|setting)[: ]+(.+)$/i.exec(
    raw,
  );
  const filter = prefix?.[1]?.toLowerCase();
  const query = (prefix?.[2] ?? raw).trim().toLowerCase();
  if (!query) return [];
  const matches: Destination[] = [];
  const accepts = (kind: string) => !filter || filter === kind.toLowerCase();
  const worlds = runtime.config.Worlds;
  if (accepts('player') || accepts('account')) {
    const { players, accounts } = runtime.store.findPrincipals(
      query,
      worlds.map((w) => w.Id),
    );
    if (accepts('player'))
      for (const p of players.slice(0, 10))
        matches.push({
          kind: 'Player',
          name: p.name,
          hint: worlds.find((w) => w.Id === p.world)?.Name ?? String(p.world),
          href: inspectLink('player', p.id),
        });
    if (accepts('account'))
      for (const a of accounts)
        matches.push({
          kind: 'Account',
          name: a.name,
          hint: '#' + a.id,
          href: inspectLink('account', a.id),
        });
  }
  if (accepts('setting'))
    for (const key of settingKeys)
      if ((labels[key] + ' ' + key).toLowerCase().includes(query))
        matches.push({ kind: 'Setting', name: labels[key], hint: key, href: '#settings?key=' + key });
  if (accepts('script'))
    for (const key of scripts.keys())
      if (String(key).toLowerCase().includes(query))
        matches.push({
          kind: 'Script',
          name: String(key),
          hint: 'NPC dialogue',
          href: inspectLink('script', key),
        });
  if (filter && ['account', 'player', 'setting', 'script'].includes(filter)) return matches;
  const number = /^\d+$/.test(query) ? Number(query) : -1;
  const before: Destination[] = [],
    after: Destination[] = [];
  const limit = filter ? 30 : 5;
  for (const { kind, rows } of content(runtime.data)) {
    if (!accepts(kind)) continue;
    let count = 0;
    for (const { key, id, name } of rows) {
      const exact = id === number || key === query;
      if (!exact && (count >= limit || !key.includes(query))) continue;
      const dest = {
        kind,
        name,
        hint: '#' + id,
        href: kind === 'Map' ? mapLink(id) : inspectLink(kind.toLowerCase(), id),
      };
      if (exact) matches.unshift(dest);
      else {
        count++;
        (key.startsWith(query) ? before : after).push(dest);
      }
    }
  }
  return [...matches, ...before, ...after].slice(0, 40);
}

function entry(d: Data, kind: string, key: string): Entry | undefined {
  const id = Number(key);
  const links: Destination[] = [];
  let data: unknown, name: string | undefined;
  switch (kind) {
    case 'skill':
      data = d.skills.get(id);
      name = d.names.Skills[id];
      break;
    case 'item':
      data = d.items.get(id);
      name = d.names.Items[id];
      break;
    case 'monster':
      data = d.mobs.get(id);
      name = d.names.Mobs[id];
      break;
    case 'quest':
      data = d.quests.get(id);
      name = d.quests.get(id)?.name;
      break;
    case 'npc':
      data = d.npcs.get(id);
      name = d.names.Npcs[id];
      break;
    case 'script':
      if (!scripts.has(key) && !scripts.has(id)) return;
      name = key;
      data = { registered: true };
      for (const [npc, row] of d.npcs)
        if (row.Script === key || npc === id)
          links.push({
            kind: 'NPC',
            name: d.names.Npcs[npc] ?? String(npc),
            hint: '#' + npc,
            href: inspectLink('npc', npc),
          });
      break;
    default:
      return;
  }
  if (!data) return;
  if (kind === 'monster' || kind === 'npc')
    for (const [map, row] of d.maps) {
      if ((kind === 'monster' ? row.SpawnPoints : row.Npcs).some((n) => n.MapleId === id))
        links.push({
          kind: 'Map',
          name: d.names.Maps[map] ?? String(map),
          hint: '#' + map,
          href: mapLink(map),
        });
    }
  return { title: name || kind + ' ' + key, kind: kind + ' · ' + key, data, links };
}

function online(r: Runtime, c: Character) {
  for (const channel of r.channels) {
    if (channel.world.Id !== c.world) continue;
    const p = channel.online.get(c.name.toLowerCase());
    if (p?.c.id === c.id) return p;
  }
}
// Only reject changes relevant to support. Normal movement, HP and XP updates
// shouldn't invalidate an operator's form.
function revision(c: Character) {
  return createHash('sha256')
    .update(JSON.stringify([c.id, c.map, c.items, c.quests, c.completed, c.questKills]))
    .digest('hex');
}
const questProgress = z.strictObject({
  active: z.int().optional(),
  completed: z.int().nonnegative().optional(),
  kills: z.record(z.string().regex(/^\d+$/), z.int().nonnegative()).optional(),
});
const archive = z.strictObject({ before: questProgress, after: questProgress });
function progress(c: Character, id: number) {
  return { active: c.quests[id], completed: c.completed[id], kills: c.questKills?.[id] };
}
function status(value: z.infer<typeof questProgress>) {
  return value.active !== undefined
    ? 'Active'
    : value.completed !== undefined
      ? 'Completed'
      : 'Not started';
}
// Only the latest correction for each quest in the recent timeline can be
// reversed. A subsequent restore supersedes it and has no snapshot of its own.
function history(r: Runtime, character: number, live?: Character) {
  const seen = new Set<number>();
  return r.store.recentSupport(character).map(({ quest, snapshot, ...row }) => {
    if (quest === null || seen.has(quest)) return { ...row, quest, before: undefined };
    seen.add(quest);
    if (!live || !snapshot || row.action !== 'support quest' || !r.data.quests.has(quest))
      return { ...row, quest, before: undefined };
    try {
      const result = archive.safeParse(JSON.parse(snapshot));
      if (
        result.success &&
        JSON.stringify(progress(live, quest)) === JSON.stringify(result.data.after)
      ) {
        return { ...row, quest, before: result.data.before };
      }
    } catch {
      // Keep the audit visible, but malformed archives cannot be restored.
    }
    return { ...row, quest, before: undefined };
  });
}
function inspect(r: Runtime, saved: Character) {
  const p = online(r, saved);
  const d = r.data;
  const snapshot = (c: Character) => ({
    ...c,
    jobName: jobs.get(c.job) ?? String(c.job),
    mapName: d.names.Maps[c.map] ?? String(c.map),
    items: c.items.map((i) => ({
      ...i,
      name: d.names.Items[i.id] ?? String(i.id),
      removable: i.slot > 0 && !i.cash && canTrade(d.items.get(i.id)),
    })),
  });
  const now = p?.channel.now() ?? Date.now();
  const party = p?.social.party(p);
  const questNames: Record<number, string> = {};
  const skillNames: Record<number, string> = {};
  for (const c of p ? [saved, p.c] : [saved]) {
    for (const k of [...Object.keys(c.quests), ...Object.keys(c.completed)])
      questNames[+k] = d.quests.get(+k)?.name ?? k;
    for (const k of Object.keys(c.skills)) skillNames[+k] = d.names.Skills[+k] ?? k;
  }
  return {
    world: r.config.Worlds.find((w) => w.Id === saved.world)?.Name ?? String(saved.world),
    home: r.config.DefaultMapId,
    icons: !!r.client,
    saved: snapshot(saved),
    questNames,
    skillNames,
    listings: r.store.recentListings(saved.id),
    timeline: history(r, saved.id, p?.c).map(({ before, ...row }) => ({
      ...row,
      restore: before ? status(before) : null,
    })),
    live: p
      ? {
          character: snapshot(p.c),
          revision: revision(p.c),
          channel: p.channel.index + 1,
          position: { ...p.body.position },
          instance: p.instance?.constructor.name,
          guild: p.social.guilds.of(p)?.name,
          party: party && { id: party.id, leader: party.leader, members: [...party.members] },
          busy: p.busy || !!p.instance || !!p.inTransit,
          buffs: p.buffs.list(),
          cooldowns: [...p.cooldowns]
            .filter(([, until]) => until > now)
            .map(([id, until]) => ({
              id,
              name: d.names.Skills[id] ?? String(id),
              seconds: Math.ceil((until - now) / 1000),
            })),
          ailments: [...p.ailments]
            .filter(([, a]) => a.until > now)
            .map(([id, a]) => ({ id, seconds: Math.ceil((a.until - now) / 1000) })),
        }
      : null,
  };
}
export type Inspection = ReturnType<typeof inspect>;

const common = { reason: z.string().trim().min(1).max(100), revision: z.string().length(64) };
const positive = z.int().positive();
const amount = positive.max(100);
const change = z.discriminatedUnion('action', [
  z.strictObject({
    ...common,
    action: z.literal('message'),
    message: z.string().trim().min(1).max(120),
  }),
  z.strictObject({ ...common, action: z.literal('rescue') }),
  z.strictObject({ ...common, action: z.literal('restore'), audit: positive }),
  z.strictObject({ ...common, action: z.literal('grant'), item: positive, amount }),
  z.strictObject({ ...common, action: z.literal('remove'), uid: positive, amount }),
  z.strictObject({
    ...common,
    action: z.literal('quest'),
    quest: positive,
    state: z.int().min(0).max(2),
  }),
]);
function correct(r: Runtime, saved: Character, body: unknown, actor: string, Problem: Problem) {
  const result = change.safeParse(body);
  if (!result.success) throw new Problem(400, 'Check the action, quantity and reason.');
  const m = result.data;
  const p = online(r, saved);
  if (!p) throw new Problem(409, 'The player is offline. Refresh before taking action.');
  if (m.revision !== revision(p.c))
    throw new Problem(409, 'The player’s state changed. Refresh and review the change again.');
  const action = 'support ' + m.action;
  const detail = (change: string) => '#' + p.c.id + ' ' + p.c.name + ' · ' + change + ' · ' + m.reason;
  if (m.action === 'message') {
    r.store.logSupport(p.c.id, actor, action, detail(m.message));
    p.notice('[Support] ' + m.message);
    return { text: 'Support message sent.' };
  }
  if (p.busy || p.instance || p.inTransit)
    throw new Problem(409, 'Wait for this interaction, instance or trip to finish.');
  if (m.action === 'rescue') {
    const from = p.c.map;
    if (!p.c.hp || !p.warp(r.config.DefaultMapId))
      throw new Problem(409, 'The player cannot be moved right now.');
    r.store.logSupport(p.c.id, actor, action, detail(from + ' → ' + p.c.map));
    return { text: 'Moved to the starting map.' };
  }
  const c = structuredClone(p.c);
  let note: string;
  let quest: number | undefined, snapshot: string | undefined;
  if (m.action === 'grant') {
    if (!canTrade(r.data.items.get(m.item)) || !grant(c, r.data, m.item, m.amount))
      throw new Problem(
        409,
        'Check the item ID and free space. Only ordinary, non-cash items can be granted.',
      );
    const count = (ch: Character) =>
      ch.items.reduce((n, i) => n + (i.id === m.item ? i.quantity : 0), 0);
    note = 'Item ' + m.item + ' × ' + count(p.c) + ' → ' + count(c);
  } else if (m.action === 'remove') {
    const item = held(c, m.uid);
    if (!item || item.cash || !canTrade(r.data.items.get(item.id)) || item.quantity < m.amount)
      throw new Problem(409, 'Check the stack and quantity. Only ordinary bag items can be removed.');
    note =
      'Item ' +
      item.id +
      ' UID ' +
      item.uid +
      ' × ' +
      item.quantity +
      ' → ' +
      (item.quantity - m.amount);
    remove(c, item, m.amount);
  } else {
    const past =
      m.action === 'restore' ? history(r, c.id, p.c).find((row) => row.id === m.audit) : undefined;
    quest = m.action === 'quest' ? m.quest : (past?.quest ?? undefined);
    if (m.action === 'restore' && !past?.before)
      throw new Problem(409, 'No matching unchanged quest snapshot. Refresh before trying again.');
    if (!quest || !r.data.quests.has(quest)) throw new Problem(404, 'No such quest.');
    const before = progress(c, quest);
    delete c.quests[quest];
    delete c.completed[quest];
    if (c.questKills) delete c.questKills[quest];
    if (m.action === 'quest') {
      if (m.state === 1) c.quests[quest] = 0;
      if (m.state === 2) c.completed[quest] = p.channel.now();
      const after = progress(c, quest);
      if (status(before) === status(after))
        throw new Problem(409, 'The quest is already in this state.');
      snapshot = JSON.stringify({ before, after });
    } else {
      const value = past!.before!;
      if (value.active !== undefined) c.quests[quest] = value.active;
      if (value.completed !== undefined) c.completed[quest] = value.completed;
      if (value.kills) (c.questKills ??= {})[quest] = value.kills;
    }
    note =
      'Quest ' +
      quest +
      ' · ' +
      status(before) +
      ' → ' +
      status(progress(c, quest)) +
      (past ? ' · undo #' + past.id : '');
  }
  // Publish only after SQLite commits, including the audit entry.
  r.store.saveCorrection(c, p.vault, actor, action, detail(note), quest, snapshot);
  if (quest !== undefined) {
    p.c.quests = c.quests;
    p.c.completed = c.completed;
    p.c.questKills = c.questKills;
  } else {
    // Keep references to equipped gear and active pets held by other systems.
    const old = new Map(p.c.items.map((i) => [i.uid, i]));
    p.c.items = c.items.map((i) => {
      const prior = old.get(i.uid);
      if (!prior) return i;
      prior.quantity = i.quantity;
      return prior;
    });
  }
  p.stats();
  p.notice('[Support] ' + note);
  return { text: 'Saved and logged. ' + note };
}

export function inspector(
  r: Runtime,
  route: string,
  url: URL,
  body: unknown,
  actor: string,
  Problem: Problem,
) {
  if (route === 'GET /inspect/search')
    return search(r, (url.searchParams.get('q') ?? '').trim().slice(0, 64));
  const m = /^(GET|POST) \/inspect\/([a-z]+)\/([\w-]{1,60})$/.exec(route);
  if (m) {
    const [, method, kind, key] = m;
    if (kind === 'player' && /^\d{1,10}$/.test(key!)) {
      const c = r.store.savedCharacter(Number(key));
      if (!c) throw new Problem(404, 'No such character.');
      if (method === 'POST') return correct(r, c, body, actor, Problem);
      return inspect(r, c);
    }
    if (method === 'GET') {
      const result = entry(r.data, kind!, key!);
      if (result) return result;
    }
  }
  throw new Problem(404, 'No such destination.');
}
