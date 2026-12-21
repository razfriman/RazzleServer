// The big messages about a player (their character and bag, their quests, the
// people around them) go out whole once and then as changes: only the fields
// that differ and, in a list of things with ids, only the things that do.
import type { Report, ReportType } from './messages.ts';

type Thing = { uid?: number; id?: number };
const idOf = (thing: unknown) => (thing as Thing | null)?.uid ?? (thing as Thing | null)?.id;

/** A field as last sent: its JSON and, for a list of things with ids, each one's own. */
interface Known {
  text: string;
  rows?: Map<number, string>;
}
function encode(value: unknown): Known {
  if (Array.isArray(value) && value.length) {
    const rows = new Map<number, string>();
    for (const thing of value as unknown[]) {
      const id = idOf(thing);
      if (id === undefined) break;
      rows.set(id, JSON.stringify(thing));
    }
    if (rows.size === value.length) return { text: `[${[...rows.values()].join(',')}]`, rows };
  }
  return { text: JSON.stringify(value) };
}
/** The part of a list that changed, or nothing when sending it whole is as good. */
function changed(old: Map<number, string>, now: Map<number, string>) {
  const gone = [...old.keys()].filter((id) => !now.has(id));
  const set = [...now].filter(([id, text]) => old.get(id) !== text).map(([, text]) => text);
  // The browser keeps the order it has and adds new things at the end.
  const order = [...old.keys()].filter((id) => now.has(id));
  for (const id of now.keys()) if (!old.has(id)) order.push(id);
  let i = 0;
  for (const id of now.keys()) if (order[i++] !== id) return;
  return `{"set":[${set.join(',')}],"gone":[${gone.join(',')}]}`;
}
export class Reports {
  private readonly known = new Map<ReportType, Map<string, Known>>();
  /** The browser knows nothing: send everything whole again. */
  reset() {
    this.known.clear();
  }
  /** What to send so that the browser has this report, or nothing when it does already. */
  encode(report: Report): string | undefined {
    const { type } = report;
    const old = this.known.get(type);
    const now = new Map<string, Known>();
    for (const [key, value] of Object.entries(report))
      if (key !== 'type' && value !== undefined) now.set(key, encode(value));
    this.known.set(type, now);
    const field = (key: string, text: string) => `${JSON.stringify(key)}:${text}`;
    if (!old)
      return `{"type":"${type}"${[...now].map(([key, { text }]) => ',' + field(key, text)).join('')}}`;
    const set: string[] = [],
      lists: string[] = [];
    for (const [key, { text, rows }] of now) {
      const before = old.get(key);
      if (before?.text === text) continue;
      const part = rows && before?.rows && changed(before.rows, rows);
      if (part && part.length < text.length) lists.push(field(key, part));
      else set.push(field(key, text));
    }
    const gone = [...old.keys()].filter((key) => !now.has(key));
    if (!set.length && !lists.length && !gone.length) return;
    return (
      `{"type":"changes","of":"${type}"` +
      (set.length ? `,"set":{${set.join(',')}}` : '') +
      (lists.length ? `,"lists":{${lists.join(',')}}` : '') +
      (gone.length ? `,"gone":${JSON.stringify(gone)}` : '') +
      '}'
    );
  }
}
