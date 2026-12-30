// The admin portal's page: sign in, then switch between the overview, online
// players, accounts, reports, the audit log and server settings. Everything
// it shows comes from /admin/api, which only answers signed-in administrators.

import { contentPage } from './content.ts';
import { worldView } from './world.ts';
import { installInspector } from './inspector.ts';
interface Audit {
  id: number;
  at: number;
  actor: string;
  action: string;
  detail: string;
}
interface Report {
  id: number;
  at: number;
  author: string | null;
  target: string | null;
  type: number;
  description: string;
}
interface Online {
  id: number;
  account: number;
  name: string;
  level: number;
  job: string;
  map: string;
  world: string;
  channel: number;
  admin: boolean;
  muted: number;
}
interface AccountRow {
  id: number;
  name: string;
  admin: number;
  banned: number | null;
  banReason: string;
  muted: number;
  created: number;
  seen: number;
  characters: number;
  online: boolean;
}
interface CharacterRow {
  id: number;
  name: string;
  world: string;
  level: number;
  job: string;
  map: string;
  meso: number;
  fame: number;
  online: number;
}
interface Overview {
  accounts: number;
  admins: number;
  characters: number;
  reports: number;
  banned: number;
  online: number;
  uptime: number;
  memory: number;
  worlds: {
    id: number;
    name: string;
    rates: Record<'exp' | 'meso' | 'drop' | 'spawn', number>;
    ticker: string;
    channels: { index: number; players: number; maps: number; monsters: number }[];
  }[];
  recent: Audit[];
}
type SettingValue = number | string | boolean;
interface WorldSettings {
  world: number;
  name: string;
  saved: boolean;
  values: Record<string, SettingValue>;
}

// ---- Small DOM helpers ----
type Child = Node | string | number | false | null | undefined;
function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Record<string, string | boolean | ((e: Event) => void)>> | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === false) continue;
    if (typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'class') el.className = String(value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  for (const child of children)
    if (child !== null && child !== undefined && child !== false)
      el.append(typeof child === 'number' ? String(child) : child);
  return el;
}
/** Replace an element's children, skipping the empty ones conditional pieces leave. */
function fill(el: Element, ...children: Child[]) {
  el.replaceChildren(
    ...children
      .filter((c): c is Node | string | number => c !== null && c !== undefined && c !== false)
      .map((c) => (typeof c === 'number' ? String(c) : c)),
  );
}
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const svg = (path: string) => {
  const wrap = document.createElement('span');
  wrap.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  return wrap.firstElementChild!;
};
const icons = {
  content: '<path d="M4 4h16v16H4zM4 10h16M10 10v10"/>',
  world: '<path d="M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2zM9 3v16m6-14v16"/>',
  overview:
    '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  players:
    '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.6c2 .7 3.2 2.5 3.6 5.4"/>',
  accounts:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="11" r="2.5"/><path d="M5.5 17c.6-1.8 1.9-2.8 3.5-2.8s2.9 1 3.5 2.8M15 9h3M15 13h3"/>',
  reports: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  audit:
    '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/>',
  settings:
    '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  assets:
    '<rect x="3" y="3" width="18" height="18" rx="2.5"/><circle cx="9" cy="9" r="2"/><path d="m21 15-4.5-4.5L6 21"/>',
};

