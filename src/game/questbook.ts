// v55's own quests, from the client's Quest.wz: who starts and finishes each,
// what that needs, what it gives, and the NPCs' own words. Progress is saved
// on the character: c.quests marks a quest under way, c.completed when each
// was done, and c.questKills the monsters defeated for it.
import { choose, confirm, say, type Script } from '../scripts/dialogue.ts';
import type { Player } from './player.ts';
import { maxMeso, tab, type Character, type Item } from './character.ts';
import { grant, remove } from './inventory.ts';
import { award } from './combat.ts';
import type { QuestAct, QuestCheck, QuestData, QuestPrize } from './questdata.ts';

/** 0 not started, 1 under way, 2 done. */
export function questState(c: Character, id: number) {
  if (c.quests[id] !== undefined) return 1;
  return c.completed[id] !== undefined ? 2 : 0;
}
export function held(c: Character, id: number) {
  return c.items.reduce((n, i) => n + (i.id === id && i.slot > 0 ? i.quantity : 0), 0);
}
export const kills = (c: Character, quest: number, mob: number) => c.questKills?.[quest]?.[mob] ?? 0;
/** The job families a prize's job bits name: 0 beginner, 100 warrior and so on. */
function familyAllowed(bits: number, job: number) {
  const family = Math.floor(job / 100) % 10;
  return (bits & (1 << family)) !== 0;
}
export function prizeFor(c: Character, prize: QuestPrize) {
  if (prize.gender !== undefined && prize.gender !== c.gender) return false;
  if (prize.job && !familyAllowed(prize.job, c.job)) return false;
  return true;
}

/** Why a check fails: the reason the NPC's stop lines are keyed by, or another. */
export type Missing =
  'level' | 'job' | 'quest' | 'item' | 'mob' | 'fame' | 'pet' | 'skill' | 'time' | 'state' | 'meso';

/** What a check still wants, or undefined when it is met. The NPC is checked by the caller. */
export function unmet(p: Player, q: QuestData, phase: 0 | 1): Missing | undefined {
  const c = p.c;
  const check: QuestCheck = q.check[phase];
  const state = questState(c, q.id);
  if (phase === 0) {
    if (state === 1) return 'state';
    if (state === 2) {
      const every = check.interval;
      if (!every || p.channel.now() - c.completed[q.id]! < every * 60000) return 'state';
    }
  } else if (state !== 1) return 'state';
  const cost = q.act[phase].meso ?? 0;
  if (cost < 0 && c.meso < -cost) return 'meso';
  if (check.lvmin && c.level < check.lvmin) return 'level';
  if (check.lvmax && c.level > check.lvmax) return 'level';
  if (check.jobs?.length && !check.jobs.includes(c.job)) return 'job';
  if (check.fame && c.fame < check.fame) return 'fame';
  for (const [id, want] of check.quests ?? []) if (questState(c, id) !== want) return 'quest';
  for (const [id, n] of check.items ?? []) {
    const have = held(c, id);
    if (n > 0 ? have < n : have > 0) return 'item';
  }
  if (phase === 1) for (const [mob, n] of check.mobs ?? []) if (kills(c, q.id, mob) < n) return 'mob';
  if (check.pets?.length && !questPet(p, check.pets, check.tameness)) return 'pet';
  for (const [id, learned] of check.skills ?? []) if (!!c.skills[id] !== learned) return 'skill';
  return undefined;
}

/**
 * The pet a quest asks for: the one out walking if it qualifies, else one in the
 * bag, close enough to the player when the quest asks that too.
 */
export function questPet(p: Player, ids: readonly number[], tameness = 0) {
  const fits = (i: Item) => ids.includes(i.id) && !!i.pet && i.pet.closeness >= tameness && i.slot > 0;
  const out = p.c.items.find((i) => i.uid === p.companions.petUid);
  return out && fits(out) ? out : p.c.items.find(fits);
}

/** Quests v55 lists but cannot be played: the place they lead to is not in its client. */
const desert = 260000000;

export const startNpc = (q: QuestData) => q.check[0].npc;
export const endNpc = (q: QuestData) => q.check[1].npc ?? q.check[0].npc;
/** Quests with an NPC the client gives them to; the rest start by themselves or by script. */
let index:
  | {
      starts: Map<number, QuestData[]>;
      ends: Map<number, QuestData[]>;
      kills: Map<number, QuestData[]>;
      closed: Set<number>;
    }
  | undefined;
