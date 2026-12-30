// The two level-120 crafting quests hand out tools. Use them at the location
// named in the quest log to earn a skill book without waiting for a rare drop.
import type { Player } from '../game/player.ts';
import { held } from '../game/questbook.ts';
import { grant, remove } from '../game/inventory.ts';
import { choose, confirm, say, type Script } from './dialogue.ts';

const iceValley = 921100100;
const options: ReadonlyMap<
  number,
  { job: number; quest: number; tool: number; book: number; title: string }
> = new Map([
  [2030014, { job: 222, quest: 6263, tool: 4031450, book: 2280011, title: 'Break the ice stone' }],
  [2030008, { job: 212, quest: 6273, tool: 4001109, book: 2280000, title: 'Fill the bottle with lava' }],
]);

export function elementalTrial(p: Player, npc: number, own?: Script): Script | undefined {
  const craft = options.get(npc);
  const visit = npc === 2030000 && p.data.maps.has(iceValley);
  if (!craft && !visit) return own;
  const { job, quest, tool, book, title } = craft ?? options.get(2030014)!;
  const eligible = () =>
    p.c.job === job &&
    p.c.completed[quest] !== undefined &&
    held(p.c, tool) > 0 &&
    !held(p.c, book) &&
    p.data.items.has(book);
  if (!eligible()) return own;
  return function* (ctx) {
    if (own) {
      const choice = yield choose('What would you like to do?', [
        visit ? 'Travel to the ice stone' : title,
        'Talk',
      ]);
      if (choice === 1) return yield* own(ctx);
    }
    if (visit) {
      if (eligible()) p.warp(iceValley);
      return;
    }
    if (
      !(yield confirm(
        title + ' and exchange ' + p.data.names.Items[tool] + ' for ' + p.data.names.Items[book] + '?',
      )) ||
      !eligible()
    )
      return;
    const copy = structuredClone(p.c);
    remove(
      copy,
      copy.items.find((i) => i.id === tool && i.slot > 0)!,
      1,
    );
    if (!grant(copy, p.data, book, 1)) return void (yield say('Please make room in the Use tab.'));
    p.c.items = copy.items;
    p.dirty = true;
    p.stats();
    yield say('The book is in your Use tab. Read it to unlock the skill.');
  };
}