// ---- Formatting ----
const number = new Intl.NumberFormat();
const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
function ago(at: number) {
  if (!at) return 'never';
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.round(s / 86400)} d ago`;
  return when.format(at);
}
function until(at: number | null) {
  if (at === null || !Number.isFinite(at)) return 'for good';
  return 'until ' + when.format(at);
}
const time = (at: number) => h('span', { title: at ? when.format(at) : '' }, ago(at));
function duration(ms: number) {
  const m = Math.floor(ms / 60000);
  if (m < 60) return `${m} min`;
  const hours = Math.floor(m / 60);
  if (hours < 48) return `${hours} h ${m % 60} min`;
  return `${Math.floor(hours / 24)} days`;
}
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const bytes = (n: number) => (n / 1048576).toFixed(0) + ' MB';
const reportTypes = ['Other', 'Hacking', 'Abuse', 'Scamming', 'Botting'];
/** Banned is null for a ban with no end, because JSON has no Infinity. */
const isBanned = (a: AccountRow) => a.banned === null || a.banned > Date.now();

// ---- Talking to the server ----
class Unauthorized extends Error {}
async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch('/admin/api' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (res.status === 401 && path !== '/login') throw new Unauthorized(data.error);
  if (!res.ok) throw new Error(data.error ?? 'Request failed.');
  return data;
}
function toast(text: string, error = false) {
  const el = h('div', { class: 'toast' + (error ? ' error' : '') }, text);
  $('toasts').append(el);
  setTimeout(() => el.remove(), error ? 6000 : 3500);
}
/** Run a change, report its result, and send the admin back to sign-in if the session ended. */
async function act<T extends { text?: string }>(work: () => Promise<T>, done?: (r: T) => void) {
  try {
    const result = await work();
    if (result.text) toast(result.text);
    done?.(result);
  } catch (e) {
    if (e instanceof Unauthorized) return signedOut();
    toast((e as Error).message, true);
  }
}
/** A button that asks for a second click before doing something hard to undo. */
function confirmButton(label: string, run: () => void, cls = 'btn danger small') {
  const button = h('button', { class: cls, type: 'button' }, label);
  let timer = 0;
  button.addEventListener('click', () => {
    if (button.classList.contains('armed')) {
      clearTimeout(timer);
      button.classList.remove('armed');
      button.textContent = label;
      return run();
    }
    button.classList.add('armed');
    button.textContent = 'Click to confirm';
    timer = window.setTimeout(() => {
      button.classList.remove('armed');
      button.textContent = label;
    }, 3500);
  });
  return button;
}

// ---- Shell ----
const sections = [
  { id: 'overview', label: 'Overview', blurb: 'How the server is doing right now.' },
  {
    id: 'content',
    label: 'Game content',
    blurb: 'Trace routes, inspect rewards and publish changes to the game.',
  },
  { id: 'world', label: 'World explorer', blurb: 'Inspect live maps and edit the game world.' },
  { id: 'players', label: 'Players online', blurb: 'Everyone playing in every world.' },
  { id: 'accounts', label: 'Accounts', blurb: 'Find accounts, their characters and their roles.' },
  { id: 'reports', label: 'Reports', blurb: 'Reports players have sent about other players.' },
  { id: 'audit', label: 'Audit log', blurb: 'Every administrator action, in the game and here.' },
  {
    id: 'settings',
    label: 'Settings',
    blurb: 'Rates, the ticker and server rules. Changes apply at once.',
  },
  {
    id: 'assets',
    label: 'Assets',
    blurb: "Every image and sound from the client, and which ones we've redrawn.",
  },
] as const;
type Section = (typeof sections)[number]['id'];
let refresh = 0;
let reportCount = 0;

function buildNav() {
  const nav = $('nav');
  nav.replaceChildren(
    ...sections.map((s) =>
      h(
        'a',
        { href: '#' + s.id, 'data-id': s.id },
        svg(icons[s.id]),
        s.label,
        s.id === 'reports' && reportCount ? h('span', { class: 'count' }, reportCount) : null,
      ),
    ),
  );
}
function current(): Section {
  const id = location.hash.slice(1).split('?')[0];
  return sections.some((s) => s.id === id) ? (id as Section) : 'overview';
}
async function show() {
  clearInterval(refresh);
  // Give every route its own DOM root. Late responses from an old page
  // must not replace a map draft or start polling over the new page.
  const view = h('div', { id: 'view' });
  $('view').replaceWith(view);
  reloadAccounts = undefined;
  if (inspector.route()) return;
  const id = current();
  const section = sections.find((s) => s.id === id)!;
  for (const a of $('nav').querySelectorAll('a'))
    a.toggleAttribute('aria-current', a.dataset.id === id) && a.setAttribute('aria-current', 'page');
  $('title').textContent = section.label;
  $('subtitle').textContent = section.blurb;
  $('top-tools').replaceChildren();
  document.title = section.label + ' · RazzleServer Admin';
  try {
    await views[id](view);
  } catch (e) {
    if (e instanceof Unauthorized) return signedOut();
    view.replaceChildren(h('div', { class: 'card' }, h('p', { class: 'empty' }, (e as Error).message)));
  }
}
function live(view: HTMLElement, render: () => Promise<void>, seconds = 5) {
  if (!view.isConnected) return;
  let working = false;
  refresh = window.setInterval(() => {
    if (working || document.hidden || ($('drawer') as HTMLDialogElement).open) return;
    working = true;
    render()
      .catch((e) => e instanceof Unauthorized && signedOut())
      .finally(() => {
        working = false;
      });
  }, seconds * 1000);
}
function card(title: string, body: Child, tools?: Child) {
  return h('section', { class: 'card' }, h('header', null, h('h2', null, title), tools), body);
}
function searchBox(placeholder: string, value: string, onInput: (v: string) => void) {
  const input = h('input', { type: 'search', placeholder, value, 'aria-label': placeholder });
  let timer = 0;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => onInput(input.value.trim()), 250);
  });
  return h('div', { class: 'search' }, svg(icons.search), input);
}

// ---- Views ----
const views: Record<Section, (view: HTMLElement) => Promise<void>> = {
  async content(view) {
    await contentPage(view, { api, h, toast, act });
  },
  async world(view) {
    await worldView(view, {
      api,
      h,
      live: (render, seconds) => live(view, render, seconds),
      act,
      toast,
      openAccount,
    });
  },
  assets: (view) => assetsView(view),
  async overview(view) {
    const render = async () => {
      const o = await api<Overview>('/overview');
      setReports(o.reports);
      const tile = (label: string, value: string | number, cls = '') =>
        h('div', { class: 'tile ' + cls }, h('small', null, label), h('b', null, value));
      view.replaceChildren(
        h(
          'div',
          { class: 'tiles' },
          tile('Online now', o.online, 'accent'),
          tile('Accounts', number.format(o.accounts)),
          tile('Characters', number.format(o.characters)),
          tile('Administrators', o.admins),
          tile('Open reports', o.reports, o.reports ? 'warn' : ''),
          tile('Banned accounts', o.banned),
          tile('Up for', duration(o.uptime)),
          tile('Memory', bytes(o.memory)),
        ),
        h(
          'div',
          { class: 'two' },
          card(
            'Worlds',
            h(
              'div',
              null,
              ...o.worlds.map((w) =>
                h(
                  'div',
                  { class: 'world' },
                  h(
                    'h3',
                    null,
                    w.name,
                    h(
                      'span',
                      { class: 'badge online' },
                      w.channels.reduce((n, c) => n + c.players, 0) + ' online',
                    ),
                  ),
                  h(
                    'div',
                    { class: 'rates' },
                    ...(
                      [
                        ['EXP', w.rates.exp],
                        ['Mesos', w.rates.meso],
                        ['Drops', w.rates.drop],
                        ['Spawns', w.rates.spawn],
                      ] as const
                    ).map(([k, v]) => h('span', { class: 'rate' }, k + ' ', h('b', null, v + '×'))),
                  ),
                  w.ticker && h('p', { class: 'ticker' }, w.ticker),
                  h(
                    'div',
                    { class: 'channels' },
                    ...w.channels.map((c) =>
                      h(
                        'div',
                        { class: 'channel' },
                        h('b', null, 'Channel ' + c.index),
                        `${plural(c.players, 'player')} · ${plural(c.maps, 'map')} · ${plural(c.monsters, 'monster')}`,
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
          card(
            'Recent activity',
            o.recent.length
              ? h('ul', { class: 'activity' }, ...o.recent.map(activityItem))
              : h('p', { class: 'empty' }, 'No administrator actions yet.'),
            h('a', { class: 'btn small', href: '#audit' }, 'Audit log'),
          ),
        ),
      );
    };
    await render();
    live(view, render);
  },

  async players(view) {
    let filter = '';
    let players: Online[] = [];
    const body = h('div');
    const draw = () => {
      const shown = players.filter(
        (p) =>
          !filter || (p.name + ' ' + p.map + ' ' + p.job).toLowerCase().includes(filter.toLowerCase()),
      );
      $('subtitle').textContent = `${players.length} playing right now.`;
      body.replaceChildren(
        shown.length
          ? h(
              'div',
              { class: 'table-wrap' },
              h(
                'table',
                null,
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    h('th', null, 'Character'),
                    h('th', { class: 'num' }, 'Level'),
                    h('th', null, 'Job'),
                    h('th', null, 'Where'),
                    h('th', null, ''),
                  ),
                ),
                h(
                  'tbody',
                  null,
                  ...shown.map((p) =>
                    h(
                      'tr',
                      null,
                      h(
                        'td',
                        null,
                        h('span', { class: 'name' }, p.name),
                        ' ',
                        p.admin && h('span', { class: 'badge admin' }, 'Admin'),
                        p.muted > 0 && h('span', { class: 'badge muted-b' }, 'Muted'),
                      ),
                      h('td', { class: 'num' }, p.level),
                      h('td', null, p.job),
                      h(
                        'td',
                        null,
                        p.map,
                        h('span', { class: 'sub' }, `${p.world} · Channel ${p.channel}`),
                      ),
                      h(
                        'td',
                        { class: 'actions' },
                        h(
                          'button',
                          { class: 'btn small', type: 'button', onclick: () => inspector.player(p.id) },
                          'Inspect',
                        ),
                        h(
                          'button',
                          {
                            class: 'btn small',
                            type: 'button',
                            onclick: () =>
                              act(
                                () =>
                                  api<{ text: string }>(`/accounts/${p.account}`, {
                                    action: 'mute',
                                    minutes: 10,
                                  }),
                                () => load(),
                              ),
                          },
                          'Mute 10 min',
                        ),
                        confirmButton('Kick', () =>
                          act(
                            () => api<{ text: string }>(`/accounts/${p.account}`, { action: 'kick' }),
                            () => load(),
                          ),
                        ),
                        h(
                          'button',
                          {
                            class: 'btn small blue',
                            type: 'button',
                            onclick: () => openAccount(p.account),
                          },
                          'Manage',
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            )
          : h(
              'p',
              { class: 'empty' },
              players.length ? 'Nobody matches that search.' : 'Nobody is playing right now.',
            ),
      );
    };
    const load = async () => {
      players = (await api<{ players: Online[] }>('/players')).players;
      draw();
    };
    view.replaceChildren(
      h(
        'div',
        { class: 'toolbar' },
        searchBox('Filter by name, job or map', filter, (v) => {
          filter = v;
          draw();
        }),
      ),
      h('section', { class: 'card' }, body),
    );
    await load();
    live(view, load);
  },

  async accounts(view) {
    const params = new URLSearchParams(location.search);
    let search = params.get('q') ?? sessionStorage.getItem('accounts.q') ?? '';
    let offset = 0;
    const body = h('div');
    const load = async () => {
      const page = await api<{ total: number; rows: AccountRow[] }>(
        `/accounts?q=${encodeURIComponent(search)}&offset=${offset}`,
      );
      $('subtitle').textContent = search
        ? `${page.total} matching “${search}”.`
        : `${number.format(page.total)} accounts in all.`;
      fill(
        body,
        page.rows.length
          ? h(
              'div',
              { class: 'table-wrap' },
              h(
                'table',
                null,
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    h('th', null, 'Account'),
                    h('th', { class: 'num' }, 'Characters'),
                    h('th', null, 'Status'),
                    h('th', null, 'Joined'),
                    h('th', null, 'Last signed in'),
                  ),
                ),
                h(
                  'tbody',
                  null,
                  ...page.rows.map((a) =>
                    h(
                      'tr',
                      {
                        class: 'clickable',
                        tabindex: '0',
                        onclick: () => openAccount(a.id),
                        onkeydown: (e) => (e as KeyboardEvent).key === 'Enter' && openAccount(a.id),
                      },
                      h(
                        'td',
                        null,
                        h('span', { class: 'name' }, a.name),
                        h('span', { class: 'sub' }, '#' + a.id),
                      ),
                      h('td', { class: 'num' }, a.characters),
                      h('td', null, ...statusBadges(a)),
                      h(
                        'td',
                        null,
                        a.created ? time(a.created) : h('span', { class: 'sub' }, 'Unknown'),
                      ),
                      h('td', null, a.seen ? time(a.seen) : h('span', { class: 'sub' }, 'Unknown')),
                    ),
                  ),
                ),
              ),
            )
          : h('p', { class: 'empty' }, 'No accounts match that search.'),
        page.total > 50
          ? h(
              'div',
              { class: 'pager' },
              `Showing ${offset + 1}–${Math.min(offset + 50, page.total)} of ${page.total}`,
              h(
                'div',
                { class: 'row' },
                h(
                  'button',
                  {
                    class: 'btn small',
                    type: 'button',
                    disabled: offset === 0,
                    onclick: () => ((offset -= 50), load()),
                  },
                  'Previous',
                ),
                h(
                  'button',
                  {
                    class: 'btn small',
                    type: 'button',
                    disabled: offset + 50 >= page.total,
                    onclick: () => ((offset += 50), load()),
                  },
                  'Next',
                ),
              ),
            )
          : null,
      );
    };
    reloadAccounts = load;
    view.replaceChildren(
      h(
        'div',
        { class: 'toolbar' },
        searchBox('Search accounts or character names', search, (v) => {
          search = v;
          sessionStorage.setItem('accounts.q', v);
          offset = 0;
          void load();
        }),
      ),
      h('section', { class: 'card' }, body),
    );
    await load();
  },

  async reports(view) {
    const load = async () => {
      const { reports } = await api<{ reports: Report[] }>('/reports');
      setReports(reports.length);
      $('subtitle').textContent = reports.length
        ? `${reports.length} waiting for someone to look at them.`
        : 'Nothing waiting.';
      view.replaceChildren(
        reports.length
          ? h(
              'div',
              { class: 'reports' },
              ...reports.map((r) =>
                h(
                  'article',
                  { class: 'report' },
                  h(
                    'div',
                    null,
                    h(
                      'b',
                      null,
                      `${r.author ?? 'Someone'} reported ${r.target ?? 'a deleted character'}`,
                    ),
                    ' ',
                    h('span', { class: 'badge' }, reportTypes[r.type] ?? 'Report'),
                  ),
                  h('p', null, r.description || h('i', { class: 'sub' }, 'No description.')),
                  h('small', { class: 'sub' }, time(r.at)),
                  h(
                    'div',
                    { class: 'report-actions' },
                    r.target &&
                      h(
                        'button',
                        {
                          class: 'btn small',
                          type: 'button',
                          onclick: () => {
                            sessionStorage.setItem('accounts.q', r.target!);
                            location.hash = 'accounts';
                          },
                        },
                        'Find ' + r.target,
                      ),
                    h(
                      'button',
                      {
                        class: 'btn small primary',
                        type: 'button',
                        onclick: () =>
                          act(
                            () => api<{ text: string }>(`/reports/${r.id}/resolve`, {}),
                            () => load(),
                          ),
                      },
                      'Resolve',
                    ),
                  ),
                ),
              ),
            )
          : card('Reports', h('p', { class: 'empty' }, 'No open reports. Nice and quiet.')),
      );
    };
    await load();
    live(view, load, 15);
  },

  async audit(view) {
    let search = '';
    let entries: Audit[] = [];
    const body = h('div');
    const more = h('button', { class: 'btn small', type: 'button' }, 'Load older entries');
    const draw = () =>
      body.replaceChildren(
        entries.length
          ? h(
              'div',
              { class: 'table-wrap' },
              h(
                'table',
                null,
                h(
                  'thead',
                  null,
                  h(
                    'tr',
                    null,
                    h('th', null, 'When'),
                    h('th', null, 'Who'),
                    h('th', null, 'Action'),
                    h('th', null, 'Details'),
                  ),
                ),
                h(
                  'tbody',
                  null,
                  ...entries.map((e) =>
                    h(
                      'tr',
                      null,
                      h(
                        'td',
                        { title: when.format(e.at) },
                        h('span', { class: 'sub' }, when.format(e.at)),
                      ),
                      h('td', { class: 'name' }, e.actor),
                      h(
                        'td',
                        null,
                        h('span', { class: 'chip ' + e.action.replace(/\W/g, '') }, e.action),
                      ),
                      h('td', null, e.detail),
                    ),
                  ),
                ),
              ),
            )
          : h(
              'p',
              { class: 'empty' },
              search ? 'Nothing matches that search.' : 'No administrator actions yet.',
            ),
      );
    const load = async (older = false) => {
      const before = older ? (entries.at(-1)?.id ?? 0) : 0;
      const page = (
        await api<{ entries: Audit[] }>(`/audit?q=${encodeURIComponent(search)}&before=${before}`)
      ).entries;
      entries = older ? [...entries, ...page] : page;
      more.hidden = page.length < 100;
      draw();
    };
    more.addEventListener(
      'click',
      () => void load(true).catch(() => toast('Could not load more.', true)),
    );
    view.replaceChildren(
      h(
        'div',
        { class: 'toolbar' },
        searchBox('Search by admin, action or details', search, (v) => {
          search = v;
          void load();
        }),
      ),
      h('section', { class: 'card' }, body, h('div', { class: 'pager' }, h('span'), more)),
    );
    await load();
  },

  async settings(view) {
    const { worlds } = await api<{ worlds: WorldSettings[]; labels: Record<string, string> }>(
      '/settings',
    );
    let selected = worlds[0]!.world;
    const save = (key: string, value: SettingValue) =>
      act(
        () =>
          api<{ text: string; warning?: string; settings: WorldSettings }>('/settings', {
            world: selected,
            key,
            value,
          }),
        (r) => {
          if (r.warning) toast(r.warning, true);
          const i = worlds.findIndex((w) => w.world === r.settings.world);
          worlds[i] = r.settings;
          // Server-wide rules are the same in every world.
          for (const w of worlds) for (const k of serverKeys) w.values[k] = r.settings.values[k]!;
          draw();
        },
      );
    const serverKeys = ['EnableAutoRegister', 'EnableMultiLeveling', 'RequireJobTrials'];
    const draw = () => {
      const w = worlds.find((x) => x.world === selected)!;
      const v = w.values;
      const rate = (key: string, label: string, hint: string) => {
        const input = h('input', {
          type: 'number',
          min: '0',
          max: '1000',
          step: '0.1',
          value: String(v[key]),
          'aria-label': label,
        });
        const apply = () => {
          const n = Number(input.value);
          if (input.value === '' || !Number.isFinite(n))
            return toast(label + ' must be a number.', true);
          if (n !== v[key]) void save(key, n);
        };
        input.addEventListener('change', apply);
        input.addEventListener('keydown', (e) => e.key === 'Enter' && apply());
        return h(
          'div',
          { class: 'setting-row', 'data-setting': key },
          h('div', null, h('b', null, label), h('small', null, hint)),
          h(
            'div',
            { class: 'row' },
            h(
              'div',
              { class: 'presets' },
              ...[1, 2, 5, 10].map((n) =>
                h(
                  'button',
                  {
                    class: 'btn small' + (v[key] === n ? ' blue' : ''),
                    type: 'button',
                    onclick: () => v[key] !== n && save(key, n),
                  },
                  n + '×',
                ),
              ),
            ),
            h('div', { class: 'rate-input' }, input, '×'),
          ),
        );
      };
      // What one NX of Cash Shop points costs, in mesos.
      const price = () => {
        const key = 'NxPrice',
          label = 'NX price';
        const input = h('input', {
          type: 'number',
          min: '1',
          max: '1000000',
          step: '1',
          value: String(v[key]),
          'aria-label': 'Mesos per NX',
        });
        const apply = () => {
          const n = Math.round(Number(input.value));
          if (input.value === '' || !(n >= 1)) return toast(label + ' must be at least 1.', true);
          if (n !== v[key]) void save(key, n);
        };
        input.addEventListener('change', apply);
        input.addEventListener('keydown', (e) => e.key === 'Enter' && apply());
        return h(
          'div',
          { class: 'setting-row', 'data-setting': key },
          h(
            'div',
            null,
            h('b', null, label),
            h('small', null, 'Mesos one NX of Cash Shop points costs.'),
          ),
          h(
            'div',
            { class: 'row' },
            h(
              'div',
              { class: 'presets' },
              ...[10, 100, 1000].map((n) =>
                h(
                  'button',
                  {
                    class: 'btn small' + (v[key] === n ? ' blue' : ''),
                    type: 'button',
                    onclick: () => v[key] !== n && save(key, n),
                  },
                  n.toLocaleString(),
                ),
              ),
            ),
            h('div', { class: 'rate-input' }, input, 'mesos'),
          ),
        );
      };
      const toggle = (key: string, label: string, hint: string) =>
        h(
          'div',
          { class: 'setting-row', 'data-setting': key },
          h('div', null, h('b', null, label), h('small', null, hint)),
          h('button', {
            class: 'switch',
            type: 'button',
            role: 'switch',
            'aria-checked': String(!!v[key]),
            'aria-label': label,
            onclick: () => save(key, !v[key]),
          }),
        );
      const ticker = h('input', {
        'data-setting': 'TickerMessage',
        value: String(v.TickerMessage ?? ''),
        maxlength: '200',
        placeholder: 'No ticker message',
        'aria-label': 'Ticker message',
      });
      const message = h('textarea', {
        maxlength: '180',
        placeholder: 'Message for everyone in ' + w.name,
        'aria-label': 'Announcement',
      });
      if (view.isConnected)
        $('top-tools').replaceChildren(
          worlds.length > 1
            ? h(
                'div',
                { class: 'tabs', role: 'tablist' },
                ...worlds.map((x) =>
                  h(
                    'button',
                    {
                      type: 'button',
                      role: 'tab',
                      'aria-selected': String(x.world === selected),
                      onclick: () => ((selected = x.world), draw()),
                    },
                    x.name,
                  ),
                ),
              )
            : h('span', { class: 'badge' }, w.name),
        );
      fill(
        view,
        !w.saved &&
          h(
            'p',
            { class: 'note' },
            'This server has no settings file to write to, so changes last until it restarts.',
          ),
        h(
          'div',
          { class: 'two wide-left' },
          h(
            'div',
            { class: 'grid' },
            card(
              'Rates in ' + w.name,
              h(
                'div',
                null,
                rate('ExperienceRate', 'EXP', 'Experience from monsters and quests.'),
                rate('MesoRate', 'Mesos', 'Mesos dropped by monsters and boxes.'),
                rate('DropRate', 'Drops', 'How often monsters drop items.'),
                rate('SpawnRate', 'Spawns', 'How fast monsters come back. 0 stops respawns.'),
                price(),
              ),
            ),
            card(
              'Rules',
              h(
                'div',
                null,
                toggle(
                  'EnableCharacterCreation',
                  'Character creation',
                  'Players can make new characters in ' + w.name + '.',
                ),
                toggle(
                  'EnableAutoRegister',
                  'Sign-up on first sign-in',
                  'A new name and password makes an account. Server-wide.',
                ),
                toggle(
                  'EnableMultiLeveling',
                  'Multi-levelling',
                  'Big EXP gains can raise several levels at once. Server-wide.',
                ),
                toggle(
                  'RequireJobTrials',
                  'Job trials',
                  'Job advancements need their specialist trials. Server-wide.',
                ),
              ),
            ),
          ),
          h(
            'div',
            { class: 'grid' },
            card(
              'Ticker',
              h(
                'div',
                { class: 'body grid' },
                h(
                  'p',
                  { class: 'muted' },
                  'Scrolls across the top of every player’s screen in ' + w.name + '.',
                ),
                ticker,
                h(
                  'div',
                  { class: 'row' },
                  h(
                    'button',
                    {
                      class: 'btn primary',
                      type: 'button',
                      onclick: () => save('TickerMessage', ticker.value),
                    },
                    'Save ticker',
                  ),
                  h(
                    'button',
                    { class: 'btn', type: 'button', onclick: () => save('TickerMessage', '') },
                    'Clear',
                  ),
                ),
              ),
            ),
            card(
              'Announcement',
              h(
                'div',
                { class: 'body grid' },
                h(
                  'p',
                  { class: 'muted' },
                  'Shows once as a gold banner to everyone playing in ' + w.name + ' now.',
                ),
                message,
                h(
                  'div',
                  { class: 'row' },
                  h(
                    'button',
                    {
                      class: 'btn blue',
                      type: 'button',
                      onclick: () => {
                        if (!message.value.trim()) return toast('Type a message first.', true);
                        void act(
                          () =>
                            api<{ text: string }>('/broadcast', {
                              world: selected,
                              text: message.value,
                            }),
                          () => (message.value = ''),
                        );
                      },
                    },
                    'Send announcement',
                  ),
                ),
              ),
            ),
          ),
        ),
      );
    };
    draw();
    const key = new URLSearchParams(location.hash.split('?')[1]).get('key');
    if (key) {
      const row = [...view.querySelectorAll<HTMLElement>('[data-setting]')].find(
        (el) => el.dataset.setting === key,
      );
      row?.scrollIntoView({ block: 'center' });
      (row?.querySelector<HTMLElement>('input,[role=switch]') ?? row)?.focus({ preventScroll: true });
    }
  },
};
let reloadAccounts: (() => Promise<void>) | undefined;
function setReports(n: number) {
  if (n === reportCount) return;
  reportCount = n;
  buildNav();
  for (const a of $('nav').querySelectorAll('a'))
    if (a.dataset.id === current()) a.setAttribute('aria-current', 'page');
}
function activityItem(e: Audit) {
  return h(
    'li',
    null,
    h('span', { class: 'chip ' + e.action.replace(/\W/g, '') }, e.action),
    h('span', null, h('b', null, e.actor), ' ', e.detail),
    h('small', { title: when.format(e.at) }, ago(e.at)),
  );
}
function statusBadges(a: AccountRow) {
  const out: Node[] = [];
  if (a.online) out.push(h('span', { class: 'badge online' }, 'Online'));
  if (a.admin) out.push(h('span', { class: 'badge admin' }, 'Admin'));
  if (isBanned(a)) out.push(h('span', { class: 'badge banned', title: a.banReason }, 'Banned'));
  if (a.muted > Date.now()) out.push(h('span', { class: 'badge muted-b' }, 'Muted'));
  if (!out.length) out.push(h('span', { class: 'badge' }, 'Player'));
  return out;
}

// ---- Account drawer ----
interface Detail {
  account: AccountRow;
  characters: CharacterRow[];
}
async function openAccount(id: number) {
  const drawer = $<HTMLDialogElement>('drawer');
  const render = (d: Detail) => {
    const a = d.account;
    const change = (body: Record<string, unknown>) =>
      act(
        () => api<Detail & { text: string }>(`/accounts/${a.id}`, body),
        (r) => {
          render(r);
          void reloadAccounts?.();
        },
      );
    const banMinutes = h(
      'select',
      { 'aria-label': 'Ban length' },
      ...[
        ['60', '1 hour'],
        ['1440', '1 day'],
        ['10080', '7 days'],
        ['43200', '30 days'],
        ['0', 'For good'],
      ].map(([value, label]) => h('option', { value: value! }, label)),
    );
    const reason = h('input', {
      placeholder: 'Reason (shown to them)',
      maxlength: '120',
      'aria-label': 'Ban reason',
    });
    const muteMinutes = h(
      'select',
      { 'aria-label': 'Mute length' },
      ...[
        ['10', '10 minutes'],
        ['60', '1 hour'],
        ['1440', '1 day'],
      ].map(([value, label]) => h('option', { value: value! }, label)),
    );
    const password = h('input', {
      type: 'password',
      placeholder: 'New password (6+ characters)',
      autocomplete: 'new-password',
      minlength: '6',
      maxlength: '128',
      'aria-label': 'New password',
    });
    const banned = isBanned(a);
    const muted = a.muted > Date.now();
    drawer.replaceChildren(
      h(
        'div',
        { class: 'drawer-head' },
        h(
          'div',
          null,
          h('h2', { id: 'drawer-title' }, a.name),
          h('span', { class: 'sub' }, 'Account #' + a.id),
          h('div', { class: 'badges' }, ...statusBadges(a)),
        ),
        h(
          'button',
          { class: 'close', type: 'button', 'aria-label': 'Close', onclick: () => drawer.close() },
          '×',
        ),
      ),
      h(
        'div',
        { class: 'drawer-body' },
        h(
          'div',
          { class: 'facts' },
          h(
            'div',
            null,
            h('small', null, 'Joined'),
            h('b', null, a.created ? time(a.created) : 'Unknown'),
          ),
          h(
            'div',
            null,
            h('small', null, 'Last signed in'),
            h('b', null, a.seen ? time(a.seen) : 'Unknown'),
          ),
          h('div', null, h('small', null, 'Characters'), h('b', null, a.characters)),
        ),
        banned &&
          h(
            'p',
            { class: 'note' },
            `Banned ${until(a.banned)}${a.banReason ? ': ' + a.banReason : '.'}`,
          ),
        muted && h('p', { class: 'note' }, `Muted ${until(a.muted)}.`),
        card(
          'Characters',
          d.characters.length
            ? h(
                'div',
                { class: 'table-wrap' },
                h(
                  'table',
                  null,
                  h(
                    'thead',
                    null,
                    h(
                      'tr',
                      null,
                      h('th', null, 'Name'),
                      h('th', { class: 'num' }, 'Level'),
                      h('th', null, 'Where'),
                      h('th', { class: 'num' }, 'Mesos'),
                    ),
                  ),
                  h(
                    'tbody',
                    null,
                    ...d.characters.map((c) =>
                      h(
                        'tr',
                        null,
                        h(
                          'td',
                          null,
                          h('span', { class: 'name' }, c.name),
                          ' ',
                          c.online > 0 && h('span', { class: 'badge online' }, 'Ch ' + c.online),
                          h('span', { class: 'sub' }, c.job),
                          h(
                            'button',
                            {
                              class: 'btn small',
                              type: 'button',
                              onclick: () => {
                                drawer.close();
                                inspector.player(c.id);
                              },
                            },
                            'Inspect',
                          ),
                        ),
                        h('td', { class: 'num' }, c.level),
                        h('td', null, c.map, h('span', { class: 'sub' }, c.world)),
                        h('td', { class: 'num' }, number.format(c.meso)),
                      ),
                    ),
                  ),
                ),
              )
            : h('p', { class: 'empty' }, 'No characters yet.'),
        ),
        card(
          'Actions',
          h(
            'div',
            null,
            h(
              'div',
              { class: 'action' },
              h('h3', null, 'Role'),
              h(
                'p',
                null,
                a.admin
                  ? 'Administrators can use the Admin window in the game and this portal.'
                  : 'Make this account an administrator to give it the Admin window and this portal.',
              ),
              h(
                'div',
                { class: 'row' },
                a.admin
                  ? confirmButton(
                      'Remove administrator',
                      () => change({ action: 'unadmin' }),
                      'btn danger',
                    )
                  : confirmButton(
                      'Make administrator',
                      () => change({ action: 'admin' }),
                      'btn primary',
                    ),
              ),
            ),
            a.online &&
              h(
                'div',
                { class: 'action' },
                h('h3', null, 'Disconnect'),
                h('p', null, 'Sends them back to the sign-in screen. They can sign in again.'),
                h(
                  'div',
                  { class: 'row' },
                  confirmButton('Kick now', () => change({ action: 'kick' }), 'btn danger'),
                ),
              ),
            h(
              'div',
              { class: 'action' },
              h('h3', null, 'Chat'),
              h(
                'p',
                null,
                muted ? 'They cannot chat right now.' : 'Stop them from chatting for a while.',
              ),
              h(
                'div',
                { class: 'row' },
                muteMinutes,
                h(
                  'button',
                  {
                    class: 'btn',
                    type: 'button',
                    onclick: () => change({ action: 'mute', minutes: Number(muteMinutes.value) }),
                  },
                  'Mute',
                ),
                muted &&
                  h(
                    'button',
                    { class: 'btn', type: 'button', onclick: () => change({ action: 'unmute' }) },
                    'Unmute',
                  ),
              ),
            ),
            h(
              'div',
              { class: 'action' },
              h('h3', null, 'Ban'),
              h('p', null, 'Signs them out and stops them signing in. The reason is shown to them.'),
              h(
                'div',
                { class: 'row' },
                banMinutes,
                reason,
                confirmButton(
                  'Ban',
                  () =>
                    change({
                      action: 'ban',
                      minutes: Number(banMinutes.value),
                      reason: reason.value.trim(),
                    }),
                  'btn danger',
                ),
                banned &&
                  h(
                    'button',
                    { class: 'btn', type: 'button', onclick: () => change({ action: 'unban' }) },
                    'Lift ban',
                  ),
              ),
            ),
            h(
              'div',
              { class: 'action' },
              h('h3', null, 'Password'),
              h('p', null, 'Set a new password, for a player who is locked out.'),
              h(
                'div',
                { class: 'row' },
                password,
                h(
                  'button',
                  {
                    class: 'btn',
                    type: 'button',
                    onclick: () => {
                      if (password.value.length < 6)
                        return toast('Passwords need at least 6 characters.', true);
                      void change({ action: 'password', password: password.value });
                      password.value = '';
                    },
                  },
                  'Set password',
                ),
              ),
            ),
          ),
        ),
      ),
    );
  };
  try {
    render(await api<Detail>(`/accounts/${id}`));
    if (!drawer.open) drawer.showModal();
  } catch (e) {
    if (e instanceof Unauthorized) return signedOut();
    toast((e as Error).message, true);
  }
}

// ---- Assets ----
interface AssetTotals {
  total: number;
  replaced: number;
  active: number;
  keptOld: number;
  seen: number;
  seenReplaced: number;
}
interface AssetSummary {
  folder: string;
  writable: boolean;
  scanned: number;
  files: number;
  strays: string[];
  totals: AssetTotals;
  categories: (AssetTotals & { id: string; label: string; images: number; sounds: number })[];
}
interface Decision {
  use?: 'new' | 'old';
  note?: string;
  by?: string;
  updated?: number;
}
interface GroupRow {
  id: string;
  label: string;
  category: string;
  count: number;
  replaced: number;
  active: number;
  keptOld: number;
  seen: number;
  seenMissing: number;
  hits: number;
  notes: number;
  decision: Decision;
  preview: { path: string; kind: 'image' | 'sound'; w: number; h: number };
}
interface AssetRow {
  path: string;
  kind: 'image' | 'sound';
  w: number;
  h: number;
  replaced: boolean;
  active: boolean;
  keptOld: boolean;
  seen: boolean;
  hits: number;
  decision: Decision;
  replacement?: {
    ext: string;
    bytes: number;
    width?: number;
    height?: number;
    modified: number;
    scale?: number;
  };
}
const assetFilters = [
  ['', 'All assets'],
  ['missing', 'Still needs art'],
  ['seen-missing', 'Seen by players, needs art'],
  ['replaced', 'Has a replacement'],
  ['kept', 'Kept original'],
  ['seen', 'Seen by players'],
  ['unseen', 'Never seen'],
  ['noted', 'Has notes'],
] as const;
const assetState = { category: '', filter: '', q: '', sort: 'name', offset: 0 };
const fileUrl = (side: 'original' | 'replacement', path: string, bust = 0) =>
  `/admin/api/assets/file/${side}/${path.split('/').map(encodeURIComponent).join('/')}${bust ? '?v=' + bust : ''}`;
/** Pixel art scaled by whole steps to fill a box, so originals stay crisp and both sides match. */
function fitStyle(w: number, h: number, boxW: number, boxH: number) {
  if (!w || !h) return '';
  const k = Math.min(boxW / w, boxH / h, 6);
  const step = k >= 1 ? Math.floor(k) : k;
  return `width:${Math.round(w * step)}px;height:${Math.round(h * step)}px`;
}
const pct = (n: number, of: number) => (of ? Math.round((n / of) * 1000) / 10 : 0);
/** A bar showing how much of something is redrawn, with what players have seen beneath it. */
function meter(done: number, of: number, label = true) {
  const p = pct(done, of);
  return h(
    'div',
    { class: 'meter', title: `${number.format(done)} of ${number.format(of)}` },
    h('span', { class: 'meter-bar' }, h('i', { style: `width:${Math.min(100, p)}%` })),
    label && h('b', null, done && p < 0.1 ? '<0.1%' : p + '%'),
  );
}
function exportLink(params: Record<string, string>, text = 'Download work list') {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v));
  return h(
    'a',
    { class: 'btn small', href: '/admin/api/assets/export?' + q, download: 'razzle-assets.json' },
    text,
  );
}
/** Choose which art a group or asset uses: inherit, ours, or the original. */
function decisionPicker(
  current: Decision['use'],
  inherit: string,
  pick: (use: Decision['use'] | null) => void,
) {
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Which art to use' });
  for (const [use, label] of [
    [null, inherit],
    ['new', 'Use ours'],
    ['old', 'Keep original'],
  ] as const) {
    const b = h('button', { type: 'button', onclick: () => pick(use) }, label);
    b.setAttribute('aria-pressed', String((current ?? null) === use));
    seg.append(b);
  }
  return seg;
}
async function assetsView(view: HTMLElement) {
  const summary = await api<AssetSummary>('/assets');
  const t = summary.totals;
  const tile = (label: string, value: string, sub: string, cls = '') =>
    h(
      'div',
      { class: 'tile ' + cls },
      h('small', null, label),
      h('b', null, value),
      h('span', { class: 'tile-sub' }, sub),
    );
  const groups = h('div', { class: 'asset-grid' });
  const pager = h('div');
  const category = h(
    'select',
    { 'aria-label': 'Category' },
    h('option', { value: '' }, 'Every category'),
    ...summary.categories.map((c) => h('option', { value: c.id }, c.label)),
  );
  category.value = assetState.category;
  const filter = h(
    'select',
    { 'aria-label': 'Show' },
    ...assetFilters.map(([v, l]) => h('option', { value: v }, l)),
  );
  filter.value = assetState.filter;
  const sort = h(
    'select',
    { 'aria-label': 'Sort' },
    h('option', { value: 'name' }, 'Archive order'),
    h('option', { value: 'seen' }, 'Most seen first'),
  );
  sort.value = assetState.sort;
  const loadGroups = async () => {
    const q = new URLSearchParams({
      category: assetState.category,
      filter: assetState.filter,
      q: assetState.q,
      sort: assetState.sort,
      offset: String(assetState.offset),
      limit: '48',
    });
    const page = await api<{ total: number; rows: GroupRow[] }>('/assets/groups?' + q);
    fill(
      groups,
      ...page.rows.map((g) =>
        h(
          'button',
          {
            class: 'asset-card',
            type: 'button',
            onclick: () => openGroup(g.id, () => void loadGroups()),
          },
          h(
            'span',
            { class: 'thumb' },
            g.preview.kind === 'image'
              ? h('img', {
                  src: fileUrl('original', g.preview.path),
                  alt: '',
                  loading: 'lazy',
                  style: fitStyle(g.preview.w, g.preview.h, 170, 104),
                })
              : svg(
                  '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
                ),
            g.active ? h('span', { class: 'flag ours' }, 'Ours') : null,
          ),
          h('span', { class: 'asset-name' }, g.label),
          h('span', { class: 'sub mono' }, g.id),
          meter(g.replaced, g.count),
          h(
            'span',
            { class: 'asset-meta' },
            `${g.replaced}/${g.count} redrawn`,
            g.seen ? h('span', { class: 'badge online' }, 'Seen') : null,
            g.decision.use === 'old' ? h('span', { class: 'badge muted-b' }, 'Original kept') : null,
            g.notes ? h('span', { class: 'badge' }, 'Notes') : null,
          ),
        ),
      ),
    );
    if (!page.rows.length) fill(groups, h('p', { class: 'empty' }, 'Nothing matches.'));
    fill(
      pager,
      page.total > 48 &&
        h(
          'div',
          { class: 'pager' },
          `Showing ${assetState.offset + 1}–${Math.min(assetState.offset + 48, page.total)} of ${number.format(page.total)} groups`,
          h(
            'span',
            null,
            h(
              'button',
              {
                class: 'btn small',
                type: 'button',
                disabled: assetState.offset === 0,
                onclick: () => {
                  assetState.offset = Math.max(0, assetState.offset - 48);
                  void loadGroups();
                },
              },
              'Previous',
            ),
            h(
              'button',
              {
                class: 'btn small',
                type: 'button',
                disabled: assetState.offset + 48 >= page.total,
                onclick: () => {
                  assetState.offset += 48;
                  void loadGroups();
                },
              },
              'Next',
            ),
          ),
        ),
    );
  };
  const changed = () => {
    assetState.category = category.value;
    assetState.filter = filter.value;
    assetState.sort = sort.value;
    assetState.offset = 0;
    void loadGroups();
  };
  category.onchange = filter.onchange = sort.onchange = changed;
  if (view.isConnected)
    $('top-tools').replaceChildren(
      h(
        'button',
        {
          class: 'btn small',
          type: 'button',
          onclick: () =>
            act(
              () => api<{ text: string }>('/assets/rescan', {}),
              () => void show(),
            ),
        },
        'Rescan folder',
      ),
      exportLink({ filter: 'seen-missing' }, 'Work list: seen, needs art'),
    );
  fill(
    view,
    h(
      'div',
      { class: 'tiles' },
      tile('Client assets', number.format(t.total), `${summary.categories.length} categories`),
      tile(
        'Redrawn',
        t.replaced && pct(t.replaced, t.total) < 0.1 ? '<0.1%' : pct(t.replaced, t.total) + '%',
        `${number.format(t.replaced)} have a replacement`,
        'accent',
      ),
      tile('Seen by players', number.format(t.seen), 'since tracking began'),
      tile(
        'Seen and redrawn',
        pct(t.seenReplaced, t.seen) + '%',
        `${number.format(t.seen - t.seenReplaced)} seen assets still original`,
        t.seen > t.seenReplaced ? 'warn' : 'accent',
      ),
      tile('Original kept', number.format(t.keptOld), 'replacement exists, switched off'),
    ),
    h(
      'p',
      { class: 'folder-line' },
      'Replacements are read from ',
      h('code', null, summary.folder),
      ` (${number.format(summary.files)} file${summary.files === 1 ? '' : 's'}, scanned ${ago(summary.scanned)}). `,
      'Name each file after the asset path, such as ',
      h('code', null, 'Mob/0100100.img/stand/0.png'),
      '. PNG, WebP, AVIF and SVG images and MP3, OGG and WAV sounds are picked up; any resolution works.',
      !summary.writable &&
        h('b', { class: 'warn-text' }, ' The folder is read-only, so decisions last until restart.'),
    ),
    summary.strays.length > 0 &&
      h(
        'p',
        { class: 'note' },
        `${summary.strays.length} file${summary.strays.length === 1 ? '' : 's'} match no client asset, usually a typo in the name: `,
        h('code', null, summary.strays.slice(0, 5).join(', ')),
        summary.strays.length > 5 ? '…' : '',
      ),
    card(
      'By category',
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          null,
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              h('th', null, 'Category'),
              h('th', { class: 'num' }, 'Assets'),
              h('th', null, 'Redrawn'),
              h('th', null, 'Seen by players, redrawn'),
              h('th', null, ''),
            ),
          ),
          h(
            'tbody',
            null,
            ...summary.categories.map((c) =>
              h(
                'tr',
                {
                  class: 'clickable',
                  tabindex: '0',
                  onclick: () => {
                    category.value = c.id;
                    changed();
                    groups.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  },
                },
                h('td', null, h('span', { class: 'name' }, c.label), h('span', { class: 'sub' }, c.id)),
                h('td', { class: 'num' }, number.format(c.total)),
                h('td', null, meter(c.replaced, c.total)),
                h(
                  'td',
                  null,
                  c.seen ? meter(c.seenReplaced, c.seen) : h('span', { class: 'sub' }, 'Not seen yet'),
                ),
                h('td', null, exportLink({ category: c.id, filter: 'missing' }, 'Work list')),
              ),
            ),
          ),
        ),
      ),
    ),
    h(
      'div',
      { class: 'toolbar assets-toolbar' },
      searchBox('Find by name or path, such as Snail or 0100100', assetState.q, (v) => {
        assetState.q = v;
        assetState.offset = 0;
        void loadGroups();
      }),
      category,
      filter,
      sort,
    ),
    groups,
    pager,
  );
  await loadGroups();
}
async function openGroup(id: string, changed: () => void) {
  const drawer = $<HTMLDialogElement>('drawer');
  const bust = Date.now();
  let shown = 120;
  const render = (g: GroupRow & { assets: AssetRow[] }) => {
    const decide = (
      target: 'asset' | 'group',
      key: string,
      use: Decision['use'] | null,
      note?: string,
    ) =>
      act(
        () =>
          api<{ text: string }>('/assets/decide', {
            target,
            id: key,
            use,
            ...(note !== undefined && { note }),
          }),
        async () => {
          render(await api('/assets/group?id=' + encodeURIComponent(id)));
          changed();
        },
      );
    const note = h('textarea', {
      rows: '2',
      maxlength: '500',
      placeholder: 'Notes for whoever draws this group',
    });
    note.value = g.decision.note ?? '';
    const tail = (path: string) => path.slice(g.id.length + 1) || path.split('/').pop()!;
    const list = h('div', { class: 'asset-pairs' });
    const draw = () =>
      fill(
        list,
        ...g.assets.slice(0, shown).map((a) =>
          h(
            'div',
            { class: 'pair' + (a.active ? ' is-ours' : '') },
            h(
              'div',
              { class: 'pair-head' },
              h('b', { class: 'mono' }, tail(a.path)),
              a.seen && h('span', { class: 'badge online' }, a.hits + ' seen'),
            ),
            a.kind === 'image'
              ? h(
                  'div',
                  { class: 'pair-art' },
                  h(
                    'figure',
                    null,
                    h(
                      'span',
                      { class: 'thumb' },
                      h('img', {
                        src: fileUrl('original', a.path),
                        alt: 'Original',
                        loading: 'lazy',
                        style: fitStyle(a.w, a.h, 150, 124),
                      }),
                    ),
                    h('figcaption', null, `Original · ${a.w}×${a.h}`),
                  ),
                  h(
                    'figure',
                    null,
                    a.replacement
                      ? h(
                          'span',
                          { class: 'thumb' },
                          h('img', {
                            src: fileUrl('replacement', a.path, bust),
                            alt: 'Ours',
                            loading: 'lazy',
                            // Drawn in the original's box, as the game draws it.
                            style: fitStyle(a.w, a.h, 150, 124),
                          }),
                        )
                      : h('span', { class: 'thumb missing' }, 'Needs art'),
                    h(
                      'figcaption',
                      null,
                      a.replacement
                        ? `Ours · ${a.replacement.ext.toUpperCase()}${a.replacement.width ? ` ${a.replacement.width}×${a.replacement.height}` : ''}${a.replacement.scale ? ` (${a.replacement.scale}×)` : ''}`
                        : 'No replacement',
                    ),
                  ),
                )
              : h(
                  'div',
                  { class: 'pair-sound' },
                  h('small', null, 'Original'),
                  h('audio', { controls: true, preload: 'none', src: fileUrl('original', a.path) }),
                  h('small', null, a.replacement ? 'Ours' : 'No replacement yet'),
                  a.replacement &&
                    h('audio', {
                      controls: true,
                      preload: 'none',
                      src: fileUrl('replacement', a.path, bust),
                    }),
                ),
            a.replaced &&
              decisionPicker(a.decision.use, 'As group', (use) => decide('asset', a.path, use)),
          ),
        ),
        g.assets.length > shown &&
          h(
            'button',
            {
              class: 'btn wide',
              type: 'button',
              onclick: () => {
                shown += 240;
                draw();
              },
            },
            `Show ${Math.min(240, g.assets.length - shown)} more of ${g.assets.length}`,
          ),
      );
    draw();
    drawer.replaceChildren(
      h(
        'div',
        { class: 'drawer-head' },
        h('div', null, h('h2', { id: 'drawer-title' }, g.label), h('span', { class: 'sub mono' }, g.id)),
        h(
          'button',
          { class: 'close', type: 'button', 'aria-label': 'Close', onclick: () => drawer.close() },
          '×',
        ),
      ),
      h(
        'div',
        { class: 'drawer-body' },
        h(
          'div',
          { class: 'facts' },
          h('div', null, h('small', null, 'Assets'), h('b', null, g.count)),
          h(
            'div',
            null,
            h('small', null, 'Redrawn'),
            h('b', null, `${g.replaced} (${pct(g.replaced, g.count)}%)`),
          ),
          h(
            'div',
            null,
            h('small', null, 'Seen by players'),
            h('b', null, `${g.seen} · ${number.format(g.hits)} times`),
          ),
        ),
        card(
          'This group',
          h(
            'div',
            { class: 'body stack' },
            h(
              'p',
              { class: 'muted' },
              'Use our art for every asset here that has a replacement, or keep the originals while the set is unfinished.',
            ),
            decisionPicker(g.decision.use, 'Default (ours)', (use) => decide('group', g.id, use)),
            note,
            h(
              'div',
              { class: 'row' },
              h(
                'button',
                {
                  class: 'btn small blue',
                  type: 'button',
                  onclick: () => decide('group', g.id, g.decision.use ?? null, note.value),
                },
                'Save note',
              ),
              exportLink({ group: g.id }, 'Download this group’s work list'),
              g.decision.by &&
                h(
                  'span',
                  { class: 'sub' },
                  `Last change by ${g.decision.by}${g.decision.updated ? ', ' + ago(g.decision.updated) : ''}`,
                ),
            ),
          ),
        ),
        list,
      ),
    );
  };
  try {
    render(await api('/assets/group?id=' + encodeURIComponent(id)));
    if (!drawer.open) drawer.showModal();
  } catch (e) {
    if (e instanceof Unauthorized) return signedOut();
    toast((e as Error).message, true);
  }
}

// ---- Sign in and out ----
const inspector = installInspector({
  api,
  h,
  sections,
  openAccount,
  toast,
  unauthorized: (e) => {
    if (e instanceof Unauthorized) signedOut();
  },
});
function signedOut() {
  inspector.close();
  reloadAccounts = undefined;
  $('view').replaceWith(h('div', { id: 'view' }));
  clearInterval(refresh);
  $<HTMLDialogElement>('drawer').close();
  $('app').hidden = true;
  $('signin').hidden = false;
  document.title = 'Sign in · RazzleServer Admin';
  $<HTMLInputElement>('signin-name').focus();
}
function signedIn(name: string) {
  $('signin').hidden = true;
  $('app').hidden = false;
  $('who-name').textContent = name;
  $('who-initial').textContent = name.slice(0, 1).toUpperCase();
  buildNav();
  void show();
}
$('signin-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $<HTMLInputElement>('signin-name');
  const password = $<HTMLInputElement>('signin-password');
  const error = $('signin-error');
  if (!name.value.trim() || !password.value) {
    error.textContent = 'Enter your account name and password.';
    return;
  }
  const button = (e.target as HTMLFormElement).querySelector('button')!;
  button.disabled = true;
  error.textContent = '';
  try {
    const me = await api<{ name: string }>('/login', {
      name: name.value.trim(),
      password: password.value,
    });
    password.value = '';
    signedIn(me.name);
  } catch (err) {
    error.textContent = (err as Error).message;
  } finally {
    button.disabled = false;
  }
});
$('signout').addEventListener('click', () => {
  void api('/logout', {}).finally(signedOut);
});
window.addEventListener('hashchange', () => {
  if ($('app').hidden) return;
  $<HTMLDialogElement>('drawer').close();
  void show();
});
$<HTMLDialogElement>('drawer').addEventListener('click', (e) => {
  // A click on the backdrop closes the drawer.
  if (e.target === e.currentTarget) (e.currentTarget as HTMLDialogElement).close();
});
api<{ name: string }>('/me').then(
  (me) => signedIn(me.name),
  () => signedOut(),
);
