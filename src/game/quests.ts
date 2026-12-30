import { elementalTrial } from '../scripts/elemental.ts';
// Quests as players meet them: NPC talk, kills, the journal and the marks over
// NPCs' heads. The quests are v55's own, from the client (see questbook.ts).
import type { Script } from '../scripts/dialogue.ts';
import type { Player } from './player.ts';
import {
  canFinish,
  canStart,
  endNpc,
  held,
  kills,
  prizeFor,
  questKill,
  questMenu,
  startNpc,
} from './questbook.ts';
import type { QuestData } from './questdata.ts';

export function onKill(p: Player, mob: number) {
  questKill(p, mob);
}
/** An NPC's quests in front of its own script, or undefined when it has neither. */
export function questScript(p: Player, npc: number, own?: Script) {
  return questMenu(p, npc, elementalTrial(p, npc, own));
}

// Where each NPC stands, for "talk to X in Y". Built once from the map data.
const locations = new WeakMap<Player['data'], Map<number, number>>();
function home(p: Player, npc: number | undefined) {
  if (npc === undefined) return '';
  let homes = locations.get(p.data);
  if (!homes) {
    homes = new Map();
    locations.set(p.data, homes);
    for (const [id, m] of p.data.maps)
      for (const n of m.Npcs) if (!homes.has(n.MapleId)) homes.set(n.MapleId, id);
  }
  const map = homes.get(npc);
  return map === undefined ? '' : (p.data.names.Maps[map] ?? '');
}
/** Journal text without the client's colour and picture codes. */
function plain(p: Player, text: string) {
  const { names } = p.data;
  return text
    .replace(/#p(\d+)#/g, (_, id: string) => names.Npcs[Number(id)] ?? 'someone')
    .replace(/#m(\d+)#/g, (_, id: string) => names.Maps[Number(id)] ?? 'somewhere')
    .replace(/#[tz](\d+)#/g, (_, id: string) => names.Items[Number(id)] ?? 'an item')
    .replace(/#o(\d+)#/g, (_, id: string) => names.Mobs[Number(id)] ?? 'monsters')
    .replace(/#[iv]\d+(:\d+)?#/g, '')
    .replace(/#h ?\d*#/g, p.c.name)
    .replace(/#[bkrdegnl]/g, '')
    .replace(/\s*\r?\n\s*/g, ' ')
    .trim();
}
export type Mark = 'new' | 'busy' | 'ready';
/** The quest log: active quests with their goals, what is open now, and marks for NPCs here. */
export function journal(p: Player) {
  const { names } = p.data;
  const npcName = (id?: number) => (id === undefined ? 'someone' : (names.Npcs[id] ?? 'someone'));
  const reward = (q: QuestData) => {
    const act = q.act[1];
    const items = (act.items ?? []).filter((i) => i.count > 0 && prizeFor(p.c, i));
    const first = items[0];
    const choice = items.some((i) => i.prop !== undefined);
    return {
      exp: Math.round((act.exp ?? 0) * p.channel.world.ExperienceRate),
      meso: act.meso ?? 0,
      ...(first && {
        item: choice
          ? `One of ${items.length} items`
          : (names.Items[first.id] ?? 'Item') + (first.count > 1 ? ' ×' + first.count : ''),
      }),
    };
  };
  const active = [];
  for (const key of Object.keys(p.c.quests)) {
    const q = p.data.quests.get(Number(key));
    if (!q) continue;
    const goals: { text: string; have: number; need: number }[] = [];
    for (const [mob, n] of q.check[1].mobs ?? [])
      goals.push({
        text: 'Defeat ' + (names.Mobs[mob] ?? 'monsters'),
        have: Math.min(kills(p.c, q.id, mob), n),
        need: n,
      });
    for (const [id, n] of q.check[1].items ?? [])
      if (n > 0)
        goals.push({
          text: 'Bring ' + (names.Items[id] ?? 'items'),
          have: Math.min(held(p.c, id), n),
          need: n,
        });
    const to = endNpc(q);
    active.push({
      id: q.id,
      title: q.name,
      npc: npcName(to),
      where: home(p, to),
      goals,
      reward: reward(q),
      ready: canFinish(p, q),
      text: plain(p, q.text[1] || q.text[0]),
    });
  }
  const open = [];
  for (const q of p.data.quests.values()) {
    const from = startNpc(q);
    if (from === undefined || !canStart(p, q)) continue;
    open.push({
      id: q.id,
      title: q.name,
      level: q.check[0].lvmin ?? 1,
      npc: npcName(from),
      where: home(p, from),
      reward: reward(q),
      text: plain(p, q.text[0]),
    });
  }
  open.sort((a, b) => b.level - a.level || a.id - b.id);
  const marks: Record<number, Mark> = {};
  const rank = { new: 1, busy: 2, ready: 3 };
  const mark = (npc: number | undefined, m: Mark) => {
    if (npc !== undefined && (!marks[npc] || rank[m] > rank[marks[npc]])) marks[npc] = m;
  };
  const here = new Set([...p.field.npcs.values()].map((n) => n.MapleId));
  for (const q of active) {
    const to = endNpc(p.data.quests.get(q.id)!);
    if (to !== undefined && here.has(to)) mark(to, q.ready ? 'ready' : 'busy');
  }
  for (const q of open) {
    const from = startNpc(p.data.quests.get(q.id)!);
    if (from !== undefined && here.has(from)) mark(from, 'new');
  }
  return {
    active,
    open: open.slice(0, 40),
    done: Object.keys(p.c.completed).filter((id) => p.data.quests.has(Number(id))).length,
    marks,
  };
}
export function showQuests(p: Player) {
  const { active } = journal(p);
  if (!active.length) return p.notice('No quests in progress. Look for a ! over an NPC.');
  p.notice(
    'Use ' +
      p.config.CommandIndicator +
      'recover ID for lost delivery items or ' +
      p.config.CommandIndicator +
      'abandon ID to restart a simple quest.',
  );
  for (const q of active)
    p.notice(
      '[' +
        q.id +
        '] ' +
        q.title +
        (q.goals.length ? ': ' + q.goals.map((g) => `${g.text} ${g.have}/${g.need}`).join(', ') : '') +
        (q.ready ? ` (report to ${q.npc})` : ''),
    );
}

/** Only start objectives with no side effects may be restarted freely. */
export function manageQuest(p: Player, command: string, argument: string | undefined) {
  const q = argument && /^\d+$/.test(argument) ? p.data.quests.get(Number(argument)) : undefined;
  if (!q || p.c.quests[q.id] === undefined)
    return p.notice('Choose an active quest ID from ' + p.config.CommandIndicator + 'quests.');
  if (!p.c.hp || p.busy || p.instance || p.inTransit)
    return p.notice('Finish your current activity before changing quests.');
  const c = p.c;
  if (command === 'abandon') {
    if (
      q.check[0].auto ||
      q.check[0].script ||
      startNpc(q) === undefined ||
      Object.keys(q.act[0]).length ||
      Object.keys(c.quests).some((id) =>
        p.data.quests
          .get(Number(id))
          ?.check.some((phase) => phase.quests?.some(([other, state]) => other === q.id && state === 1)),
      )
    )
      return p.notice(
        'This quest has linked progress or a starting exchange. Continue it or ask for help.',
      );
    delete c.quests[q.id];
    if (c.questKills) delete c.questKills[q.id];
    p.dirty = true;
    p.stats();
    return p.notice('Abandoned ' + q.name + '.');
  }
  if (command === 'recover') return recoverObjective(p, q);
}

// Restore only a matching, fixed, single quest delivery from the start of
// this quest. Never repeat a random prize, trade, cash item or scripted gift.
function recoverObjective(p: Player, q: QuestData) {
  const start = q.act[0];
  const token = 'recovered:' + q.id;
  const parcel = start.items?.find(
    (i) =>
      i.id >= 4030000 &&
      i.id < 4040000 &&
      i.count === 1 &&
      i.prop === undefined &&
      prizeFor(p.c, i) &&
      q.check[1].items?.some(([id, n]) => id === i.id && n === 1),
  );
  if (
    !parcel ||
    q.check[0].script ||
    q.check[0].interval ||
    start.items?.length !== 1 ||
    start.meso ||
    p.c.flags[token] ||
    held(p.c, parcel.id) ||
    p.vault.items.some((i) => i.id === parcel.id)
  )
    return p.notice('No missing delivery item can be replaced for this quest.');
  if (!p.give(parcel.id, 1)) return p.notice('Make room in your Etc inventory first.');
  p.c.flags[token] = 1;
  p.notice(
    'Replaced ' + (p.data.names.Items[parcel.id] ?? 'quest item') + '. This is a one-time replacement.',
  );
}
