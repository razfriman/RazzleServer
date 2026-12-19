import { watch } from 'node:fs';
import { scripts } from './npcs.ts';
import type { Script } from './dialogue.ts';

// Development only. Existing conversations retain their generator and the old
// registry stays live until the replacement has loaded and passed validation.
export function replaceScripts(candidate: unknown) {
  if (!(candidate instanceof Map) || !candidate.size) throw Error('Expected non-empty script map');
  const next = new Map<string | number, Script>();
  for (const [id, script] of candidate) {
    if (
      !(Number.isInteger(id) || (typeof id === 'string' && id.length > 0)) ||
      typeof script !== 'function' ||
      script.constructor.name !== 'GeneratorFunction'
    )
      throw Error('Invalid NPC script ' + id);
    next.set(id, script);
  }
  scripts.clear();
  for (const [key, entry] of next) scripts.set(key, entry);
}
export function watchScripts() {
  const file = import.meta.url.endsWith('.ts') ? 'npcs.ts' : 'npcs.js';
  let revision = 0,
    timer: NodeJS.Timeout | undefined;
  const watcher = watch(new URL('.', import.meta.url), (_, changed) => {
    if (changed !== file) return;
    clearTimeout(timer);
    const ticket = ++revision;
    timer = setTimeout(async () => {
      try {
        const mod = await import(new URL(file + '?revision=' + ticket, import.meta.url).href);
        if (revision !== ticket) return;
        replaceScripts(mod.scripts);
        console.info(JSON.stringify({ event: 'scripts-reloaded', scripts: scripts.size }));
      } catch (e) {
        console.error('Script reload rejected', e);
      }
    }, 150);
  });
  return () => {
    revision++;
    clearTimeout(timer);
    watcher.close();
  };
}