let indexed: Map<number, QuestData> | undefined;
function lookup(p: Pick<Player, 'data'>) {
  const all = p.data.quests;
  if (!index || indexed !== all) {
    const starts = new Map<number, QuestData[]>(),
      ends = new Map<number, QuestData[]>(),
      killers = new Map<number, QuestData[]>();
    const add = (m: Map<number, QuestData[]>, k: number | undefined, q: QuestData) => {
      if (k === undefined) return;
      const list = m.get(k) ?? [];
      list.push(q);
      m.set(k, list);
    };
    for (const q of all.values()) {
      add(starts, startNpc(q), q);
      add(ends, endNpc(q), q);
      for (const [mob] of q.check[1].mobs ?? []) add(killers, mob, q);
    }
    // A quest whose finishing NPC stands on no map can never be handed in, so it
    // is never offered; nor is one that leads where v55's client has no maps.
    const placed = new Set<number>();
    for (const m of p.data.maps.values()) for (const n of m.Npcs ?? []) placed.add(n.MapleId);
    const closed = new Set<number>();
    if (!p.data.maps.has(desert)) closed.add(2127);
    for (const q of all.values()) {
      const end = endNpc(q);
      if (end !== undefined && !placed.has(end) && !q.check[1].fieldEnter?.length) closed.add(q.id);
    }
    // Suppress dangling prerequisites too. A quest with no starting NPC
    // placement must not send the journal to a nonexistent location.
    for (const q of all.values()) {
      const npc = startNpc(q);
      if (npc !== undefined && !placed.has(npc) && !q.check[0].auto) closed.add(q.id);
    }
    let previous = 0;
    while (previous !== closed.size) {
      previous = closed.size;
      for (const q of all.values())
        if (q.check.some((phase) => phase.quests?.some(([id, state]) => state > 0 && closed.has(id))))
          closed.add(q.id);
    }
    // Manji's two lead-ins direct players solely to an unavailable hand-in.
    if (closed.has(2124)) closed.add(2123);
    if (closed.has(2126)) closed.add(2125);
    index = { starts, ends, kills: killers, closed };
    indexed = all;
  }
  return index;
}

/**
 * Quest steps the client scripts, by the script's name: each runs in place of
 * the usual start or finish talk, and starts or finishes the quest itself.
 */
export const questScripts = new Map<string, (p: Player, q: QuestData) => Script>();
/** Whether a quest can begin now, from its NPC. Scripted starts need their script written. */
export const canStart = (p: Player, q: QuestData) =>
  (!q.check[0].script || questScripts.has(q.check[0].script)) &&
  !lookup(p).closed.has(q.id) &&
  !unmet(p, q, 0);
/** Whether a quest is one v55 lists but that cannot be finished in this game. */
export const unplayable = (p: Player, id: number) => lookup(p).closed.has(id);
export function closedQuests(data: Player['data']): ReadonlySet<number> {
  return lookup({ data }).closed;
}
export const canFinish = (p: Player, q: QuestData) => !unmet(p, q, 1);

/** Apply a start's or finish's items in a copy of the character; false when the bag is full. */
function exchange(p: Player, c: Character, act: QuestAct, choice?: number) {
  const items = act.items ?? [];
  const fixed = items.filter((i) => i.prop === undefined && prizeFor(c, i));
  const picks = items.filter((i) => i.prop === -1 && prizeFor(c, i));
  const random = items.filter((i) => (i.prop ?? 0) > 0 && prizeFor(c, i));
  const given: QuestPrize[] = [...fixed];
  if (picks.length) given.push(picks[Math.max(0, Math.min(picks.length - 1, choice ?? 0))]!);
  if (random.length) {
    let roll = p.channel.random() * random.reduce((n, i) => n + i.prop!, 0);
    const pick = random.find((i) => (roll -= i.prop!) < 0) ?? random[random.length - 1]!;
    given.push(pick);
  }
  // Take first, so the room they leave can hold the prizes.
  for (const { id, count } of given.filter((i) => i.count < 0)) {
    let needed = -count;
    for (const item of [...c.items]) {
      if (item.id !== id || item.slot <= 0) continue;
      const n = Math.min(item.quantity, needed);
      remove(c, item, n);
      needed -= n;
      if (!needed) break;
    }
  }
  for (const { id, count } of given.filter((i) => i.count > 0)) {
    if (!p.data.items.has(id)) continue;
    if (!grant(c, p.data, id, count)) return false;
  }
  return true;
}

