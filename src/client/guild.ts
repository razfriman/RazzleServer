// The guild: its members, the master's tools and the emblem designer.
import type { Community, Event as Message } from '../browser/messages.ts';
import { emblemSvg, marks, palette, shapes } from './emblem.ts';
import { boardIcons, openBoard } from './board.ts';
import { button, node, say } from './page.ts';
import { clientButton, frame, jobName, mesoText, shortMesos } from './parts.ts';
import { crowd, person } from './friends.ts';
import { send } from './controls.ts';
import { refreshWindows } from './windows.ts';
import { my } from './state.ts';
import { confirmThen, nameForm } from './panel.ts';

type GuildInfo = NonNullable<Community['guild']>;

export type Ranking = Extract<Message, { type: 'guildRanking' }>['guilds'];

export let guildTab: 'members' | 'manage' | 'ranking' = 'members';

export let noticeEditing = false;

export function iconSvg(icon: number, colour = '#f08a24') {
  return emblemSvg(
    { shape: 1, back: '#fff4e0', mark: boardIcons[icon] ?? 0, color: colour },
    18,
    'Icon',
  );
}

function guildBadge(g: Pick<GuildInfo, 'name' | 'emblem'>, size = 46) {
  const box = node('span', '', 'gbadge');
  if (g.emblem) box.append(emblemSvg(g.emblem, size, g.name + ' emblem'));
  else box.append(node('b', g.name.slice(0, 1).toUpperCase()));
  box.style.setProperty('--size', size + 'px');
  return box;
}

