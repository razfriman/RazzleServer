// Versioned data-only changes. No admin-supplied code runs on the host.
import { z } from 'zod';
import type { Runtime } from './runtime.ts';
import { canTrade } from '../game/inventory.ts';
import { choose, say } from '../scripts/dialogue.ts';
import { eventSpecs } from '../game/gmevents.ts';
import type { QuestData } from '../game/questdata.ts';

const id = z.int().min(1).max(999999999);
const label = z.string().trim().min(1).max(80);
const content = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('drop'), mob: id, item: id, oneIn: z.int().min(1).max(10000000) }),
  z.strictObject({
    kind: z.literal('dialogue'),
    npc: id,
    greeting: label,
    branches: z
      .array(z.strictObject({ choice: label, reply: z.string().trim().min(1).max(400) }))
      .min(1)
      .max(6),
  }),
  z.strictObject({
    kind: z.literal('hunt'),
    id: z.int().min(80000).max(89999),
    title: label,
    npc: id,
    mob: id,
    level: z.int().min(1).max(200),
    count: z.int().min(1).max(999),
    exp: z.int().min(1).max(1000000),
    period: z.enum(['once', 'daily', 'weekly']),
  }),
  z.strictObject({
    kind: z.literal('event'),
    world: z.int().nonnegative(),
    channel: z.int().min(1),
    start: z.int().positive().max(8640000000000000),
    minutes: z.int().min(1).max(1440),
    activity: z.enum(['exp', 'drops', 'ox', 'fitness', 'ola', 'snowball', 'coconut', 'jewel']),
  }),
]);
export type Content = z.infer<typeof content>;
const submission = z.strictObject({
  change: content,
  revision: z.int().nonnegative(),
  reason: z.string().trim().min(1).max(150),
  remove: z.boolean().default(false),
});
type Submit = z.infer<typeof submission>;
function key(c: Content) {
  switch (c.kind) {
    case 'drop':
      return 'drop/' + c.mob + '/' + c.item;
    case 'dialogue':
      return 'dialogue/' + c.npc;
    case 'hunt':
      return 'hunt/' + c.id;
    case 'event':
      return 'event/' + c.world + '/' + c.channel + '/' + c.start;
  }
}
type RecordEntry = { revision: number; change: Content; remove: boolean };
type Timed = Extract<Content, { kind: 'event' }>;
type Schedule = { change: Timed; serial?: number; started?: boolean };
type Reject = (status: number, message: string) => never;
const end = (e: Timed) => e.start + e.minutes * 60000;
export class Publications {
  private runtime: Runtime;
  readonly latest = new Map<string, RecordEntry>();
  private schedules = new Map<string, Schedule>();
  private defaults: Runtime['channels'][number]['loot'];
  readonly disabled: string[] = [];
  private original: Set<number>;
  constructor(runtime: Runtime) {
    this.runtime = runtime;
    this.original = new Set(runtime.data.quests.keys());
    this.defaults = new Map(runtime.channels[0]!.loot);
    for (const row of runtime.store.contentHistory(true)) {
      try {
        const { change, remove } = submission.parse(JSON.parse(row.payload));
        if (key(change) !== row.resource || this.invalid(change, remove))
          throw Error('Content unavailable');
        this.install({ revision: row.id, change, remove });
      } catch {
        this.disabled.push(row.resource);
      }
    }
    this.tick(Date.now());
  }
  private invalid(c: Content, remove: boolean) {
    const d = this.runtime.data;
    if ('npc' in c) {
      const n = d.npcs.get(c.npc);
      if (!n || n.ShopItems.length || n.StorageCost)
        return 'Choose a dialogue NPC, not a shop or storage service.';
      if (!Array.from(d.maps.values()).some((m) => m.Npcs.some((n) => n.MapleId === c.npc)))
        return 'This NPC has no fixed location.';
    }
    if ('mob' in c && !d.mobs.has(c.mob)) return 'Unknown monster.';
    if (c.kind === 'drop') {
      if (!canTrade(d.items.get(c.item))) return 'Choose a non-cash inventory item.';
      if (this.defaults.get(c.mob)?.some((r) => r.item === c.item && r.quest))
        return 'Quest-specific rules cannot be replaced.';
    }
    if (c.kind === 'hunt') {
      if (this.original.has(c.id)) return 'The quest ID is in use.';
      if (!Array.from(d.maps.values()).some((m) => m.SpawnPoints.some((s) => s.MapleId === c.mob)))
        return 'Choose a monster with a spawn point.';
    }
    if (c.kind === 'event' && !remove) {
      if (!this.runtime.channel(c.world, c.channel - 1)) return 'Unknown world or channel.';
      if (c.activity !== 'exp' && c.activity !== 'drops') {
        if (eventSpecs[c.activity].maps.some((m) => !d.maps.has(m)))
          return 'Required event maps are missing.';
        if (c.minutes > 60) return 'Registration can last at most 60 minutes.';
      }
    }
  }
  publish(input: unknown, actor: string, fail: Reject, now = Date.now()) {
    const result = submission.safeParse(input);
    if (!result.success) return fail(400, 'Check all fields, including the reason and numeric limits.');
    const request = result.data;
    const { change, remove, revision, reason }: Submit = request;
    const resource = key(change);
    const prev = this.latest.get(resource);
    if (revision !== (prev?.revision ?? 0))
      return fail(409, 'This entry changed. Refresh and review it again.');
    if (remove && (!prev || prev.remove || JSON.stringify(prev.change) !== JSON.stringify(change)))
      return fail(409, 'This revision is no longer active.');
    if (
      !remove &&
      prev &&
      change.kind === 'hunt' &&
      JSON.stringify(prev.change) !== JSON.stringify(change)
    )
      return fail(409, 'Choose a new hunt ID. Players may still have this objective.');
    if (!remove && change.kind === 'event' && (change.start <= now || prev))
      return fail(400, 'Choose a new start time in the future.');
    const problem = this.invalid(change, remove);
    if (problem) return fail(400, problem);
    const next = this.runtime.store.publishContent(
      resource,
      JSON.stringify(request),
      revision,
      actor,
      reason,
    );
    if (!next) return fail(409, 'Content changed. Refresh before publishing.');
    this.install({ change, remove, revision: next });
    if (change.kind === 'event') this.tick(now);
    return { text: remove ? 'Revision withdrawn.' : 'Revision published.', revision: next };
  }
  private install(record: RecordEntry) {
    const { change: c, remove } = record;
    const resource = key(c);
    const { data: d, channels } = this.runtime;
    this.latest.set(resource, record);
    switch (c.kind) {
      case 'drop': {
        // All channels share this runtime's table. Rebuild from the immutable baseline.
        const rules = [...(this.defaults.get(c.mob) ?? [])];
        for (const row of this.latest.values()) {
          const t = row.change;
          if (t.kind !== 'drop' || t.mob !== c.mob || row.remove) continue;
          const old = rules.find((r) => r.item === t.item);
          if (old) rules[rules.indexOf(old)] = { ...old, denominator: t.oneIn };
          else rules.push({ item: t.item, min: 1, max: 1, denominator: t.oneIn });
        }
        if (rules.length) channels[0]!.loot.set(c.mob, rules);
        else channels[0]!.loot.delete(c.mob);
        break;
      }
      case 'dialogue':
        for (const ch of channels) {
          if (remove) ch.conversations.delete(c.npc);
          else
            ch.conversations.set(c.npc, function* () {
              const i = yield choose(
                c.greeting,
                c.branches.map((b) => b.choice),
              );
              if (c.branches[i]) yield say(c.branches[i].reply);
            });
        }
        break;
      case 'hunt': {
        const task =
          'Defeat ' +
          c.count +
          ' × ' +
          (d.names.Mobs[c.mob] ?? c.mob) +
          ' and return for ' +
          c.exp +
          ' base EXP.';
        const q: QuestData = {
          id: c.id,
          name: c.title,
          text: [task, task, 'Hunt completed.'],
          check: [
            {
              npc: c.npc,
              lvmin: c.level,
              lvmax: remove ? -1 : 200,
              interval: c.period === 'once' ? undefined : c.period === 'daily' ? 1440 : 10080,
            },
            { npc: c.npc, mobs: [[c.mob, c.count]] },
          ],
          act: [{}, { exp: c.exp }],
          say: [{ pages: [task], ask: true }, { pages: ['Thank you for finishing the hunt.'] }],
        };
        d.quests = new Map(d.quests).set(q.id, q);
        break;
      }
      case 'event': {
        const ch = this.runtime.channel(c.world, c.channel - 1);
        const schedule = this.schedules.get(resource);
        if (remove) {
          if (ch && schedule?.serial === ch.events.serial && ch.events.phase === 'open')
            ch.events.stop('Registration cancelled.');
          this.schedules.delete(resource);
        } else this.schedules.set(resource, { change: c });
        break;
      }
    }
  }
  tick(now: number) {
    for (const ch of this.runtime.channels) ch.expBonus = ch.dropBonus = 1;
    for (const [resource, s] of this.schedules) {
      const e = s.change;
      if (now < e.start) continue;
      const ch = this.runtime.channel(e.world, e.channel - 1)!;
      if (now >= end(e)) {
        if (s.serial === ch.events.serial && ch.events.phase === 'open') {
          if (now - end(e) < 60000) ch.events.start();
          else ch.events.stop('The scheduled registration window expired.');
        }
        this.schedules.delete(resource);
        continue;
      }
      if (e.activity === 'exp') ch.expBonus = 2;
      else if (e.activity === 'drops') ch.dropBonus = 2;
      else if (!s.started) {
        s.started = true;
        if (ch.events.phase === 'closed') {
          ch.events.open(e.activity);
          s.serial = ch.events.serial;
        } else this.runtime.store.audit('Scheduler', 'event skipped', resource + ' · channel busy');
      }
    }
  }
}
