// The guild's bulletin board.
import type { Event as Message } from '../browser/messages.ts';
import { send } from './controls.ts';
import { desk, my } from './state.ts';
import { refreshWindows, signature, signatures } from './windows.ts';
import { clientButton, frame, when } from './parts.ts';
import { crowd } from './friends.ts';
import { button, node } from './page.ts';
import { iconSvg } from './guild.ts';
import { confirmThen } from './panel.ts';

export type Board = Extract<Message, { type: 'board' }>;

export let boardCompose:
  { id?: number; title: string; text: string; icon: number; notice: boolean } | undefined;

/** A small icon beside a board thread's title, drawn from the emblem marks. */
export const boardIcons = [0, 1, 2, 3, 4, 7, 8, 15];

export function openBoard() {
  boardCompose = undefined;
  send({ type: 'guild', op: 'board' });
}

export function board(msg: Board) {
  my.boardData = msg;
  if (!desk.has('board')) {
    signatures.set('board', signature('board'));
    desk.show('board', { build: () => boardWindow(), at: [0.55, 0.2] });
  } else refreshWindows('board');
}

function boardWindow() {
  const w = frame('w-board', 'Guild board');
  const g = crowd?.guild;
  const b = my.boardData;
  const staff = (g?.rank ?? 5) <= 2;
  const body = node('div', '', 'well bbs');
  body.dataset.scroll = 'board';
  const foot = node('footer');
  if (boardCompose) {
    const c = boardCompose;
    const form = node('form', '', 'compose');
    const title = node('input');
    title.maxLength = 40;
    title.value = c.title;
    title.placeholder = 'Title';
    title.setAttribute('aria-label', 'Title');
    const text = node('textarea');
    text.maxLength = 1000;
    text.value = c.text;
    text.rows = 8;
    text.placeholder = 'Write your post';
    text.setAttribute('aria-label', 'Post');
    const icons = node('div', '', 'choices');
    icons.setAttribute('aria-label', 'Icon');
    boardIcons.forEach((_, i) => {
      const ib = button('', () => {
        c.title = title.value;
        c.text = text.value;
        c.icon = i;
        refreshWindows('board');
      });
      ib.setAttribute('aria-pressed', String(c.icon === i));
      ib.append(iconSvg(i));
      icons.append(ib);
    });
    form.append(title, icons, text);
    if (staff && c.id === undefined) {
      const lab = node('label', '', 'check');
      const box = node('input');
      box.type = 'checkbox';
      box.checked = c.notice;
      box.onchange = () => (c.notice = box.checked);
      lab.append(box, node('span', 'Pin as the guild notice'));
      form.append(lab);
    }
    form.onsubmit = (e) => {
      e.preventDefault();
      if (c.id !== undefined)
        send({
          type: 'guild',
          op: 'edit',
          id: c.id,
          title: title.value,
          text: text.value,
          icon: c.icon,
        });
      else
        send({
          type: 'guild',
          op: 'post',
          title: title.value,
          text: text.value,
          icon: c.icon,
          notice: c.notice,
        });
      boardCompose = undefined;
    };
    body.append(form);
    foot.append(
      clientButton('Post', () => form.requestSubmit(), 'orange'),
      clientButton(
        'Cancel',
        () => {
          boardCompose = undefined;
          refreshWindows('board');
        },
        'blue',
      ),
    );
  } else if (b && 'post' in b) {
    const p = b.post;
    const mine = p.authorId === my.field?.self;
    const article = node('article', '', 'post');
    const head = node('header');
    head.append(iconSvg(p.icon), node('b', p.title));
    if (p.notice) head.append(node('span', 'Notice', 'tag'));
    article.append(
      head,
      node('small', `${p.author} · ${when(p.created)}${p.edited ? ' · edited' : ''}`),
      node('p', p.body),
    );
    const replies = node('div', '', 'replies');
    for (const r of p.replies) {
      const row = node('div', '', 'reply');
      row.append(node('b', r.author), node('span', r.body), node('small', when(r.created)));
      if (r.authorId === my.field?.self || staff) {
        const drop = button(
          '×',
          () => send({ type: 'guild', op: 'remove', id: r.id, thread: p.id }),
          'unpost',
        );
        drop.setAttribute('aria-label', 'Delete reply by ' + r.author);
        row.append(drop);
      }
      replies.append(row);
    }
    const form = node('form', '', 'byname');
    const input = node('input');
    input.maxLength = 200;
    input.placeholder = 'Reply';
    input.setAttribute('aria-label', 'Reply');
    form.append(
      input,
      clientButton('Reply', () => form.requestSubmit(), 'orange'),
    );
    form.onsubmit = (e) => {
      e.preventDefault();
      if (input.value.trim()) send({ type: 'guild', op: 'reply', id: p.id, text: input.value.trim() });
    };
    body.append(article, replies, form);
    foot.append(clientButton('Back', () => send({ type: 'guild', op: 'board' }), 'blue'));
    if (mine)
      foot.append(
        clientButton(
          'Edit',
          () => {
            boardCompose = { id: p.id, title: p.title, text: p.body, icon: p.icon, notice: p.notice };
            refreshWindows('board');
          },
          'blue',
        ),
      );
    if (mine || staff)
      foot.append(
        clientButton(
          'Delete',
          () =>
            confirmThen(`Delete “${p.title}”?`, () => send({ type: 'guild', op: 'remove', id: p.id })),
          'red',
        ),
      );
  } else {
    const list = b && 'threads' in b ? b : undefined;
    if (!list?.threads.length) {
      const e = node('div', '', 'empty');
      e.append(node('b', 'Nothing posted yet'), node('p', 'Start a thread for your guild.'));
      body.append(e);
    }
    for (const t of list?.threads ?? []) {
      const row = button(
        '',
        () => send({ type: 'guild', op: 'read', id: t.id }),
        'thread' + (t.notice ? ' pinned' : ''),
      );
      const text = node('span', '', 'text');
      text.append(node('b', t.title), node('small', `${t.author} · ${when(t.created)}`));
      row.append(iconSvg(t.icon), text, node('em', String(t.replies)));
      body.append(row);
    }
    if (list && list.pages > 1) {
      const pager = node('div', '', 'pager');
      const prev = clientButton(
        '‹',
        () => send({ type: 'guild', op: 'board', page: list.page - 1 }),
        'blue',
      );
      prev.disabled = list.page === 0;
      const next = clientButton(
        '›',
        () => send({ type: 'guild', op: 'board', page: list.page + 1 }),
        'blue',
      );
      next.disabled = list.page >= list.pages - 1;
      pager.append(prev, node('span', `${list.page + 1} / ${list.pages}`), next);
      foot.append(pager);
    }
    foot.append(
      clientButton(
        'New post',
        () => {
          boardCompose = { title: '', text: '', icon: 0, notice: false };
          refreshWindows('board');
        },
        'orange',
      ),
    );
  }
  w.append(body, foot);
  return w;
}