/** What a start or finish gives, after its items: EXP, mesos, fame, skills, other quests. */
function rewards(p: Player, act: QuestAct) {
  const c = p.c;
  if (act.meso) {
    c.meso = Math.max(0, Math.min(maxMeso, c.meso + act.meso));
    p.stats('meso');
  }
  if (act.fame) {
    c.fame = Math.max(-30000, Math.min(30000, c.fame + act.fame));
    p.stats('fame');
  }
  for (const s of act.skills ?? [])
    if (!s.jobs.length || s.jobs.includes(c.job)) {
      // Fourth-job trials usually award a *cap* with zero free levels.
      // A later chapter may lift that cap on a skill already in use.
      const level = c.skills[s.id] ?? 0;
      if (level < s.level || (c.masters?.[s.id] ?? 0) < s.master)
        teach(p, s.id, Math.max(level, s.level), s.master);
    }
  for (const [id, state] of act.quests ?? []) setState(p, id, state);
  if (act.exp) award(p, Math.round(act.exp * p.channel.world.ExperienceRate));
  // A buff, as from drinking the item: Moira's Dragon Elixir, say.
  const buff = act.buff ? p.data.items.get(act.buff) : undefined;
  if (buff) p.buffs.consume(buff);
  if (act.message) p.notice(act.message);
  p.dirty = true;
}
/** Teach a skill at a level, and show it in the skill window at once. */
export function teach(p: Player, id: number, level: number, master = 0) {
  p.c.skills[id] = level;
  if (master || p.data.skillMasters.has(id))
    (p.c.masters ??= {})[id] = Math.max(p.c.masters[id] ?? 0, master, level);
  p.stats();
  p.dirty = true;
}
function setState(p: Player, id: number, state: number) {
  const c = p.c,
    now = p.channel.now();
  if (state === 0) {
    delete c.quests[id];
    delete c.completed[id];
  } else if (state === 1) c.quests[id] = 0;
  else {
    delete c.quests[id];
    c.completed[id] = now;
  }
  if (state !== 1 && c.questKills) delete c.questKills[id];
  p.stats();
}
/** Set a quest's state outright: 0 not started, 1 under way, 2 done. */
export const setQuestState = (p: Player, id: number, state: number) => setState(p, id, state);
/** Forget a quest altogether, so it can be taken again. */
export const resetQuest = (p: Player, id: number) => setState(p, id, 0);
/** Whether a quest's finish would fit the bag, without changing anything. */
export function fits(p: Player, q: QuestData, choice?: number, act: QuestAct = q.act[1]) {
  return exchange(p, structuredClone(p.c), act, choice);
}

/** Begin a quest: its start's items and rewards, then it is under way. False when the bag is full. */
export function startQuest(p: Player, q: QuestData) {
  if (p.c.quests[q.id] !== undefined) return false;
  const c = structuredClone(p.c);
  if (!exchange(p, c, q.act[0])) return false;
  Object.assign(p.c, c);
  setState(p, q.id, 1);
  rewards(p, q.act[0]);
  p.dirty = true;
  p.notice(`New quest: ${q.name}.`);
  return true;
}
/**
 * Finish a quest: take what it asked for, hand out its prizes, and start the
 * next. A quest script may pass the finish it works out in place of the data's.
 */
export function finishQuest(
  p: Player,
  q: QuestData,
  choice?: number,
  followOn = true,
  act: QuestAct = q.act[1],
) {
  if (!canFinish(p, q)) return false;
  const c = structuredClone(p.c);
  if (!exchange(p, c, act, choice) || c.meso + (act.meso ?? 0) < 0 || c.meso + (act.meso ?? 0) > maxMeso)
    return false;
  Object.assign(p.c, c);
  setState(p, q.id, 2);
  p.notice(`Quest complete: ${q.name}.`);
  rewards(p, act);
  const next = act.next !== undefined ? p.data.quests.get(act.next) : undefined;
  if (followOn && next && !next.check[0].script && canStart(p, next)) startQuest(p, next);
  autoStart(p);
  return true;
}

