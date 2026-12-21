// The game master's window.
import type { Command, Event as Message, Stats } from '../browser/messages.ts';
import { send } from './controls.ts';
import { refreshWindows } from './windows.ts';
import { button, node } from './page.ts';
import { clientButton, frame, iconOf, jobName, jobs, picture, skillPicture } from './parts.ts';
import * as art from './art.ts';
import { my } from './state.ts';
import { reportTypes } from './bag.ts';

// Administrators search the game data and act on it: spawn monsters, give
// items, warp, set job, level, stats and skills, and switch behaviours.
type AdminTab = 'spawn' | 'items' | 'warp' | 'character' | 'behaviour' | 'server' | 'players' | 'log';

type Settings = Extract<Message, { type: 'settings' }>;

type Found = Extract<Message, { type: 'search' }>['results'][number];

export const adminState: {
  tab: AdminTab;
  query: Record<string, string>;
  results: Record<string, Found[]>;
  picked: Record<string, Found | undefined>;
  count: number;
  settings?: Settings;
  mod?: Moderation;
  muteFor: number;
  banFor: number;
  reason: string;
} = {
  tab: 'spawn',
  query: {},
  results: {},
  picked: {},
  count: 1,
  muteFor: 10,
  banFor: 1440,
  reason: '',
};

type Moderation = Extract<Message, { type: 'moderation' }>;

let adminList: HTMLElement | undefined,
  searchTimer = 0;

const tabKind: Partial<Record<AdminTab, 'mob' | 'item' | 'map' | 'skill'>> = {
  spawn: 'mob',
  items: 'item',
  warp: 'map',
  character: 'skill',
};

function admin(
  op: Extract<Command, { type: 'admin' }>['op'],
  rest: Omit<Extract<Command, { type: 'admin' }>, 'type' | 'op'> = {},
) {
  send({ type: 'admin', op, ...rest });
}

function search(kind: 'mob' | 'item' | 'map' | 'skill' | 'job', query: string) {
  clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => admin('search', { kind, query }), 120);
}

export function found(msg: Extract<Message, { type: 'search' }>) {
  adminState.results[msg.kind] = msg.results;
  if (msg.kind === 'job') return refreshWindows('admin');
  const picked = adminState.picked[msg.kind];
  if (picked && !msg.results.some((r) => r.id === picked.id)) adminState.picked[msg.kind] = undefined;
  if (adminList?.isConnected && adminList.dataset.kind === msg.kind) {
    fillResults(adminList, msg.kind);
    refreshAction();
  }
}

function fillResults(list: HTMLElement, kind: string) {
  const rows = adminState.results[kind] ?? [];
  const picked = adminState.picked[kind];
  list.replaceChildren(
    ...rows.map((r) => {
      const b = button('', () => {
        adminState.picked[kind] = r;
        for (const o of list.children) o.classList.toggle('picked', o === b);
        refreshAction();
      });
      b.className = 'result' + (picked?.id === r.id ? ' picked' : '');
      const pic = node('span', '', 'pic');
      if (kind === 'item') iconOf(r.id, pic);
      if (kind === 'mob')
        void art.ready<Record<string, art.Sprite[]>>(`/wz/mob/${r.id}.json`).then((a) => {
          const f = a && (a.stand ?? a.fly ?? a.move ?? Object.values(a)[0]);
          if (f?.[0]) pic.prepend(picture(f[0].src));
        });
      if (kind === 'skill') pic.append(skillPicture(r.id));
      b.append(pic, node('b', r.name), node('small', [r.note, '#' + r.id].filter(Boolean).join(' · ')));
      b.ondblclick = () => primary();
      return b;
    }),
  );
  if (!rows.length)
    list.append(node('p', adminState.query[kind] ? 'No matches.' : 'Type to search.', 'hint'));
}

let refreshAction = () => {};

let primary = () => {};

