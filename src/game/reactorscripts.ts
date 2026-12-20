// What v55 reactors do when they finish. The client names a script for each
// (its Reactor/<id>.img "action") but leaves the outcome to the server, so the
// outcomes are written here. A reactor whose script is not listed still breaks
// and resets; it just leaves nothing behind.
import type { ReactorAction } from './reactors.ts';

type Outcome = ReactorAction extends infer A ? (A extends unknown ? Omit<A, 'state'> : never) : never;
const item = (id: number, count = 1): Outcome => ({ kind: 'item', item: id, count });
const mob = (id: number, count = 1, at?: { x: number; y: number }): Outcome => ({
  kind: 'mob',
  mob: id,
  count,
  at,
});

export const reactorScripts: Record<string, Outcome[]> = {
  // The Dead Mine boxes on the way to Zakum: potions, keys and the document.
  boxItem0: [item(2000005)],
  boxItem1: [item(2000004)],
  boxItem2: [item(2020001)],
  boxItem3: [item(2022001)],
  boxKey0: [item(4001016)],
  boxPaper0: [item(4001015)],
  boxMob0: [mob(9300004, 3)],
  boxBItem0: [item(4001018)],
  // Zakum's altar: the Eye of Fire brings Zakum's body and its eight arms.
  boss: [8800000, 8800003, 8800004, 8800005, 8800006, 8800007, 8800008, 8800009, 8800010].map((id) =>
    mob(id, 1, { x: -10, y: -204 }),
  ),
};