/** A monster fell: count it for each quest under way that wants it. */
export function questKill(p: Player, mob: number) {
  const list = lookup(p).kills.get(mob);
  if (!list) return;
  for (const q of list) {
    if (p.c.quests[q.id] === undefined) continue;
    const need = q.check[1].mobs!.find(([id]) => id === mob)![1];
    const have = kills(p.c, q.id, mob);
    if (have >= need) continue;
    const book = (p.c.questKills ??= {});
    (book[q.id] ??= {})[mob] = have + 1;
    p.dirty = true;
    p.stats();
    if (have + 1 === need)
      p.notice(`${q.name}: ${p.data.names.Mobs[mob] ?? 'monsters'} ${need}/${need}.`);
  }
}
/** Whether a quest under way still wants this item, so quest-only drops can fall for the player. */
export function wantsItem(p: Player, quest: number, item: number): boolean {
  // The four job families each turn in different item IDs. One Griffey
  // row also names the magician's relic under the warrior quest.
  const q = p.data.quests.get(quest);
  if (!q || p.c.quests[quest] === undefined) return false;
  const need = q.check[1].items?.find(([id]) => id === item)?.[1];
  if (quest === 6904 && need === undefined) return false;
  return need === undefined || held(p.c, item) < need;
}
/**
 * Start every quest that begins by itself and now can. One that begins on
 * entering a map starts only there.
 */
export function autoStart(p: Player, map?: number) {
  for (const q of p.data.quests.values()) {
    const where = q.check[0].fieldEnter?.filter(Boolean);
    if (!q.check[0].auto || (where?.length && (map === undefined || !where.includes(map)))) continue;
    if (canStart(p, q)) startQuest(p, q);
  }
}
/** Entering a map starts quests that begin there and finishes those that ask only for it. */
export function enteredMap(p: Player, map: number) {
  autoStart(p, map);
  for (const id of Object.keys(p.c.quests)) {
    const q = p.data.quests.get(Number(id));
    if (q?.check[1].fieldEnter?.includes(map) && canFinish(p, q)) finishQuest(p, q);
  }
}

// ---- Talking to NPCs ----

/** The quests an NPC has for the player now: ones to finish here first, then ones to start. */
export function npcQuests(p: Player, npc: number) {
  const { starts, ends } = lookup(p);
  const finishing = (ends.get(npc) ?? []).filter((q) => p.c.quests[q.id] !== undefined);
  const starting = (starts.get(npc) ?? []).filter((q) => canStart(p, q));
  return { finishing, starting };
}

/** Show a list of pages, each with Next but the last. */
function* pages(list: readonly string[], last = false) {
  for (let i = 0; i < list.length; i++) yield say(list[i]!, !last || i < list.length - 1);
}
/** The words for a check that is not met, by what is missing. */
function stopLine(p: Player, q: QuestData, phase: 0 | 1) {
  const why = unmet(p, q, phase);
  if (why === 'meso') return 'Bring ' + Math.abs(q.act[phase].meso ?? 0) + ' mesos to continue.';
  const stop = q.say[phase].stop;
  const keyed = why === 'item' || why === 'mob' || why === 'quest' ? stop?.[why] : undefined;
  return (
    keyed?.[0] ?? stop?.other?.[0] ?? (q.text[1] || `Come back when you are ready to finish ${q.name}.`)
  );
}

