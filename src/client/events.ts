// Monster Carnival and the game master events: their windows, and scores over the field.
import type { CarnivalView } from '../game/carnival.ts';
import type { CoconutView, QuizView, SnowballView } from '../game/gmevents.ts';
import { refreshWindows, signature, signatures } from './windows.ts';
import { desk, my } from './state.ts';
import { button, node } from './page.ts';
import { clientButton, frame } from './parts.ts';
import { send } from './controls.ts';

export let carnivalView: CarnivalView | undefined;

export let carnivalTab = 0;

const sides = ['Red', 'Blue'] as const;

export function carnival(view: CarnivalView | undefined) {
  const was = carnivalView;
  carnivalView = view;
  carnivalBar(view);
  if (view && !was) {
    signatures.set('carnival', signature('carnival'));
    desk.show('carnival', { build: () => carnivalWindow(), at: [0.98, 0.2] });
  } else if (!view && desk.has('carnival')) {
    my.quietClose = true;
    desk.close('carnival');
    my.quietClose = false;
  } else refreshWindows('carnival');
}

/** The OX Quiz's question, under the clock: O on the left is true, X on the right false. */
export function quizCard(view: QuizView | undefined) {
  let card = document.getElementById('quiz-card');
  if (!view) return card?.remove();
  if (!card) {
    card = node('div');
    card.id = 'quiz-card';
    card.setAttribute('role', 'status');
    card.setAttribute('aria-live', 'polite');
    document.getElementById('clock')!.after(card);
  }
  const sides = node('div', '', 'sides');
  const o = node(
    'span',
    '',
    'o' + (view.answer === true ? ' right' : view.answer === false ? ' wrong' : ''),
  );
  o.append(node('b', 'O'), node('small', 'True · left'));
  const x = node(
    'span',
    '',
    'x' + (view.answer === false ? ' right' : view.answer === true ? ' wrong' : ''),
  );
  x.append(node('b', 'X'), node('small', 'False · right'));
  sides.append(o, x);
  card.replaceChildren(
    node('div', `Question ${view.number} of ${view.total}`, 'count'),
    node('p', view.text, 'text'),
    sides,
  );
}

/** Snowball's race: how far each team's ball has rolled, and its snowman's health. */
export function snowballBar(view: SnowballView | undefined) {
  let bar = document.getElementById('coconut-bar');
  if (!view) return bar?.remove();
  if (!bar) {
    bar = node('div');
    bar.id = 'coconut-bar';
    bar.setAttribute('role', 'status');
    document.getElementById('clock')!.after(bar);
  }
  bar.replaceChildren(
    // The upper lane's team first, as the lanes stand on screen.
    ...[1, 0].map((i) => {
      const lane = view.lanes[i]!,
        team = view.names[i]!;
      const side = node('span', '', 'side ' + (i ? 'blue' : 'red') + (i === view.team ? ' mine' : ''));
      side.append(
        node('b', team),
        node('output', Math.floor((lane.step / view.max) * 100) + '%'),
        node('small', lane.man > 0 ? `snowman ${lane.man}%` : 'snowman down'),
      );
      return side;
    }),
  );
}

/** Coconut Harvest's score: the Maple team against the Story team, under the clock. */
export function coconutBar(view: CoconutView | undefined) {
  let bar = document.getElementById('coconut-bar');
  if (!view) return bar?.remove();
  if (!bar) {
    bar = node('div');
    bar.id = 'coconut-bar';
    bar.setAttribute('role', 'status');
    document.getElementById('clock')!.after(bar);
  }
  bar.replaceChildren(
    ...(['Maple', 'Story'] as const).map((team, i) => {
      const side = node('span', '', 'side ' + (i ? 'blue' : 'red') + (i === view.team ? ' mine' : ''));
      side.append(node('b', team), node('output', String(view.scores[i])));
      return side;
    }),
  );
}

function carnivalBar(view: CarnivalView | undefined) {
  let bar = document.getElementById('carnival-bar');
  if (!view) return bar?.remove();
  if (!bar) {
    bar = node('div', '', '');
    bar.id = 'carnival-bar';
    bar.setAttribute('role', 'status');
    document.getElementById('clock')!.after(bar);
  }
  bar.replaceChildren(
    ...view.sides.map((s, i) => {
      const side = node(
        'span',
        '',
        'side ' + sides[i]!.toLowerCase() + (i === view.team ? ' mine' : ''),
      );
      side.append(node('b', sides[i]!), node('output', `${s.total} CP`));
      return side;
    }),
  );
  const mine = node('span', '', 'side you');
  mine.append(node('b', 'You'), node('output', `${view.cp} CP`));
  bar.append(mine);
  // A button to bring the window back after closing it.
  if (!desk.has('carnival'))
    bar.append(button('Carnival', () => carnival(carnivalView && { ...carnivalView }), 'gold'));
}

function carnivalWindow() {
  const v = carnivalView;
  const w = frame('w-carnival', 'Monster Carnival');
  if (!v) return w;
  const tabs = node('div', '', 'tabs');
  tabs.setAttribute('role', 'tablist');
  ['Summon', 'Curse', 'Guardian'].forEach((name, t) => {
    const tab = button(name, () => {
      carnivalTab = t;
      refreshWindows('carnival');
    });
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(carnivalTab === t));
    tabs.append(tab);
  });
  const head = node('div', '', 'well cp');
  head.append(
    node('b', `${sides[v.team] ?? ''} team · Room ${v.room}`),
    node('output', `${v.cp} CP to spend`, 'box'),
  );
  const list = node('div', '', 'well list');
  list.dataset.scroll = 'carnival';
  const rows =
    carnivalTab === 0
      ? v.mobs.map((m) => ({ name: m.name, cost: m.cost, about: '', done: false }))
      : carnivalTab === 1
        ? v.curses.map((c) => ({ ...c, done: false }))
        : v.guardians.map((g) => ({ ...g, done: g.placed }));
  rows.forEach((r, index) => {
    const row = node('div', '', 'offer');
    const text = node('div', '', 'what');
    text.append(node('b', r.name));
    if (r.about) text.append(node('small', r.about));
    const go = clientButton(r.done ? 'Placed' : `${r.cost} CP`, () =>
      send({ type: 'carnival', tab: carnivalTab, index }),
    );
    go.disabled = v.over || r.done || v.cp < r.cost;
    row.append(text, go);
    list.append(row);
  });
  const foot = node('footer');
  foot.append(
    node(
      'small',
      carnivalTab === 0
        ? `Sent ${v.sent[v.team] ?? 0} of ${v.mobMax} monsters`
        : carnivalTab === 2
          ? `Up to ${v.guardianMax} guardians`
          : 'Party curses take hold of each at 80%',
    ),
  );
  w.append(tabs, head, list, foot);
  return w;
}
