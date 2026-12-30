import type { Report, Entry } from '../server/content.ts';
import type { Content } from '../server/publications.ts';
interface UI {
  api<T>(path: string, body?: unknown): Promise<T>;
  h<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    props?: Partial<Record<string, string | boolean | ((e: Event) => void)>> | null,
    ...children: (Node | string | number | false | undefined | null)[]
  ): HTMLElementTagNameMap[K];
  toast(message: string, error?: boolean): void;
  act(work: () => Promise<{ text: string }>): Promise<void>;
}
const titles = {
  map: 'Maps',
  monster: 'Monsters',
  quest: 'Quests',
  item: 'Items',
  npc: 'NPCs',
  skill: 'Skills',
};
const flags = {
  map: 'No inbound route',
  monster: 'Placed without drops',
  quest: 'Unavailable',
  item: 'No indexed source',
  npc: 'No fixed location',
  skill: 'No levels',
};
const tabs = {
  browse: 'Explore',
  drop: 'Drop rules',
  hunt: 'Hunt quests',
  dialogue: 'NPC dialogue',
  event: 'Schedule',
  history: 'History',
};
export async function contentPage(view: HTMLElement, { api, h, toast, act }: UI) {
  const params = new URLSearchParams(location.hash.split('?')[1]);
  const tab = params.get('tab') ?? 'browse';
  if (tab === 'history') params.set('history', '1');
  const r = await api<Report>('/content?' + params);
  if (!view.isConnected) return;
  const root = h('div', { class: 'library' });
  view.replaceChildren(root);
  const url = (options: Record<string, string | number>) =>
    '#content?' + new URLSearchParams(Object.entries(options).map(([k, v]) => [k, String(v)]));
  const nav = h(
    'div',
    { class: 'lib-nav' },
    ...Object.entries(tabs).map(([t, n]) =>
      h('a', { class: 'btn small' + (tab === t ? ' blue' : ''), href: url({ tab: t }) }, n),
    ),
  );
  root.append(nav);
  const link = (group: string, id: number) =>
    url({ group, id, ...(params.has('from') ? { from: params.get('from')! } : {}) });
  const row = (e: Entry) =>
    h(
      e.kind ? 'a' : 'div',
      { class: 'lib-row', ...(e.kind ? { href: link(e.kind, e.id!) } : {}) },
      h('b', null, e.label),
      h('span', null, e.kind && e.kind + ' #' + e.id, e.note && e.kind ? ' · ' : '', e.note),
    );
  const field = (label: string, el: HTMLElement) => h('label', null, label, el);
  const button = (label: string, run: () => void) =>
    h('button', { type: 'button', class: 'btn small', onclick: run }, label);
  const input = (name: string, value: string | number = '', type = 'text') =>
    h('input', { name, value: String(value), type, required: true });
  const select = (name: string, options: Record<string, string>) =>
    h('select', { name }, ...Object.entries(options).map(([value, n]) => h('option', { value }, n)));
  const card = (title: string, ...children: (HTMLElement | string | undefined | false)[]) =>
    h('section', { class: 'card lib-card' }, h('h3', null, title), ...children);
  if (r.disabled.length) root.append(h('p', null, 'Disabled revisions · ' + r.disabled.join(', ')));
  const note = (t: string) => h('p', { class: 'muted' }, t);
  if (tab === 'browse') {
    const kind = r.kind;
    const origin = params.get('from') ?? r.defaultMap;
    root.append(
      h(
        'div',
        { class: 'lib-counts' },
        ...r.counts.map((t) =>
          h(
            'a',
            { href: url({ group: t.kind }), class: t.kind === kind ? 'chosen' : '' },
            titles[t.kind],
            h('b', null, t.count.toLocaleString()),
            h('small', null, t.flagged + ' to review'),
          ),
        ),
      ),
    );
    const q = input('q', params.get('q') ?? '', 'search');
    q.required = false;
    q.placeholder = 'Name or ID';
    const filter = h('input', { type: 'checkbox', checked: params.has('flag') });
    const go = (page = 0) =>
      (location.hash = url({
        group: kind,
        q: q.value,
        page,
        from: origin,
        ...(filter.checked ? { flag: 1 } : {}),
      }));
    const page = Number(params.get('page')) || 0;
    filter.onchange = () => go();
    const result = card(
      titles[kind] + ' · ' + r.total.toLocaleString(),
      h(
        'form',
        {
          class: 'lib-find',
          onsubmit: (e) => {
            e.preventDefault();
            go();
          },
        },
        q,
        h('button', { class: 'btn small' }, 'Search'),
      ),
      h('label', { class: 'lib-check' }, filter, flags[kind]),
      h(
        'div',
        { class: 'lib-results' },
        ...r.results.map((e) => {
          const el = row(e);
          el.setAttribute(
            'href',
            url({
              group: kind,
              id: e.id!,
              page,
              q: params.get('q') ?? '',
              from: origin,
              ...(filter.checked ? { flag: 1 } : {}),
            }),
          );
          if (e.id === r.id) el.classList.add('chosen');
          return el;
        }),
      ),
      h(
        'div',
        { class: 'lib-nav' },
        page > 0 && button('Previous', () => go(page - 1)),
        (page + 1) * 40 < r.total && button('Next', () => go(page + 1)),
      ),
    );
    const explain = note(
      'The route graph includes direct portals, registered routes and ships. Quests, tickets and party rules can restrict access. NPC travel and private instances need separate checks.',
    );
    const help = note(
      'Item sources include monster drops, quest prizes, shops and cached interactive objects. Special scripts and crafting can also grant items.',
    );
    const info = card(
      'How to read the counts',
      note('Choose an entry to follow its links. Use the checkbox to review flagged entries.'),
      explain,
      help,
      note(
        r.mechanics
          ? 'Interactive object data loaded.'
          : 'No mechanics cache or archive loaded. Rebuild data to include ropes, ladders and interactive objects.',
      ),
    );
    if (r.title) {
      const from = input('from', origin, 'number');
      info.replaceChildren(
        h(
          'div',
          { class: 'lib-nav' },
          h('h3', null, r.title + ' · ' + r.id),
          h(
            'a',
            {
              class: 'btn small',
              href: kind === 'map' ? '#world?map=' + r.id : '#inspect/' + kind + '/' + r.id,
            },
            kind === 'map' ? 'World explorer' : 'Definition',
          ),
        ),
      );
      if (kind === 'map')
        info.append(
          explain,
          h(
            'form',
            {
              class: 'lib-find',
              onsubmit: (e) => {
                e.preventDefault();
                location.hash = url({ group: kind, id: r.id, from: from.value });
              },
            },
            field('Start map ID', from),
            h('button', { class: 'btn small' }, 'Find route'),
          ),
        );
      if (kind === 'item') info.append(help);
      for (const s of r.sections)
        info.append(h('h4', null, s.title + ' · ' + s.entries.length), ...s.entries.map(row));
    }
    root.append(h('div', { class: 'lib-split' }, result, info));
    return;
  }
  const list = card(tab === 'history' ? 'Latest 100 revisions' : 'Published changes');
  const submit = (change: Content, revision: number, reason: string, remove = false) =>
    act(async () => {
      const answer = await api<{ text: string }>('/content', { change, revision, reason, remove });
      if (view.isConnected) await contentPage(view, { api, h, toast, act });
      return answer;
    });
  function same(a: Content, b: Content) {
    if (a.kind === 'drop') return b.kind === 'drop' && a.mob === b.mob && a.item === b.item;
    if (a.kind === 'hunt') return b.kind === 'hunt' && a.id === b.id;
    if (a.kind === 'dialogue') return b.kind === 'dialogue' && a.npc === b.npc;
    return b.kind === 'event' && a.world === b.world && a.channel === b.channel && a.start === b.start;
  }
  const describe = (c: Content) => {
    switch (c.kind) {
      case 'drop':
        return 'Monster ' + c.mob + ' → item ' + c.item + ' · 1 in ' + c.oneIn;
      case 'dialogue':
        return 'NPC ' + c.npc + ' · ' + c.greeting;
      case 'hunt':
        return (
          '#' +
          c.id +
          ' ' +
          c.title +
          ' · ' +
          c.period +
          ' · ' +
          c.count +
          ' × ' +
          c.mob +
          ' · ' +
          c.exp +
          ' EXP'
        );
      case 'event':
        return (
          c.activity +
          ' · World ' +
          c.world +
          ' Ch ' +
          c.channel +
          ' · ' +
          new Date(c.start).toLocaleString() +
          ' · ' +
          c.minutes +
          ' min'
        );
    }
  };
  if (tab === 'history') {
    for (const row of r.history) {
      const { change, remove } = JSON.parse(row.payload) as { change: Content; remove: boolean };
      const current = r.revisions.find((v) => same(v.change, change));
      list.append(
        h(
          'div',
          { class: 'lib-row' },
          h('b', null, '#' + row.id + ' · ' + (remove ? 'Withdrawn · ' : '') + describe(change)),
          h('span', null, new Date(row.at).toLocaleString() + ' · ' + row.actor + ' · ' + row.reason),
          h(
            'details',
            null,
            h('summary', null, 'View data'),
            h('pre', null, JSON.stringify(change, null, 2)),
          ),
          current &&
            current.revision !== row.id &&
            !remove &&
            change.kind !== 'event' &&
            button('Restore this version', () => {
              const reason = prompt('Restore revision ' + row.id + '? Enter a reason.');
              if (reason?.trim()) void submit(change, current.revision, reason);
            }),
        ),
      );
    }
    root.append(list);
    return;
  }
  const form = h('form', { class: 'lib-editor' });
  const add = (
    name: string,
    label: string,
    value: string | number = '',
    type = typeof value === 'number' ? 'number' : 'text',
  ) => {
    const el = input(name, value, type);
    form.append(field(label, el));
    return el;
  };
  const reason = input('reason');
  const summary = note('');
  const confirm = h('button', { class: 'btn blue' }, 'Review change');
  const get = (name: string) => String(new FormData(form).get(name) ?? '').trim();
  const num = (name: string) => Number(get(name));
  let read: () => Content;
  if (tab === 'drop') {
    form.append(
      note(
        'Set the base chance of one item for a monster. Existing stack sizes stay intact. Quest drops are protected.',
      ),
    );
    add('mob', 'Monster ID', 100100);
    add('item', 'Item ID', 2000000);
    const odds = add('oneIn', 'One in', 100);
    odds.min = '1';
    odds.max = '10000000';
    const kills = add('kills', 'Simulated kills', 1000);
    kills.min = '1';
    kills.max = '10000000';
    const sim = note('');
    function estimate() {
      const n = Number(kills.value),
        prob = 1 / Math.max(1, Number(odds.value));
      sim.textContent =
        'At 1× · ' +
        (n * prob).toFixed(2) +
        ' expected successes · ' +
        (100 * (1 - (1 - prob) ** n)).toFixed(2) +
        '% chance of at least one.';
    }
    estimate();
    form.addEventListener('input', estimate);
    form.append(sim);
    read = () => ({ kind: 'drop', mob: num('mob'), item: num('item'), oneIn: num('oneIn') });
  } else if (tab === 'hunt') {
    form.append(
      note(
        'Players start and finish at the same NPC. Withdrawing a hunt stops new starts. Existing players can still turn it in. Each ID keeps its original objective.',
      ),
    );
    add('id', 'New quest ID · 80000 to 89999', 80000);
    add('title', 'Title');
    add('npc', 'NPC ID', 9900000);
    add('mob', 'Monster ID', 100100);
    add('count', 'Defeats', 10);
    add('level', 'Minimum level', 1);
    add('exp', 'Base EXP', 50);
    form.append(
      field(
        'Repeat after completion',
        select('period', { once: 'Once', daily: '24 hours', weekly: '7 days' }),
      ),
    );
    read = () => ({
      kind: 'hunt',
      id: num('id'),
      title: get('title'),
      npc: num('npc'),
      mob: num('mob'),
      level: num('level'),
      count: num('count'),
      exp: num('exp'),
      period: get('period') as 'once' | 'daily' | 'weekly',
    });
  } else if (tab === 'dialogue') {
    form.append(
      note('Add a question menu to a placed NPC. Existing quests and services stay available.'),
    );
    add('npc', 'NPC ID', 9900000);
    add('greeting', 'Greeting');
    const branches = h('div', { class: 'lib-branches' });
    let size = 0;
    const branch = () => {
      if (size >= 6) return;
      size++;
      branches.append(
        field('Question ' + size, input('choice' + size)),
        field(
          'Answer ' + size,
          h('textarea', { name: 'reply' + size, required: true, maxlength: '400' }),
        ),
      );
    };
    branch();
    form.append(branches, button('Add question', branch));
    read = () => ({
      kind: 'dialogue',
      npc: num('npc'),
      greeting: get('greeting'),
      branches: Array.from({ length: size }, (_, i) => ({
        choice: get('choice' + (i + 1)),
        reply: get('reply' + (i + 1)),
      })),
    });
  } else {
    form.append(
      note(
        'Bonus periods double monster EXP or drop chance without stacking. For hosted games the duration is the registration window. The game starts when registration closes. Busy channels skip that opening.',
      ),
      field(
        'Channel',
        select(
          'channel',
          Object.fromEntries(
            r.channels.map((c, i) => [
              i,
              c.name + ' · ' + c.channel + ' · ' + c.exp + '× EXP · ' + c.drop + '× drops',
            ]),
          ),
        ),
      ),
      field(
        'Activity',
        select('activity', {
          exp: 'Double monster EXP',
          drops: 'Double monster drops',
          ox: 'OX quiz',
          fitness: 'Fitness',
          ola: 'Ola Ola',
          jewel: 'Find the Jewel',
          coconut: 'Coconut Harvest',
          snowball: 'Snowball',
        }),
      ),
    );
    add('start', 'Start · local time', '', 'datetime-local');
    add('minutes', 'Minutes · up to 60 for registration', 10);
    read = () => {
      const c = r.channels[num('channel')]!;
      return {
        kind: 'event',
        world: c.world,
        channel: c.channel,
        start: new Date(get('start')).getTime(),
        minutes: num('minutes'),
        activity: get('activity') as Extract<Content, { kind: 'event' }>['activity'],
      };
    };
  }
  let reviewed = '';
  form.append(field('Reason', reason), summary, confirm);
  form.oninput = () => {
    reviewed = '';
    summary.textContent = '';
    confirm.textContent = 'Review change';
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    const c = read(),
      current = r.revisions.find((v) => same(v.change, c)),
      stamp = JSON.stringify(c);
    if (reviewed !== stamp) {
      reviewed = stamp;
      summary.textContent =
        (current ? 'Replace #' + current.revision + ' · ' : '') +
        describe(c) +
        (c.kind === 'event' ? '' : ' · All worlds and channels');
      confirm.textContent = 'Confirm publication';
      return;
    }
    void submit(c, current?.revision ?? 0, reason.value);
  };
  for (const v of r.revisions.slice().reverse()) {
    if (v.remove || v.change.kind !== tab) continue;
    list.append(
      h(
        'div',
        { class: 'lib-row' },
        h('b', null, describe(v.change)),
        h('span', null, 'Revision ' + v.revision),
        button('Withdraw', () => {
          const reason = prompt('Withdraw this change? Enter a reason.');
          if (reason?.trim()) void submit(v.change, v.revision, reason, true);
        }),
      ),
    );
  }
  if (list.children.length === 1) list.append(note('No published changes here yet.'));
  root.append(
    h('div', { class: 'lib-split' }, card(tabs[tab as keyof typeof tabs] ?? 'Schedule', form), list),
  );
}