/** The NPC's side of one quest: its start, its finish, or why not yet. */
export function questDialogue(p: Player, q: QuestData, npc?: number): Script {
  return function* (ctx) {
    const here = npc ?? ctx.npc;
    if (p.c.quests[q.id] !== undefined) {
      const say1 = q.say[1];
      // The statue fills the Holy Cup earned from the Cave of Life. Only
      // exchange it once, while the Paladin's quest is still in progress.
      if (
        q.id === 6280 &&
        here === 2030005 &&
        p.c.job === 122 &&
        !held(p.c, 4031455) &&
        held(p.c, 4031454)
      ) {
        if (!(yield confirm('Fill your Holy Cup with Holy Water of Life?'))) return;
        if (p.c.quests[q.id] === undefined || held(p.c, 4031455) || !held(p.c, 4031454)) return;
        const copy = structuredClone(p.c);
        if (
          !exchange(p, copy, {
            items: [
              { id: 4031454, count: -1 },
              { id: 4031455, count: 1 },
            ],
          })
        )
          return void (yield say('Please make room in your inventory first.'));
        p.c.items = copy.items;
        p.dirty = true;
        p.stats();
      }
      if (!canFinish(p, q)) {
        // A lost item from the start can be had again.
        const lost = q.say[0].lost;
        const gave = (q.act[0].items ?? []).filter((i) => i.count > 0 && held(p.c, i.id) === 0);
        if (lost?.length && gave.length) {
          yield* pages(lost, true);
          for (const i of gave) p.give(i.id, i.count);
          return;
        }
        yield say(stopLine(p, q, 1));
        return;
      }
      const finisher = q.check[1].script && questScripts.get(q.check[1].script);
      if (finisher) return void (yield* finisher(p, q)(ctx));
      // The finish's pages, the last one asking only when the quest says so.
      const lines = say1.pages;
      const asks = !!(say1.ask || say1.no?.length);
      if (lines.length) {
        yield* pages(lines.slice(0, -1));
        const last = lines[lines.length - 1]!;
        if (asks) {
          if (!(yield confirm(last))) {
            if (say1.no?.length) yield* pages(say1.no, true);
            return;
          }
        } else yield say(last, true);
      }
      // A prize to pick: one of several, for the player's job and gender.
      const picks = (q.act[1].items ?? []).filter((i) => i.prop === -1 && prizeFor(p.c, i));
      let choice: number | undefined;
      if (picks.length > 1)
        choice = yield choose(
          'Choose your reward.',
          picks.map((i) => `${p.data.names.Items[i.id] ?? 'Item'}${i.count > 1 ? ' ×' + i.count : ''}`),
        );
      if (!fits(p, q, choice)) return void (yield say('Please make room in your inventory first.'));
      // A follow-on this NPC gives goes on in the same talk.
      const next = q.act[1].next !== undefined ? p.data.quests.get(q.act[1].next) : undefined;
      const chained = next && startNpc(next) === here && next.say[0].pages.length > 0;
      if (!finishQuest(p, q, choice, !chained)) return void (yield say(stopLine(p, q, 1)));
      if (say1.yes?.length) yield* pages(say1.yes, !chained);
      else if (!lines.length && !chained) yield say(`Thank you for your help with ${q.name}!`);
      if (chained && canStart(p, next)) yield* questDialogue(p, next, here)(ctx);
      return;
    }
    if (!canStart(p, q)) return void (yield say(stopLine(p, q, 0)));
    const starter = q.check[0].script && questScripts.get(q.check[0].script);
    if (starter) return void (yield* starter(p, q)(ctx));
    const say0 = q.say[0];
    const asks = !!(say0.ask || say0.yes?.length || say0.no?.length);
    const lines = say0.pages.length ? say0.pages : [q.text[0] || `Will you help with ${q.name}?`];
    yield* pages(lines.slice(0, -1));
    const last = lines[lines.length - 1]!;
    if (asks) {
      if (!(yield confirm(last))) {
        if (say0.no?.length) yield* pages(say0.no, true);
        return;
      }
    } else yield say(last, true);
    if (!canStart(p, q)) return;
    if (!startQuest(p, q)) return void (yield say('Please make room in your inventory first.'));
    if (say0.yes?.length) yield* pages(say0.yes, true);
  };
}

/**
 * Put an NPC's quests in front of its own script: straight into the quest when
 * there is just one and nothing else to say, or a list with a Talk choice.
 */
export function questMenu(p: Player, npc: number, own: Script | undefined): Script | undefined {
  if (!p.data.quests.size) return own;
  const { finishing, starting } = npcQuests(p, npc);
  const list = [...finishing, ...starting];
  if (!list.length) return own;
  if (list.length === 1 && !own) return questDialogue(p, list[0]!);
  return function* (ctx) {
    const labels = [
      ...finishing.map((q) => `${q.name} (${canFinish(p, q) ? 'ready to finish' : 'in progress'})`),
      ...starting.map((q) => `${q.name} (new)`),
    ];
    const name = p.data.names.Npcs[npc] ?? 'the NPC';
    const pick = yield choose(
      own ? `What would you like to talk about?` : `${name} has something to ask of you.`,
      own ? [...labels, `Talk to ${name}`] : labels,
    );
    if (pick < list.length) yield* questDialogue(p, list[pick]!)(ctx);
    else if (own) yield* own(ctx);
  };
}

/** Whether an item is one only quests use, so it never drops for players without the quest. */
export const questItem = (id: number) => tab(id) === 4 && Math.floor(id / 1000) === 4031;
