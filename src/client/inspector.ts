import type { Destination, Entry, Inspection } from '../server/inspector.ts';

type Child = Node | string | number | false | null | undefined;
interface Shell {
  api<T>(path: string, body?: unknown): Promise<T>;
  h<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    props?: Partial<Record<string, string | boolean | ((e: Event) => void)>> | null,
    ...children: Child[]
  ): HTMLElementTagNameMap[K];
  sections: readonly { id: string; label: string; blurb: string }[];
  openAccount(id: number): Promise<void>;
  toast(text: string, error?: boolean): void;
  unauthorized(e: unknown): void;
}
const byId = (id: string) => document.getElementById(id)!;
const fmt = (n: number) => n.toLocaleString();
const playerLink = (id: number) => '#inspect/player/' + id;

function palette({ h, sections, api, unauthorized }: Shell) {
  const input = h('input', {
    type: 'search',
    placeholder: 'Find a player, account, map, item, quest…',
    'aria-label': 'Search the game',
    autocomplete: 'off',
    maxlength: '64',
    role: 'combobox',
    'aria-controls': 'destinations',
    'aria-expanded': 'true',
  });
  const list = h('div', { id: 'destinations', role: 'listbox', 'aria-label': 'Destinations' });
  const status = h('small', { 'aria-live': 'polite' });
  const modal = h(
    'dialog',
    { id: 'palette', 'aria-label': 'Quick search' },
    input,
    list,
    h('footer', null, status, h('span', null, '↑ ↓ Move · Enter Open · Esc Close')),
  );
  byId('app').append(modal);
  const pages: Destination[] = sections.map((s) => ({
    name: s.label,
    kind: 'Page',
    hint: s.blurb,
    href: '#' + s.id,
  }));
  const favorites = new Map<string, Destination>();
  const recent = new Map<string, Destination>();
  let selected = 0,
    serial = 0,
    timer = 0;
  let rows: Destination[] = [];
  function choose(d: Destination) {
    recent.delete(d.href);
    recent.set(d.href, d);
    if (recent.size > 8) recent.delete(recent.keys().next().value!);
    modal.close();
    if (location.hash === d.href) window.dispatchEvent(new Event('hashchange'));
    else location.hash = d.href;
  }
  function select(n: number) {
    if (!rows.length) return;
    const options = list.querySelectorAll<HTMLElement>('[role=option]');
    options[selected]?.setAttribute('aria-selected', 'false');
    selected = (n + rows.length) % rows.length;
    const current = options[selected]!;
    current.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', current.id);
    current.scrollIntoView({ block: 'nearest' });
  }
  function render(items: Destination[], label: string) {
    rows = items;
    selected = 0;
    status.textContent = label;
    input.removeAttribute('aria-activedescendant');
    list.replaceChildren(
      ...rows.map((d, i) => {
        const pinned = favorites.has(d.href);
        const star = h(
          'button',
          {
            type: 'button',
            'aria-label': 'Favorite ' + d.name,
            'aria-pressed': String(pinned),
            onclick: () => {
              if (favorites.has(d.href)) favorites.delete(d.href);
              else favorites.set(d.href, d);
              star.textContent = favorites.has(d.href) ? '★' : '☆';
              star.setAttribute('aria-pressed', String(favorites.has(d.href)));
              input.focus();
            },
          },
          pinned ? '★' : '☆',
        );
        return h(
          'div',
          { class: 'dest' },
          h(
            'button',
            {
              id: 'dest-' + i,
              role: 'option',
              type: 'button',
              tabindex: '-1',
              onclick: () => choose(d),
            },
            h('small', null, d.kind),
            h('b', null, d.name),
            h('span', null, d.hint),
          ),
          star,
        );
      }),
    );
    if (rows.length) select(0);
    else list.append(h('div', { class: 'empty' }, label));
  }
  function search() {
    clearTimeout(timer);
    const token = ++serial;
    const query = input.value.trim();
    if (!query) {
      const all = [...favorites.values(), ...[...recent.values()].reverse(), ...pages];
      return render([...new Map(all.map((d) => [d.href, d])).values()], 'Favorites · Recent · Pages');
    }
    const local = pages.filter((s) => s.name.toLowerCase().includes(query.toLowerCase()));
    render(local, 'Searching…');
    timer = window.setTimeout(async () => {
      try {
        const hits = await api<Destination[]>('/inspect/search?q=' + encodeURIComponent(query));
        if (serial === token)
          render(
            [...local, ...hits],
            hits.length + local.length ? 'Filter with item:, npc:, map: …' : 'No matches',
          );
      } catch (e) {
        if (serial === token) {
          unauthorized(e);
          render(local, (e as Error).message);
        }
      }
    }, 160);
  }
  function open() {
    if (byId('app').hidden) return;
    input.value = '';
    if (!modal.open) modal.showModal();
    input.focus();
    search();
  }
  input.oninput = search;
  input.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      select(selected + (e.key === 'ArrowDown' ? 1 : -1));
    }
    if (e.key === 'Enter' && rows[selected]) {
      e.preventDefault();
      choose(rows[selected]!);
    }
  };
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !byId('app').hidden) {
      e.preventDefault();
      if (modal.open) modal.close();
      else open();
    }
  });
  modal.onclick = (e) => {
    if (e.target === modal) modal.close();
  };
  modal.onclose = () => {
    serial++;
    clearTimeout(timer);
    list.replaceChildren();
    rows = [];
  };
  byId('nav').before(
    h(
      'button',
      { type: 'button', id: 'quick-search', class: 'btn ghost', onclick: open },
      'Quick search',
      h('kbd', null, '⌘ / Ctrl K'),
    ),
  );
  return () => {
    serial++;
    clearTimeout(timer);
    modal.close();
    input.value = '';
    recent.clear();
    favorites.clear();
  };
}