export function adminWindow(s: Stats) {
  const w = frame('w-admin', 'Admin');
  const flags = s.admin!;
  const tabs = node('div', '', 'tabs');
  const names: [AdminTab, string][] = [
    ['spawn', 'Spawn'],
    ['items', 'Items'],
    ['warp', 'Warp'],
    ['character', 'Character'],
    ['behaviour', 'Behaviour'],
    ['server', 'Server'],
    ['players', 'Players'],
    ['log', 'Log'],
  ];
  for (const [t, name] of names) {
    const b = button(name, () => {
      adminState.tab = t;
      refreshWindows('admin');
    });
    b.setAttribute('aria-selected', String(adminState.tab === t));
    tabs.append(b);
  }
  const body = node('div', '', 'well body');
  body.dataset.scroll = 'admin-body';
  const tab = adminState.tab,
    kind = tabKind[tab];
  const number = (value: number, min: number, max: number, label: string) => {
    const n = node('input');
    n.type = 'number';
    n.min = String(min);
    n.max = String(max);
    n.value = String(value);
    n.setAttribute('aria-label', label);
    return n;
  };
  const row = (...children: (HTMLElement | string)[]) => {
    const r = node('div', '', 'line');
    r.append(...children);
    return r;
  };
  if (kind && tab !== 'character') {
    const q = node('input');
    q.type = 'search';
    q.placeholder = {
      mob: 'Search monsters by name or id',
      item: 'Search items by name or id',
      map: 'Search maps by name or id',
      skill: '',
    }[kind];
    q.value = adminState.query[kind] ?? '';
    q.oninput = () => {
      adminState.query[kind] = q.value;
      search(kind, q.value);
    };
    q.onkeydown = (e) => {
      if (e.key === 'Enter') primary();
    };
    const list = node('div', '', 'results');
    list.dataset.kind = kind;
    list.dataset.scroll = 'results-' + kind;
    adminList = list;
    fillResults(list, kind);
    if (!adminState.results[kind]) search(kind, q.value);
    body.append(q, list);
    const act = node('div', '', 'line act');
    const count = number(adminState.count, 1, tab === 'spawn' ? 30 : 1000, 'Count');
    count.onchange = () => (adminState.count = Math.max(1, Number(count.value) || 1));
    const go = clientButton(tab === 'spawn' ? 'Spawn' : tab === 'items' ? 'Give' : 'Warp', () =>
      primary(),
    );
    refreshAction = () => {
      const p = adminState.picked[kind] ?? adminState.results[kind]?.[0];
      go.disabled = !p;
      go.textContent =
        (tab === 'spawn' ? 'Spawn ' : tab === 'items' ? 'Give ' : 'Go to ') + (p?.name ?? '');
      go.title = p ? p.name + ' #' + p.id : 'Search for something first';
    };
    primary = () => {
      const p = adminState.picked[kind] ?? adminState.results[kind]?.[0];
      if (!p) return;
      const n = Math.max(1, Number(count.value) || 1);
      if (tab === 'spawn') admin('spawn', { id: p.id, value: n });
      else if (tab === 'items') admin('item', { id: p.id, value: n });
      else admin('warp', { id: p.id });
    };
    refreshAction();
    if (tab !== 'warp') act.append(node('span', '×', 'times'), count);
    act.append(go);
    if (tab === 'spawn')
      act.append(
        clientButton('Defeat all here', () => admin('clearMobs'), 'blue'),
        clientButton('Provoke nearby', () => admin('provoke'), 'blue'),
      );
    body.append(act);
    if (tab === 'items') {
      const meso = number(10000, -2147483648, 2147483647, 'Mesos');
      body.append(
        row(
          node('b', 'Mesos'),
          meso,
          clientButton('Add', () => admin('meso', { value: Number(meso.value) || 0 }), 'blue'),
        ),
      );
    }
  } else if (tab === 'character') {
    const jobsFound = adminState.results.job;
    if (!jobsFound) search('job', '');
    const job = node('select');
    job.setAttribute('aria-label', 'Job');
    for (const j of jobsFound ?? [{ id: s.job, name: jobs[s.job] ?? 'Job ' + s.job }])
      job.add(new Option(j.name + (j.note ? ' · ' + j.note : ''), String(j.id), false, j.id === s.job));
    job.onchange = () => admin('job', { id: Number(job.value) });
    const level = number(s.level, 1, 200, 'Level');
    level.onchange = () => admin('level', { value: Number(level.value) || 1 });
    body.append(row(node('b', 'Job'), job), row(node('b', 'Level'), level));
    const grid = node('div', '', 'stats');
    for (const [key, name] of [
      ['str', 'STR'],
      ['dex', 'DEX'],
      ['int', 'INT'],
      ['luk', 'LUK'],
      ['maxHp', 'Max HP'],
      ['maxMp', 'Max MP'],
      ['ap', 'AP'],
      ['sp', 'SP'],
      ['fame', 'Fame'],
    ] as const) {
      const n = number(s[key], key === 'fame' ? -30000 : 0, key.startsWith('max') ? 30000 : 32767, name);
      n.onchange = () => admin('stat', { key, value: Number(n.value) || 0 });
      const cell = node('label');
      cell.append(node('span', name), n);
      grid.append(cell);
    }
    body.append(grid);
    body.append(
      row(
        clientButton('Heal', () => admin('heal'), 'green'),
        clientButton('Master all skills', () => admin('maxSkills')),
      ),
      row(
        clientButton('Best gear for my level', () => admin('gear', { value: 1 }), 'blue'),
        clientButton('Best gear in the game', () => admin('gear', { value: 0 }), 'blue'),
      ),
      row(
        clientButton(
          'Max out: level 200, top stats, all skills, best gear',
          () => admin('maxOut'),
          'green',
        ),
      ),
      node(
        'p',
        'Gear is picked for the job above, one piece a slot, each with the best roll the game allows. What you wore goes to your bag.',
        'hint',
      ),
    );
    // Skills for the current job, with a level box each.
    const list = node('div', '', 'results skills');
    list.dataset.scroll = 'admin-skills';
    for (const k of s.skills) {
      const r = node('div', '', 'result');
      const pic = node('span', '', 'pic');
      pic.append(skillPicture(k.id));
      const lv = number(k.level, 0, k.top ?? k.max, k.name + ' level');
      lv.onchange = () => admin('skill', { id: k.id, value: Number(lv.value) || 0 });
      r.append(pic, node('b', k.name), node('small', 'max ' + (k.top ?? k.max)), lv);
      list.append(r);
    }
    if (!s.skills.length) list.append(node('p', 'This job has no skills.', 'hint'));
    body.append(node('h3', 'Skills'), list);
  } else if (tab === 'server') body.append(...serverTab());
  else if (tab === 'players') body.append(...playersTab());
  else if (tab === 'log') body.append(...logTab());
  else {
    for (const [key, name, about] of [
      ['autoLoot', 'Auto-loot', 'Pick up drops within reach as they land.'],
      ['godMode', 'God mode', 'Monsters cannot hurt you.'],
      ['oneHit', 'One-hit kills', 'Every hit defeats its monster.'],
    ] as const) {
      const t = node('label', '', 'toggle');
      const box = node('input');
      box.type = 'checkbox';
      box.checked = flags[key];
      box.onchange = () => admin('flag', { key, on: box.checked });
      const text = node('span');
      text.append(node('b', name), node('small', about));
      t.append(box, text);
      body.append(t);
    }
  }
  w.append(tabs, body);
  return w;
}