export function guildWindow() {
  const w = frame('w-guild', 'Guild');
  const g = crowd?.guild;
  if (!g) {
    // Founding: what it costs and a name box.
    const card = node('div', '', 'found');
    const f = crowd?.founding;
    card.append(
      node('b', 'You are not in a guild'),
      node(
        'p',
        f
          ? `Found one for ${mesoText(f.cost)} at level ${f.minLevel} or above, or join one when a master invites you.`
          : 'Join one when a master invites you.',
      ),
    );
    const form = node('form', '', 'byname');
    const input = node('input');
    input.maxLength = 12;
    input.placeholder = 'Guild name, 4 to 12 letters or digits';
    input.setAttribute('aria-label', 'Guild name');
    input.pattern = '[A-Za-z0-9]{4,12}';
    form.append(
      input,
      clientButton('Found', () => form.requestSubmit(), 'orange'),
    );
    form.onsubmit = (e) => {
      e.preventDefault();
      if (input.value.trim()) send({ type: 'guild', op: 'create', name: input.value.trim() });
    };
    card.append(form);
    w.append(card);
    return w;
  }
  const me = g.rank;
  const master = me === 1,
    staff = me <= 2;
  const head = node('div', '', 'ghead');
  const text = node('div', '', 'text');
  text.append(
    node('b', g.name),
    node(
      'small',
      `${g.titles[me - 1]} · ${g.members.length}/${g.capacity} members · ${g.points.toLocaleString('en')} GP`,
    ),
  );
  head.append(guildBadge(g), text);
  const tabs = node('div', '', 'tabs');
  tabs.setAttribute('role', 'tablist');
  const online = g.members.filter((m) => m.online).length;
  for (const [key, name, n] of [
    ['members', 'Members', online],
    ...(master ? [['manage', 'Manage', 0] as const] : []),
    ['ranking', 'Ranking', 0],
  ] as const) {
    const t = button('', () => {
      guildTab = key;
      if (key === 'ranking') send({ type: 'guild', op: 'ranking' });
      refreshWindows('guild');
    });
    t.setAttribute('role', 'tab');
    t.setAttribute('aria-selected', String(guildTab === key));
    t.append(name);
    if (n) t.append(node('small', String(n)));
    tabs.append(t);
  }
  if (guildTab === 'manage' && !master) guildTab = 'members';
  w.append(head, tabs);
  const foot = node('footer');
  if (guildTab === 'members') {
    // The notice, editable in place by the master and junior masters.
    const notice = node('div', '', 'gnotice');
    if (noticeEditing && staff) {
      const form = node('form', '', 'byname');
      const input = node('input');
      input.maxLength = 100;
      input.value = g.notice;
      input.setAttribute('aria-label', 'Guild notice');
      form.append(
        input,
        clientButton('Save', () => form.requestSubmit(), 'orange'),
      );
      form.onsubmit = (e) => {
        e.preventDefault();
        noticeEditing = false;
        send({ type: 'guild', op: 'notice', text: input.value });
      };
      notice.append(form);
      setTimeout(() => input.focus());
    } else {
      notice.append(
        node('p', g.notice || (staff ? 'No notice yet. Write one for your members.' : 'No notice yet.')),
      );
      if (staff)
        notice.append(
          clientButton(
            'Edit',
            () => {
              noticeEditing = true;
              refreshWindows('guild');
            },
            'blue',
          ),
        );
    }
    const list = node('div', '', 'well people');
    list.dataset.scroll = 'guild-members';
    for (const m of g.members) {
      const sub = m.online
        ? `Lv. ${m.level} ${jobName(m.job)} · ${m.map || 'Somewhere'} · Ch. ${m.channel}`
        : `Lv. ${m.level} ${jobName(m.job)} · Offline`;
      const actions: HTMLElement[] = [];
      const self = m.id === my.field?.self;
      if (master && !self) {
        const pick = node('select', '', 'rank');
        pick.setAttribute('aria-label', 'Rank of ' + m.name);
        for (let r = 2; r <= 5; r++) {
          const o = node('option', g.titles[r - 1]);
          o.value = String(r);
          o.selected = m.rank === r;
          pick.append(o);
        }
        pick.onchange = () => send({ type: 'guild', op: 'rank', id: m.id, rank: Number(pick.value) });
        actions.push(pick);
      }
      if (!self && staff && m.rank > me)
        actions.push(
          clientButton(
            'Expel',
            () =>
              confirmThen(`Expel ${m.name} from ${g.name}?`, () =>
                send({ type: 'guild', op: 'expel', id: m.id }),
              ),
            'blue',
          ),
        );
      const row = person(m.name, sub, ...actions);
      row.classList.toggle('off', !m.online);
      row.classList.toggle('online', m.online);
      if (!master || self)
        row.querySelector('b')!.append(node('span', g.titles[m.rank - 1] ?? 'Member', 'tag'));
      list.append(row);
    }
    w.append(notice, list);
    if (staff)
      foot.append(
        nameForm('Invite by name', 'Invite', (name) => send({ type: 'guild', op: 'invite', name })),
      );
    foot.append(clientButton('Board', openBoard, 'green'));
    foot.append(
      clientButton(
        'Leave',
        () =>
          master && g.members.length > 1
            ? say('Hand the guild to another member first, from Manage.')
            : confirmThen(master ? `Disband ${g.name}?` : `Leave ${g.name}?`, () =>
                send({ type: 'guild', op: master ? 'disband' : 'leave' }),
              ),
        'blue',
      ),
    );
  } else if (guildTab === 'manage') {
    const body = node('div', '', 'well gmanage');
    body.dataset.scroll = 'guild-manage';
    // Rank names.
    const titles = node('form', '', 'titles');
    titles.append(node('h3', 'Rank names'));
    const inputs = g.titles.map((t, i) => {
      const input = node('input');
      input.maxLength = 12;
      input.value = t;
      input.setAttribute('aria-label', `Rank ${i + 1} name`);
      const label = node('label', '');
      label.append(node('span', i === 0 ? 'Master' : i === 1 ? 'Junior' : 'Rank ' + (i + 1)), input);
      titles.append(label);
      return input;
    });
    titles.append(clientButton('Save names', () => titles.requestSubmit(), 'orange'));
    titles.onsubmit = (e) => {
      e.preventDefault();
      send({ type: 'guild', op: 'titles', titles: inputs.map((i) => i.value) });
    };
    // Room for more members.
    const room = node('section', '', 'room');
    room.append(node('h3', 'Members'));
    const meter = node('i', '', 'meter');
    meter.style.setProperty('--fill', (g.members.length / g.capacity) * 100 + '%');
    room.append(node('p', `${g.members.length} of ${g.capacity} places taken.`), meter);
    if (g.capacity < 100)
      room.append(
        clientButton(
          `Add 5 places · ${shortMesos(g.costs.expand)}`,
          () => send({ type: 'guild', op: 'expand' }),
          'orange',
        ),
      );
    // Hand over the guild.
    const hand = node('section', '', 'room');
    hand.append(node('h3', 'Hand over'));
    const pick = node('select');
    pick.setAttribute('aria-label', 'New guild master');
    for (const m of g.members.filter((m) => m.id !== my.field?.self)) {
      const o = node('option', m.name);
      o.value = String(m.id);
      pick.append(o);
    }
    hand.append(
      node('p', 'Make another member the master. You become a junior master.'),
      pick,
      clientButton(
        'Make master',
        () =>
          pick.value &&
          confirmThen(`Make ${pick.selectedOptions[0]?.text} the guild master?`, () =>
            send({ type: 'guild', op: 'transfer', id: Number(pick.value) }),
          ),
        'blue',
      ),
    );
    pick.disabled = !pick.options.length;
    body.append(emblemDesigner(g), titles, room, hand);
    w.append(body);
    foot.append(
      clientButton(
        'Disband guild',
        () =>
          confirmThen(`Disband ${g.name}? This cannot be undone.`, () =>
            send({ type: 'guild', op: 'disband' }),
          ),
        'red',
      ),
    );
  } else {
    const list = node('div', '', 'well granks');
    list.dataset.scroll = 'guild-ranking';
    if (!my.ranking) list.append(node('p', 'Loading…', 'hint'));
    my.ranking?.forEach((r, i) => {
      const row = node('div', '', 'grank' + (r.name === g.name ? ' mine' : ''));
      row.append(
        node('em', String(i + 1)),
        guildBadge(r, 26),
        node('b', r.name),
        node('small', `${r.members} members`),
        node('span', r.points.toLocaleString('en') + ' GP'),
      );
      list.append(row);
    });
    w.append(list);
    foot.append(node('small', 'Members earn guild points by clearing party quests.', 'hint'));
  }
  w.append(foot);
  return w;
}