export function installInspector(shell: Shell) {
  const { h, api, openAccount, toast, unauthorized } = shell;
  const closePalette = palette(shell);
  let request = 0;
  // Only request icons in or near the viewport. Full bags can have over 100 stacks.
  const icons = new IntersectionObserver(
    (entries, observer) => {
      for (const entry of entries) {
        if (!entry.isIntersecting || !entry.target.isConnected) continue;
        const icon = entry.target as HTMLImageElement;
        observer.unobserve(icon);
        void fetch('/wz/icon/' + icon.dataset.item + '.json')
          .then((r) => (r.ok ? r.json() : null))
          .then((frames: { src: string }[] | null) => {
            if (frames?.[0] && icon.isConnected)
              icon.src = '/wz/png/' + frames[0].src.split('/').map(encodeURIComponent).join('/');
            else icon.remove();
          })
          .catch(() => icon.remove());
      }
    },
    { rootMargin: '120px' },
  );
  function table(head: string[], rows: Child[][]) {
    return rows.length
      ? h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            null,
            h('thead', null, h('tr', null, ...head.map((c) => h('th', null, c)))),
            h('tbody', null, ...rows.map((row) => h('tr', null, ...row.map((c) => h('td', null, c))))),
          ),
        )
      : h('p', { class: 'empty' }, 'None');
  }
  const card = (label: string, body: Child) =>
    h('section', { class: 'card' }, h('header', null, h('h2', null, label)), body);
  const button = (label: string, onclick: () => void) =>
    h('button', { type: 'button', class: 'btn small', onclick }, label);
  const link = (href: string, label: string) => h('a', { href }, label);
  function support(data: Inspection) {
    const live = data.live!;
    const c = live.character;
    const options = (items: [string, string][]) =>
      items.map(([value, label]) => h('option', { value }, label));
    const field = (label: string, el: HTMLElement) => h('label', null, h('span', null, label), el);
    const select = h(
      'select',
      null,
      ...options([
        ['message', 'Send a support message'],
        ['rescue', 'Rescue to the starting map'],
        ['grant', 'Grant an item'],
        ['remove', 'Remove from a stack'],
        ['quest', 'Correct a quest'],
        ['restore', 'Restore quest progress'],
      ]),
    );
    const reason = h('input', {
      required: true,
      maxlength: '100',
      placeholder: 'Ticket or explanation',
    });
    const fields = h('div', { class: 'assist-fields' });
    const submit = h('button', { type: 'submit', class: 'btn blue' }, 'Review action');
    const review = h('div', { 'aria-live': 'polite' });
    const form = h(
      'form',
      { class: 'assist body' },
      field('Action', select),
      fields,
      field('Reason for the audit log', reason),
      submit,
      review,
    );
    const message = h('input', { required: true, maxlength: '120', placeholder: 'Shown to the player' });
    const item = h('input', { type: 'number', min: '1', required: true });
    const amount = h('input', { type: 'number', min: '1', max: '100', value: '1', required: true });
    const stack = h(
      'select',
      { required: true },
      ...options(
        c.items
          .filter((i) => i.removable)
          .map((i) => [String(i.uid), i.name + ' × ' + i.quantity + ' · ' + i.uid]),
      ),
    );
    const quest = h('input', { type: 'number', min: '1', required: true });
    const state = h(
      'select',
      null,
      ...options([
        ['0', 'Not started'],
        ['1', 'Active'],
        ['2', 'Complete'],
      ]),
    );
    const restore = h(
      'select',
      { required: true },
      ...options(
        data.timeline
          .filter((e) => e.restore)
          .map((e) => [String(e.id), 'Quest ' + e.quest + ' → ' + e.restore + ' · Undo #' + e.id]),
      ),
    );
    function show() {
      review.replaceChildren();
      submit.disabled = live.busy && select.value !== 'message';
      if (submit.disabled)
        return fields.replaceChildren(
          'Wait for the player to finish their interaction, instance or trip.',
        );
      switch (select.value) {
        case 'message':
          fields.replaceChildren(field('Message', message));
          break;
        case 'rescue':
          fields.replaceChildren('From ' + c.mapName + ' to map #' + data.home + '.');
          break;
        case 'grant':
          fields.replaceChildren(field('Non-cash item ID', item), field('Quantity', amount));
          break;
        case 'remove':
          fields.replaceChildren(field('Bag stack', stack), field('Quantity', amount));
          submit.disabled = !stack.options.length;
          break;
        case 'restore':
          submit.disabled = !restore.options.length;
          fields.replaceChildren(
            submit.disabled
              ? 'No unchanged quest correction in the recent timeline.'
              : field('Saved progress', restore),
            'Only quest status and kill counts will be restored. No rewards are issued.',
          );
          break;
        case 'quest':
          fields.replaceChildren(
            field('Quest ID', quest),
            field('New state', state),
            'Clears quest kill counts. No rewards are issued.',
          );
          break;
      }
    }
    select.onchange = show;
    show();
    form.oninput = () => review.replaceChildren();
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!reason.value.trim()) return reason.focus();
      const action = select.value;
      const params =
        action === 'message'
          ? { message: message.value }
          : action === 'grant'
            ? { item: item.valueAsNumber, amount: amount.valueAsNumber }
            : action === 'remove'
              ? { uid: Number(stack.value), amount: amount.valueAsNumber }
              : action === 'quest'
                ? { quest: quest.valueAsNumber, state: Number(state.value) }
                : action === 'restore'
                  ? { audit: Number(restore.value) }
                  : {};
      const body = { action, revision: live.revision, reason: reason.value, ...params };
      const summary = [...fields.querySelectorAll('input,select')]
        .map((el) =>
          el instanceof HTMLSelectElement
            ? el.selectedOptions[0]?.textContent
            : (el as HTMLInputElement).value,
        )
        .join(' · ');
      const confirm = h('button', { type: 'button', class: 'btn danger' }, 'Confirm action');
      confirm.onclick = async () => {
        for (const el of form.querySelectorAll('input,select,button')) el.setAttribute('disabled', '');
        try {
          const r = await api<{ text: string }>('/inspect/player/' + c.id, body);
          toast(r.text);
          if (location.hash === playerLink(c.id)) route();
        } catch (e) {
          unauthorized(e);
          review.textContent = (e as Error).message + ' Refresh to retry.';
        }
      };
      review.replaceChildren(
        h('p', null, c.name + ' · ' + select.selectedOptions[0]!.textContent + ' · ' + summary),
        confirm,
      );
    };
    return card('Support actions', form);
  }
  function renderPlayer(d: Inspection) {
    const live = d.live;
    const c = live?.character ?? d.saved;
    const map = (n: typeof c) =>
      link(
        '#world?world=' + c.world + '&channel=' + (live?.channel ?? 1) + '&map=' + n.map,
        n.mapName + ' · ' + n.map,
      );
    const stats = (x: typeof c) =>
      [
        ['Level / job', x.level + ' · ' + x.jobName],
        ['Map', map(x)],
        ['HP / MP', x.hp + ' / ' + x.mp],
        ['Max HP / MP', x.maxHp + ' / ' + x.maxMp],
        ['EXP', fmt(x.exp)],
        ['Mesos', fmt(x.meso)],
        ['Fame', x.fame],
        ['STR / DEX / INT / LUK', [x.str, x.dex, x.int, x.luk].join(' / ')],
        ['AP / SP', x.ap + ' / ' + x.sp],
        ['Kills', fmt(x.kills)],
        ['Item stacks', x.items.length],
      ] as const;
    const saved = stats(d.saved);
    const overview = card(
      'Character',
      table(
        live ? ['Stat', 'Live', 'Last save'] : ['Stat', 'Last save'],
        stats(c).map(([label, value], i) => (live ? [label, value, saved[i]![1]] : [label, value])),
      ),
    );
    const info = live
      ? card(
          'Session',
          table(
            ['Property', 'Current value'],
            [
              ['Coordinates', Math.round(live.position.x) + ', ' + Math.round(live.position.y)],
              ['Guild', live.guild ?? 'None'],
              [
                'Party',
                live.party
                  ? h(
                      'span',
                      { class: 'inspect-links' },
                      ...live.party.members.map((id) =>
                        link(playerLink(id), '#' + id + (live.party?.leader === id ? ' ★' : '')),
                      ),
                    )
                  : 'None',
              ],
              ['Instance', live.instance ?? 'None'],
              ['Buffs', live.buffs.map((b) => b.source + ' · ' + b.left + 's').join(', ') || 'None'],
              [
                'Cooldowns',
                live.cooldowns.map((b) => b.name + ' · ' + b.seconds + 's').join(', ') || 'None',
              ],
              [
                'Ailments',
                live.ailments.map((b) => '#' + b.id + ' · ' + b.seconds + 's').join(', ') || 'None',
              ],
            ],
          ),
        )
      : h('p', { class: 'note' }, 'Offline. This character is read-only until the next session.');
    function inventory(x: typeof c) {
      const rows = [...x.items]
        .sort((a, b) => a.slot - b.slot)
        .map((i) => {
          const cell = h('div', { class: 'inspect-item' }, link('#inspect/item/' + i.id, i.name));
          if (d.icons) {
            const icon = h('img', { alt: '', width: '28', height: '28' });
            cell.prepend(icon);
            icon.dataset.item = String(i.id);
            icons.observe(icon);
          }
          return [
            cell,
            i.id,
            i.quantity,
            i.slot < 0 ? 'Worn ' + i.slot : i.slot,
            String(i.uid),
            Object.entries(i.bonus ?? {})
              .map(([k, v]) => k + ' ' + v)
              .join(', ') || '—',
          ];
        });
      return card(
        'Equipment and bag · ' + rows.length,
        table(['Item', 'ID', 'Qty', 'Slot', 'UID', 'Upgrades'], rows),
      );
    }
    const details = h('div', { class: 'grid' });
    function snapshot(x: typeof c) {
      icons.disconnect();
      details.replaceChildren(
        inventory(x),
        h(
          'div',
          { class: 'two' },
          card(
            'Quests',
            table(
              ['Quest', 'State', 'Progress'],
              [
                ...Object.entries(x.quests).map(([k, v]) => [
                  link('#inspect/quest/' + k, d.questNames[+k] ?? k),
                  'Active',
                  Object.entries(x.questKills?.[+k] ?? {})
                    .map(([mob, n]) => mob + ' × ' + n)
                    .join(', ') || v,
                ]),
                ...Object.entries(x.completed).map(([k, t]) => [
                  link('#inspect/quest/' + k, d.questNames[+k] ?? k),
                  'Complete',
                  new Date(t).toLocaleDateString(),
                ]),
              ],
            ),
          ),
          h(
            'div',
            { class: 'grid' },
            card('Flags', table(['Flag', 'Value'], Object.entries(x.flags))),
            card(
              'Skills',
              table(
                ['Skill', 'Level'],
                Object.entries(x.skills).map(([k, v]) => [
                  link('#inspect/skill/' + k, d.skillNames[+k] ?? k),
                  v,
                ]),
              ),
            ),
          ),
        ),
      );
    }
    snapshot(c);
    const toggle = h(
      'select',
      { 'aria-label': 'Inventory and progression snapshot' },
      h('option', { value: 'live' }, 'Live'),
      h('option', { value: 'saved' }, 'Last save'),
    );
    toggle.onchange = () => snapshot(toggle.value === 'live' ? c : d.saved);
    return h(
      'div',
      { class: 'grid' },
      h('div', { class: 'two' }, overview, h('div', { class: 'grid' }, info, live && support(d))),
      h(
        'div',
        { class: 'inspect-links' },
        h('h2', null, 'Inventory and progression'),
        live ? toggle : 'Last save',
      ),
      details,
      card(
        'Recent support actions',
        table(
          ['Time', 'Administrator', 'Action', 'Details and reason'],
          d.timeline.map((e) => [
            new Date(e.at).toLocaleString(),
            e.actor,
            '#' + e.id + ' · ' + e.action,
            e.detail,
          ]),
        ),
      ),
      card(
        'Recent Trading Post listings',
        table(
          ['Listed', 'Item', 'Price', 'Status', 'Buyer'],
          d.listings.map((l) => [
            new Date(l.created).toLocaleString(),
            link('#inspect/item/' + l.item.id, l.name),
            fmt(l.price),
            l.status,
            l.buyerName || '—',
          ]),
        ),
      ),
    );
  }
  function route() {
    const token = ++request;
    icons.disconnect();
    const m = /^#inspect\/([a-z]+)\/([\w-]{1,60})$/.exec(location.hash);
    if (!m) return false;
    if (m[1] === 'account') {
      history.replaceState(null, '', '#accounts');
      void openAccount(Number(m[2]));
      return false;
    }
    const view = byId('view');
    const tools = byId('top-tools');
    for (const a of byId('nav').querySelectorAll('a')) a.removeAttribute('aria-current');
    function title(name: string, subtitle: string) {
      document.title = name + ' · RazzleServer Admin';
      byId('title').textContent = name;
      byId('subtitle').textContent = subtitle;
    }
    title(m[1] === 'player' ? 'Player inspector' : 'Game data', 'Loading…');
    tools.replaceChildren(button('Refresh', () => route()));
    view.replaceChildren();
    const path = '/inspect/' + m[1] + '/' + m[2];
    void api<Inspection | Entry>(path)
      .then((data) => {
        if (token !== request) return;
        if ('saved' in data) {
          const c = data.saved;
          title(
            c.name + ' · #' + c.id,
            data.world +
              ' · ' +
              (data.live ? 'Online · Channel ' + data.live.channel : 'Offline') +
              ' · Snapshot at ' +
              new Date().toLocaleTimeString(),
          );
          tools.prepend(
            button('Account #' + c.account + ' · Restrictions', () => void openAccount(c.account)),
          );
          view.replaceChildren(renderPlayer(data));
        } else {
          title(data.title, data.kind);
          view.replaceChildren(
            h(
              'div',
              { class: 'grid inspector' },
              data.links.length > 0 &&
                card(
                  'Related destinations',
                  h(
                    'div',
                    { class: 'body inspect-links' },
                    ...data.links.map((d) => link(d.href, d.name + ' · ' + d.hint)),
                  ),
                ),
              card('Definition', h('pre', { class: 'body' }, JSON.stringify(data.data, null, 2))),
            ),
          );
        }
      })
      .catch((e) => {
        if (token !== request) return;
        unauthorized(e);
        byId('subtitle').textContent = (e as Error).message;
      });
    return true;
  }
  return {
    route,
    player: (id: number) => {
      location.hash = playerLink(id);
    },
    close: () => {
      request++;
      icons.disconnect();
      closePalette();
    },
  };
}