// The Players and Log tabs: moderate who is online, announce to the world,
// work through player reports and read what administrators have done.
function mod(
  op: Extract<Command, { type: 'mod' }>['op'],
  rest: Omit<Extract<Command, { type: 'mod' }>, 'type' | 'op'> = {},
) {
  send({ type: 'mod', op, ...rest });
}

const lengths: [number, string][] = [
  [10, '10 minutes'],
  [60, '1 hour'],
  [1440, '1 day'],
  [10080, '7 days'],
  [43200, '30 days'],
  [0, 'Forever'],
];

function lengthPick(value: number, label: string, onChange: (n: number) => void, forever = true) {
  const sel = node('select');
  sel.setAttribute('aria-label', label);
  for (const [n, text] of lengths) {
    if (!n && !forever) continue;
    const o = node('option', text);
    o.value = String(n);
    o.selected = n === value;
    sel.append(o);
  }
  sel.onchange = () => onChange(Number(sel.value));
  return sel;
}

const lengthName = (n: number) => lengths.find(([m]) => m === n)?.[1].toLowerCase() ?? n + ' minutes';

function playersTab(): HTMLElement[] {
  const m = adminState.mod;
  if (!m) {
    mod('list');
    return [node('p', 'Loading players…', 'hint')];
  }
  const out: HTMLElement[] = [];
  // Announce to everyone in the world.
  const shout = node('form', '', 'line act');
  const text = node('input');
  text.placeholder = 'Announce to everyone in the world';
  text.maxLength = 180;
  text.setAttribute('aria-label', 'Announcement');
  shout.append(
    text,
    clientButton('Announce', () => shout.requestSubmit(), 'orange'),
  );
  shout.onsubmit = (e) => {
    e.preventDefault();
    if (text.value.trim()) mod('broadcast', { text: text.value.trim() });
    text.value = '';
  };
  const opts = node('div', '', 'line mod-opts');
  const reason = node('input');
  reason.placeholder = 'Ban reason (shown to them)';
  reason.maxLength = 120;
  reason.value = adminState.reason;
  reason.oninput = () => (adminState.reason = reason.value);
  opts.append(
    node('span', 'Mute', 'hint'),
    lengthPick(adminState.muteFor, 'Mute length', (n) => (adminState.muteFor = n), false),
    node('span', 'Ban', 'hint'),
    lengthPick(adminState.banFor, 'Ban length', (n) => (adminState.banFor = n)),
  );
  out.push(shout, opts, reason);
  const ban = (name: string) => {
    if (
      confirm(`Ban ${name} ${adminState.banFor ? 'for ' + lengthName(adminState.banFor) : 'for good'}?`)
    )
      mod('ban', { name, minutes: adminState.banFor, text: adminState.reason });
  };
  const list = node('div', '', 'mod-list');
  list.dataset.scroll = 'mod-players';
  const self = my.field?.self;
  for (const p of m.players) {
    const r = node('div', '', 'mod-row');
    const head = node('div', '', 'who');
    const name = node('b', p.name);
    if (p.admin) name.append(node('span', 'Admin', 'tag'));
    if (p.muted) name.append(node('span', 'Muted', 'tag muted'));
    head.append(name, node('small', `Lv. ${p.level} ${jobName(p.job)} · ${p.map} · Ch. ${p.channel}`));
    const acts = node('div', '', 'acts');
    if (p.id !== self) {
      acts.append(
        button('Go to', () => mod('goto', { name: p.name }), 'chip'),
        button('Bring', () => mod('summon', { name: p.name }), 'chip'),
        p.muted
          ? button('Unmute', () => mod('unmute', { name: p.name }), 'chip')
          : button('Mute', () => mod('mute', { name: p.name, minutes: adminState.muteFor }), 'chip'),
        button('Kick', () => mod('kick', { name: p.name }), 'chip warn'),
        button('Ban', () => ban(p.name), 'chip danger'),
      );
    } else acts.append(node('small', 'You', 'hint'));
    r.append(head, acts);
    list.append(r);
  }
  // Anyone by name, online or not: lift bans and mutes, or ban an absent player.
  const byName = node('form', '', 'line act');
  const who = node('input');
  who.placeholder = 'Any character by name';
  who.maxLength = 12;
  who.setAttribute('aria-label', 'Character name');
  byName.onsubmit = (e) => e.preventDefault();
  const named = (fn: (name: string) => void) => () => who.value.trim() && fn(who.value.trim());
  byName.append(
    who,
    button(
      'Unban',
      named((name) => mod('unban', { name })),
      'chip',
    ),
    button(
      'Unmute',
      named((name) => mod('unmute', { name })),
      'chip',
    ),
    button('Ban', named(ban), 'chip danger'),
  );
  const refresh = clientButton('Refresh', () => mod('list'), 'blue');
  out.push(node('h3', `Online · ${m.players.length}`), list, node('h3', 'By name'), byName, refresh);
  return out;
}