function emblemDesigner(g: GuildInfo) {
  const box = node('section', '', 'designer');
  // A copy, so designing never changes the guild's current emblem in place.
  const e = (my.draft ??= { ...(g.emblem ?? { shape: 0, back: '#2980b9', mark: 0, color: '#f1c40f' }) });
  const preview = node('div', '', 'preview');
  preview.append(emblemSvg(e, 72));
  const grid = (
    label: string,
    count: number,
    current: number,
    make: (i: number) => SVGElement,
    pick: (i: number) => void,
  ) => {
    const row = node('div', '', 'choices');
    row.setAttribute('role', 'radiogroup');
    row.setAttribute('aria-label', label);
    for (let i = 0; i < count; i++) {
      const b = button('', () => {
        pick(i);
        refreshWindows('guild');
      });
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(i === current));
      b.append(make(i));
      row.append(b);
    }
    return row;
  };
  const swatches = (label: string, current: string, pick: (c: string) => void) => {
    const row = node('div', '', 'swatches');
    row.setAttribute('aria-label', label);
    for (const c of palette) {
      const b = button('', () => {
        pick(c);
        refreshWindows('guild');
      });
      b.style.background = c;
      b.setAttribute('aria-label', c);
      b.setAttribute('aria-pressed', String(current === c));
      row.append(b);
    }
    return row;
  };
  const controls = node('div', '', 'controls');
  controls.append(
    node('h4', 'Shape'),
    grid(
      'Shape',
      shapes.length,
      e.shape,
      (i) => emblemSvg({ ...e, shape: i }, 28, shapes[i]![0]),
      (i) => (e.shape = i),
    ),
    swatches('Background colour', e.back, (c) => (e.back = c)),
    node('h4', 'Mark'),
    grid(
      'Mark',
      marks.length,
      e.mark,
      (i) => emblemSvg({ ...e, mark: i }, 28, marks[i]![0]),
      (i) => (e.mark = i),
    ),
    swatches('Mark colour', e.color, (c) => (e.color = c)),
  );
  const actions = node('div', '', 'row');
  const same = JSON.stringify(g.emblem) === JSON.stringify(e);
  const save = clientButton(
    `Save · ${shortMesos(g.costs.emblem)}`,
    () => send({ type: 'guild', op: 'emblem', emblem: e }),
    'orange',
  );
  save.disabled = same;
  actions.append(save);
  if (g.emblem)
    actions.append(
      clientButton('Remove', () => send({ type: 'guild', op: 'emblem', emblem: null }), 'blue'),
    );
  box.append(node('h3', 'Emblem'), preview, controls, actions);
  return box;
}
