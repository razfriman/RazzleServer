import type { Event as Message } from '../browser/messages.ts';
import { send } from './controls.ts';
import { button, node } from './page.ts';
import { clientButton, frame } from './parts.ts';
import { refreshWindows } from './windows.ts';

type View = Extract<Message, { type: 'achievements' }>['view'];
let records: View | undefined;
let tab: keyof View = 'milestones';

export function receiveAchievements(view?: View) {
  records = view;
  if (view) refreshWindows('achievements');
  else tab = 'milestones';
}

function duration(ms: number) {
  const minutes = Math.floor(ms / 60000);
  return minutes + ':' + ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
}

function entry(name: string, detail: string, earned: boolean) {
  const row = node('div', '', 'trow' + (earned ? ' earned' : ''));
  const label = node('div', '', 'text');
  label.append(node('b', name), node('small', detail));
  row.append(node('b', earned ? '★' : '☆', 'pic'), label);
  return row;
}

export function achievementsWindow() {
  const w = frame('w-trade w-market w-achievements', 'Achievements');
  const view = records;
  if (!view) {
    w.append(node('p', 'Loading records…', 'hint'));
    return w;
  }
  const tabs = node('div', '', 'modes');
  for (const [key, label] of [
    ['milestones', 'Milestones'],
    ['party', 'Party quests'],
    ['raids', 'Bosses'],
  ] as const) {
    const b = button(label, () => {
      tab = key;
      refreshWindows('achievements');
    });
    b.setAttribute('aria-selected', String(tab === key));
    tabs.append(b);
  }
  const list = node('div', '', 'well list');
  list.dataset.scroll = 'achievements-' + tab;
  let earned = 0;
  if (tab === 'milestones') {
    for (const { name, goal, value, unit } of view.milestones) {
      const done = value >= goal;
      if (done) earned++;
      const row = entry(name, value.toLocaleString() + ' / ' + goal.toLocaleString() + ' ' + unit, done);
      const progress = node('progress');
      progress.max = goal;
      progress.value = Math.min(goal, value);
      progress.setAttribute('aria-label', name);
      row.append(progress);
      list.append(row);
    }
  } else {
    for (const { name, clears, best } of view[tab]) {
      if (clears) earned++;
      const count = clears
        ? clears.toLocaleString() + (clears === 1 ? ' clear' : ' clears')
        : 'No clears yet';
      const row = entry(name, count, clears > 0);
      if (best) row.append(node('b', 'Best ' + duration(best)));
      list.append(row);
    }
  }
  const footer = node('footer');
  footer.append(
    node(
      'b',
      earned + ' / ' + view[tab].length + (tab === 'milestones' ? ' earned' : ' cleared'),
      'grow',
    ),
    clientButton('Refresh', () => send({ type: 'achievements' }), 'blue'),
  );
  w.append(tabs, list, footer);
  return w;
}