const ago = (at: number) => {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  return s < 60
    ? 'just now'
    : s < 3600
      ? Math.floor(s / 60) + 'm ago'
      : s < 86400
        ? Math.floor(s / 3600) + 'h ago'
        : Math.floor(s / 86400) + 'd ago';
};

function logTab(): HTMLElement[] {
  const m = adminState.mod;
  if (!m) {
    mod('list');
    return [node('p', 'Loading the log…', 'hint')];
  }
  const reports = node('div', '', 'mod-list');
  for (const r of m.reports) {
    const card = node('div', '', 'report');
    const head = node('div', '', 'who');
    head.append(
      node('b', `${r.author ?? '?'} reported ${r.target ?? '?'}`),
      node('small', `${reportTypes[r.type] ?? 'Report'} · ${ago(r.at)}`),
    );
    card.append(
      head,
      node('p', r.description || 'No details.'),
      button('Resolve', () => mod('resolve', { id: r.id }), 'chip'),
    );
    reports.append(card);
  }
  if (!m.reports.length) reports.append(node('p', 'No open reports.', 'hint'));
  const audit = node('div', '', 'audit');
  audit.dataset.scroll = 'mod-audit';
  for (const a of m.audit) {
    const row = node('div', '', 'entry');
    row.title = new Date(a.at).toLocaleString();
    row.append(
      node('small', ago(a.at)),
      node('b', a.actor),
      node('span', a.action, 'act'),
      node('span', a.detail, 'detail'),
    );
    audit.append(row);
  }
  if (!m.audit.length) audit.append(node('p', 'Nothing yet.', 'hint'));
  return [
    node('h3', `Reports · ${m.reports.length}`),
    reports,
    node('h3', 'Administrator actions'),
    audit,
    clientButton('Refresh', () => mod('list'), 'blue'),
  ];
}

