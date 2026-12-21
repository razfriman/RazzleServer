// Skill books.
import type { Stats } from '../browser/messages.ts';
import type { Binding } from './keys.ts';
import { clientButton, frame, jobs, skillPicture } from './parts.ts';
import { button, node } from './page.ts';
import { openWindow, refreshWindows } from './windows.ts';
import { boundKeys, send } from './controls.ts';
import { attachSkillTip } from './tooltip.ts';
import { my } from './state.ts';
import { bindNext, carry } from './keyboard.ts';
import * as keyset from './keys.ts';

/** The skill book showing: undefined follows the current job. */
export let skillBook: number | undefined;

let skillBookJob = -1;

const bookTier = (book: number) =>
  book === 0
    ? 'Beginner'
    : book % 100 === 0
      ? '1st'
      : book % 10 === 0
        ? '2nd'
        : book % 10 === 1
          ? '3rd'
          : '4th';

export function skillWindow(s: Stats) {
  const w = frame('w-skill', 'Skills');
  // As in the game, one book per job advancement, opening on the current job's.
  const books = [...new Set(s.skills.map((k) => Math.floor(k.id / 10000)))].sort((a, b) => a - b);
  if (skillBookJob !== s.job) {
    skillBookJob = s.job;
    skillBook = undefined;
  }
  const book = skillBook !== undefined && books.includes(skillBook) ? skillBook : (books.at(-1) ?? 0);
  const card = node('div', '', 'well job');
  const job = jobs[book] ?? jobs[s.job] ?? 'Job ' + s.job;
  card.append(node('span', job.slice(0, 1), 'crest'));
  const who = node('div');
  who.append(
    node('b', job),
    node('small', s.skills.length ? 'Drag a skill onto a key, or use Set key' : 'No skills yet'),
  );
  card.append(who);
  w.append(card);
  if (books.length > 1) {
    const tabs = node('div', '', 'tabs books');
    for (const b of books) {
      const t = button('', () => {
        skillBook = b;
        refreshWindows('skills');
      });
      t.append(node('b', bookTier(b)), node('small', jobs[b] ?? (b ? 'Job ' + b : 'Beginner')));
      t.setAttribute('aria-selected', String(b === book));
      tabs.append(t);
    }
    w.append(tabs);
  }
  const list = node('div', '', 'well skills');
  list.dataset.scroll = 'skills-' + book;
  if (!s.skills.length) {
    const empty = node('div', '', 'empty');
    empty.append(
      node('b', 'Your skill book is empty'),
      node(
        'p',
        'Reach level 10, or level 8 to become a Magician, then visit a job instructor in Victoria Island.',
      ),
    );
    list.append(empty);
  }
  for (const k of s.skills.filter((x) => Math.floor(x.id / 10000) === book)) {
    const r = node('div', '', 'skill');
    const binding: Binding = { t: 'skill', id: k.id };
    const keys = k.active && k.level ? boundKeys(binding) : [];
    r.classList.toggle('bound', keys.length > 0);
    r.classList.toggle('passive', !k.active);
    r.classList.toggle('unlearned', !k.level);
    r.classList.toggle('locked', !!k.locked);
    const icon = node('span', '', 'icon');
    icon.append(skillPicture(k.id));
    if (keys.length) icon.append(node('kbd', keys[0]));
    const text = node('div', '', 'text');
    const bar = node('i', '', 'bar');
    bar.style.setProperty('--fill', (k.max ? (k.level / k.max) * 100 : 0) + '%');
    text.append(
      node('b', k.name),
      bar,
      node(
        'small',
        k.locked ??
          `Lv. ${k.level} / ${k.max}${k.top ? ` (book to ${k.top})` : ''}${k.active ? '' : ' · passive'}`,
      ),
    );
    r.append(icon, text);
    attachSkillTip(
      r,
      () => {
        const now = my.stats?.skills.find((x) => x.id === k.id) ?? k;
        return {
          id: now.id,
          level: now.level,
          active: now.active,
          req: now.req?.map((q) => ({
            name: q.name,
            level: q.level,
            met: (my.stats?.skills.find((x) => x.id === q.id)?.level ?? 0) >= q.level,
          })),
        };
      },
      (id, into) => into.append(skillPicture(id)),
    );
    if (k.active && k.level) {
      carry(icon, binding);
      const waiting = my.pending && keyset.same(my.pending, binding);
      const set = button(
        waiting ? 'Press a key' : keys.length ? 'Key ' + keys[0] : 'Set key',
        () => bindNext(binding, k.name),
        'bind',
      );
      set.classList.toggle('waiting', !!waiting);
      set.setAttribute('aria-label', 'Choose a key for ' + k.name);
      r.append(set);
      r.ondblclick = () => send({ type: 'cast', id: k.id });
    }
    const up = button('', () => send({ type: 'learn', id: k.id }), 'up');
    up.setAttribute('aria-label', 'Raise ' + k.name);
    up.title =
      k.level >= k.max
        ? k.top
          ? 'Needs a mastery book'
          : 'Mastered'
        : k.locked
          ? k.locked
          : s.sp
            ? 'Spend 1 SP'
            : 'No skill points';
    up.disabled = !s.sp || k.level >= k.max || !!k.locked;
    r.append(up);
    list.append(r);
  }
  const foot = node('footer');
  foot.append(
    node('b', 'Skill points'),
    node('output', String(s.sp), 'box' + (s.sp ? ' lit' : '')),
    node('span', '', 'grow'),
    clientButton('Macros', () => openWindow('macros'), 'blue'),
  );
  w.append(list, foot);
  return w;
}
