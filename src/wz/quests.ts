// Read v55's quests from Quest.wz: names and journal text (QuestInfo), what
// starting and finishing need (Check), what they do (Act) and what the NPCs
// say (Say). A client without Quest.wz, as v40's Data.wz, gives none.
import { isProps, type Props, type Value, type WzSource } from './archive.ts';
import type { QuestAct, QuestCheck, QuestData, QuestPrize, QuestSay } from '../game/questdata.ts';

const props = (v: Value | undefined): Props | undefined => (isProps(v) ? v : undefined);
function num(p: Props | undefined, key: string): number | undefined {
  const v = p?.get(key);
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
  return undefined;
}
const str = (p: Props | undefined, key: string) => {
  const v = p?.get(key);
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : undefined;
};
/** Numbered children in numeric order. */
const numbered = (p: Props | undefined) =>
  p
    ? [...p]
        .filter(([k]) => /^\d+$/.test(k))
        .sort(([a], [b]) => Number(a) - Number(b))
        .map(([, v]) => v)
    : [];
/** Numbered lines of text, as a dialogue's pages. */
const lines = (p: Props | undefined) =>
  numbered(p).filter((v): v is string => typeof v === 'string' && v.trim() !== '');
/** Keep only fields that say something. */
function clean<T extends object>(o: T): T {
  for (const [k, v] of Object.entries(o))
    if (v === undefined || v === false || (Array.isArray(v) && !v.length))
      delete (o as Record<string, unknown>)[k];
  return o;
}
const pairs = (p: Props | undefined, a: string, b: string) =>
  numbered(props(p)).flatMap((v) => {
    const e = props(v);
    const x = num(e, a);
    return x === undefined ? [] : [[x, num(e, b) ?? 0] as [number, number]];
  });

function check(p: Props | undefined): QuestCheck {
  if (!p) return {};
  const jobs = numbered(props(p.get('job')))
    .map((v) => (typeof v === 'number' ? v : Number(v)))
    .filter((v) => Number.isFinite(v));
  const pets = numbered(props(p.get('pet'))).flatMap((v) => {
    const id = num(props(v), 'id');
    return id === undefined ? [] : [id];
  });
  const fieldEnter = numbered(props(p.get('fieldEnter')))
    .map(Number)
    .filter((v) => Number.isFinite(v));
  const skills = numbered(props(p.get('skill'))).flatMap((v) => {
    const e = props(v);
    const id = num(e, 'id');
    return id === undefined ? [] : [[id, num(e, 'acquire') !== 0] as [number, boolean]];
  });
  return clean({
    npc: num(p, 'npc'),
    lvmin: num(p, 'lvmin'),
    lvmax: num(p, 'lvmax'),
    jobs,
    quests: pairs(props(p.get('quest')), 'id', 'state'),
    items: pairs(props(p.get('item')), 'id', 'count'),
    mobs: pairs(props(p.get('mob')), 'id', 'count'),
    fame: num(p, 'pop'),
    interval: num(p, 'interval') || undefined,
    pets,
    tameness: num(p, 'pettamenessmin'),
    skills,
    fieldEnter,
    script: str(p, 'startscript') ?? str(p, 'endscript'),
    auto: num(p, 'normalAutoStart') === 1 || undefined,
  });
}

function act(p: Props | undefined): QuestAct {
  if (!p) return {};
  const items = numbered(props(p.get('item'))).flatMap((v): QuestPrize[] => {
    const e = props(v);
    const id = num(e, 'id');
    if (id === undefined) return [];
    return [
      clean({
        id,
        count: num(e, 'count') ?? 1,
        prop: num(e, 'prop'),
        gender: num(e, 'gender') === 2 ? undefined : num(e, 'gender'),
        job: num(e, 'job'),
        period: num(e, 'period'),
      }),
    ];
  });
  const skills = numbered(props(p.get('skill'))).flatMap((v) => {
    const e = props(v);
    const id = num(e, 'id');
    if (id === undefined) return [];
    const jobs = numbered(props(e?.get('job'))).map(Number);
    return [{ id, level: num(e, 'skillLevel') ?? 0, master: num(e, 'masterLevel') ?? 0, jobs }];
  });
  return clean({
    exp: num(p, 'exp') || undefined,
    meso: num(p, 'money') || undefined,
    fame: num(p, 'pop') || undefined,
    items,
    next: num(p, 'nextQuest'),
    skills,
    quests: pairs(props(p.get('quest')), 'id', 'state'),
    buff: num(p, 'buffItemID'),
    message: str(p, 'message'),
    pettameness: num(p, 'pettameness'),
  });
}

function say(p: Props | undefined): QuestSay {
  if (!p) return { pages: [] };
  const stop = props(p.get('stop'));
  const by = (k: string) => {
    const l = lines(props(stop?.get(k)));
    return l.length ? l : undefined;
  };
  // Numbered stops carry a page each: shown when no reason-specific one fits.
  const other = numbered(stop).flatMap((v) => (typeof v === 'string' ? [v] : lines(props(v))));
  const stops = stop
    ? clean({ item: by('item'), mob: by('mob'), npc: by('npc'), quest: by('quest'), other })
    : undefined;
  // Pages stay even when empty, as the dialogue reads them.
  const pageList = lines(p);
  return Object.assign(
    clean({
      ask: num(p, 'ask') === 1 || undefined,
      yes: lines(props(p.get('yes'))),
      no: lines(props(p.get('no'))),
      stop: stops && Object.keys(stops).length ? stops : undefined,
      lost: lines(props(p.get('lost'))),
    }),
    { pages: pageList },
  ) as QuestSay;
}

/** Every quest the client knows, by ID. */
export function readQuests(a: WzSource): Record<number, QuestData> {
  const image = (name: string) => props(a.find(`Quest/${name}`)?.value);
  const info = image('QuestInfo.img');
  if (!info) return {};
  const checks = image('Check.img'),
    acts = image('Act.img'),
    says = image('Say.img');
  const out: Record<number, QuestData> = {};
  for (const [key, v] of info) {
    const id = Number(key);
    const q = props(v);
    if (!q || !Number.isFinite(id)) continue;
    const name = str(q, 'name');
    if (!name) continue;
    const part = (image: Props | undefined, i: number) => props(props(image?.get(key))?.get(String(i)));
    const [c0, c1] = [check(part(checks, 0)), check(part(checks, 1))];
    if (num(q, 'autoStart') === 1) c0.auto = true;
    const journal = (i: number) => {
      const t = str(q, String(i));
      return t && t !== 'null' ? t : '';
    };
    out[id] = clean({
      id,
      name,
      parent: str(q, 'parent'),
      area: num(q, 'area'),
      order: num(q, 'order'),
      text: [journal(0), journal(1), journal(2)] as [string, string, string],
      check: [c0, c1] as [QuestCheck, QuestCheck],
      act: [act(part(acts, 0)), act(part(acts, 1))] as [QuestAct, QuestAct],
      say: [say(part(says, 0)), say(part(says, 1))] as [QuestSay, QuestSay],
    });
  }
  return out;
}