// The Server tab: live world rates, the ticker and server rules.
type SettingKey = keyof Settings['values'];

function setting(key: SettingKey, value: number | string | boolean) {
  send({ type: 'server', key, value });
}

function serverTab(): HTMLElement[] {
  const st = adminState.settings;
  if (!st) {
    send({ type: 'server' });
    return [node('p', 'Loading settings…', 'hint')];
  }
  const v = st.values;
  const head = node('div', '', 'srv-head');
  head.append(
    node('b', st.name),
    node(
      'small',
      st.saved
        ? 'Changes apply at once and are saved to the settings file.'
        : 'Changes apply at once until the server restarts.',
    ),
  );
  const rates = node('div', '', 'rates');
  for (const [key, name] of [
    ['ExperienceRate', 'EXP'],
    ['MesoRate', 'Mesos'],
    ['DropRate', 'Drops'],
    ['SpawnRate', 'Spawns'],
  ] as const) {
    const r = node('div', '', 'rate');
    const n = node('input');
    n.type = 'number';
    n.min = '0';
    n.max = '1000';
    n.step = '0.1';
    n.value = String(v[key]);
    n.setAttribute('aria-label', name + ' rate');
    n.onchange = () => {
      const x = Number(n.value);
      if (n.value !== '' && Number.isFinite(x)) setting(key, x);
    };
    const field = node('label', '', 'val');
    field.append(n, node('span', '×'));
    const presets = node('div', '', 'presets');
    for (const x of [1, 2, 5, 10, 50]) {
      const b = button(x + '×', () => setting(key, x), 'chip');
      b.classList.toggle('on', v[key] === x);
      presets.append(b);
    }
    r.append(node('b', name), field, presets);
    rates.append(r);
  }
  // What one NX of Cash Shop points costs, in mesos.
  {
    const r = node('div', '', 'rate');
    const n = node('input');
    n.type = 'number';
    n.min = '1';
    n.max = '1000000';
    n.step = '1';
    n.value = String(v.NxPrice);
    n.setAttribute('aria-label', 'Mesos per NX');
    n.onchange = () => {
      const x = Math.round(Number(n.value));
      if (n.value !== '' && x >= 1) setting('NxPrice', x);
    };
    const field = node('label', '', 'val');
    field.append(n, node('span', 'mesos'));
    const presets = node('div', '', 'presets');
    for (const x of [10, 100, 1000]) {
      const b = button(x.toLocaleString(), () => setting('NxPrice', x), 'chip');
      b.classList.toggle('on', v.NxPrice === x);
      presets.append(b);
    }
    r.append(node('b', 'NX price'), field, presets);
    rates.append(r);
  }
  const all = node('div', '', 'line');
  all.append(node('span', 'EXP, mesos and drops', 'hint'));
  for (const x of [1, 2, 5, 10])
    all.append(
      clientButton(
        x + '×',
        () => {
          for (const k of ['ExperienceRate', 'MesoRate', 'DropRate'] as const) setting(k, x);
        },
        'blue',
      ),
    );
  const ticker = node('input');
  ticker.type = 'text';
  ticker.maxLength = 200;
  ticker.placeholder = 'Scrolling message for everyone in ' + st.name;
  ticker.value = String(v.TickerMessage);
  ticker.setAttribute('aria-label', 'Ticker message');
  ticker.onkeydown = (e) => {
    if (e.key === 'Enter') setting('TickerMessage', ticker.value);
  };
  const tick = node('div', '', 'line');
  tick.append(
    ticker,
    clientButton('Set', () => setting('TickerMessage', ticker.value)),
    clientButton('Clear', () => setting('TickerMessage', ''), 'blue'),
  );
  // Game master events on this channel: open one, then start or stop it.
  const command = (text: string) => send({ type: 'chat', text: '!' + text });
  const open = node('div', '', 'line');
  open.append(node('span', 'Open', 'hint'));
  for (const [kind, name] of [
    ['ola', 'Ola Ola'],
    ['fitness', 'Fitness Test'],
    ['ox', 'OX Quiz'],
    ['jewel', 'Find the Jewel'],
    ['coconut', 'Coconut Harvest'],
    ['snowball', 'Snowball'],
  ] as const)
    open.append(clientButton(name, () => command('event ' + kind), 'blue'));
  const run = node('div', '', 'line');
  run.append(
    node('span', 'Players join through Paul, Jean, Martin or Tony.', 'hint'),
    clientButton('Start', () => command('event start')),
    clientButton('Stop', () => command('event stop'), 'blue'),
  );
  const rules: HTMLElement[] = [];
  for (const [key, name, about] of [
    ['EnableCharacterCreation', 'Character creation', 'Players in this world can make new characters.'],
    ['EnableAutoRegister', 'Auto-registration', 'Signing in with a new name creates the account.'],
    ['EnableMultiLeveling', 'Multi-levelling', 'A big EXP gain can raise several levels at once.'],
    ['RequireJobTrials', 'Job trials', 'Job advancements need the instructor’s trial first.'],
  ] as const) {
    const t = node('label', '', 'toggle');
    const box = node('input');
    box.type = 'checkbox';
    box.checked = v[key] === true;
    box.onchange = () => setting(key, box.checked);
    const text = node('span');
    text.append(node('b', name), node('small', about));
    t.append(box, text);
    rules.push(t);
  }
  return [
    head,
    node('h3', 'Rates'),
    rates,
    all,
    node('h3', 'Ticker'),
    tick,
    node('h3', 'Events'),
    open,
    run,
    node('h3', 'Rules'),
    ...rules,
  ];
}
