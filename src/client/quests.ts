// The quest log, and talking to the people who give them.
import type { Event as Message } from '../browser/messages.ts';
import { button, content, node } from './page.ts';
import { clientButton, drawHero, frame, iconOf } from './parts.ts';
import { my } from './state.ts';
import { refreshWindows } from './windows.ts';
import { close } from './panel.ts';
import { send } from './controls.ts';
import * as art from './art.ts';

// The quest log: what is in progress with its goals, and what is open to start.
export type QuestLog = Extract<Message, { type: 'quests' }>;

export let questTab: 'active' | 'open' = 'active';

function rewards(r: QuestLog['active'][number]['reward']) {
  const row = node('div', '', 'rewards');
  if (r.exp) row.append(node('span', r.exp.toLocaleString() + ' EXP', 'chip exp'));
  if (r.meso) row.append(node('span', r.meso.toLocaleString() + ' mesos', 'chip meso'));
  if (r.item) row.append(node('span', r.item, 'chip item'));
  return row;
}

export function questWindow() {
  const w = frame('w-quest', 'Quests');
  const log = my.questLog;
  const tabs = node('div', '', 'tabs');
  tabs.setAttribute('role', 'tablist');
  for (const [key, name, n] of [
    ['active', 'In progress', log?.active.length ?? 0],
    ['open', 'Available', log?.open.length ?? 0],
  ] as const) {
    const t = button('', () => {
      questTab = key;
      refreshWindows('quests');
    });
    t.setAttribute('role', 'tab');
    t.setAttribute('aria-selected', String(questTab === key));
    t.append(name);
    if (n) t.append(node('small', String(n)));
    tabs.append(t);
  }
  const list = node('div', '', 'well quests');
  list.dataset.scroll = 'quests-' + questTab;
  const where = (npc: string, map: string) => node('small', npc + (map ? ' · ' + map : ''), 'where');
  if (questTab === 'active') {
    if (!log?.active.length) {
      const empty = node('div', '', 'empty');
      empty.append(
        node('b', 'No quests in progress'),
        node('p', 'Look for a gold ! over an NPC, or check the Available tab.'),
      );
      list.append(empty);
    }
    for (const q of log?.active ?? []) {
      const card = node('article', '', 'quest' + (q.ready ? ' ready' : ''));
      const head = node('div', '', 'head');
      head.append(node('b', q.title), node('span', q.ready ? 'Ready' : 'In progress', 'state'));
      card.append(head);
      if (q.text) card.append(node('p', q.text, 'story'));
      for (const g of q.goals) {
        const goal = node('div', '', 'goal' + (g.have >= g.need ? ' met' : ''));
        const bar = node('i', '', 'bar');
        bar.style.setProperty('--fill', (g.need ? (g.have / g.need) * 100 : 100) + '%');
        goal.append(node('span', g.text), node('output', g.have + ' / ' + g.need), bar);
        card.append(goal);
      }
      card.append(
        node(
          'p',
          (q.ready ? 'Report to ' : 'Then report to ') + q.npc + (q.where ? ' in ' + q.where : '') + '.',
          'to',
        ),
        rewards(q.reward),
      );
      list.append(card);
    }
  } else {
    if (!log?.open.length) {
      const empty = node('div', '', 'empty');
      empty.append(node('b', 'Nothing new right now'), node('p', 'More quests open as you level up.'));
      list.append(empty);
    }
    for (const q of log?.open ?? []) {
      const card = node('article', '', 'quest open');
      const head = node('div', '', 'head');
      head.append(node('b', q.title), node('span', 'Lv. ' + q.level, 'lv'));
      card.append(head);
      if (q.text) card.append(node('p', q.text, 'story'));
      card.append(where('Start with ' + q.npc, q.where), rewards(q.reward));
      list.append(card);
    }
  }
  const foot = node('footer');
  foot.append(node('b', 'Completed'), node('output', String(log?.done ?? 0), 'box'));
  w.append(tabs, list, foot);
  return w;
}

// The NPC chat box: portrait and name on the left, text and choices on the right.
export function npcWindow(d: Extract<Message, { type: 'dialogue' }>) {
  const w = node('section', '', 'w w-npc');
  const side = node('div', '', 'portrait');
  const face = node('canvas');
  face.width = 240;
  face.height = 240;
  const template = d.npc ?? my.field?.npcs.find((n) => n.name === d.name)?.template;
  if (template) drawNpc(face, template);
  side.append(face, node('span', d.name, 'tag'));
  const text = node('div', '', 'text');
  text.append(rich(d.text));
  function reply(answer: number) {
    my.modal = '';
    close();
    send({ type: 'reply', answer });
  }
  const foot = node('footer');
  foot.append(clientButton('End chat', () => close(), 'green'));
  const right = node('div', '', 'right');
  const tones: Record<string, string> = {
    next: 'blue',
    continue: 'blue',
    back: 'blue',
    previous: 'blue',
  };
  const plain = /^(ok|next|continue|yes|no|back|previous|accept|decline|close)$/i;
  if (d.range) {
    const n = node('input');
    n.type = 'number';
    n.min = String(d.range[0]);
    n.max = String(d.range[1]);
    n.value = n.min;
    text.append(n);
    right.append(clientButton('OK', () => n.value && n.reportValidity() && reply(Number(n.value))));
  } else if (d.options.length <= 3 && d.options.every((o) => plain.test(o))) {
    d.options.forEach((o, i) =>
      right.append(clientButton(o, () => reply(i), tones[o.toLowerCase()] ?? 'orange')),
    );
  } else {
    const list = node('ul', '', 'choices');
    d.options.forEach((o, i) => {
      const li = node('li');
      const b = button('', () => reply(i));
      if (i < 9) b.append(node('kbd', String(i + 1)));
      b.append(node('span', o));
      li.append(b);
      list.append(li);
    });
    text.append(list);
  }
  foot.append(right);
  w.append(side, text, foot);
  content.append(w);
  (right.querySelector('button') ?? text.querySelector('li button'))?.focus({ preventScroll: true });
}

// NPC text in the client's codes: #b blue, #r red, #d purple, #g green, #k
// plain, #e bold, #n normal, and #i<id># or #v<id># for an item's icon.
function rich(text: string) {
  const p = node('p');
  let color = '',
    bold = false;
  for (const part of text.split(/(#[bkrdgen]|#[iv]\d+#)/)) {
    if (!part) continue;
    const code = /^#([bkrdgen])$/.exec(part)?.[1];
    if (code) {
      if (code === 'e') bold = true;
      else if (code === 'n') bold = false;
      else color = code === 'k' ? '' : code;
      continue;
    }
    const icon = /^#[iv](\d+)#$/.exec(part)?.[1];
    if (icon) {
      const span = node('span', '', 'inline-icon');
      iconOf(Number(icon), span);
      p.append(span);
      continue;
    }
    const span = node('span', part);
    if (color) span.className = 'c-' + color;
    if (bold) span.classList.add('strong');
    p.append(span);
  }
  return p;
}

// Draw an NPC's standing frame at twice its size, feet on the portrait floor.
function drawNpc(canvas: HTMLCanvasElement, template: number, attempt = 0) {
  const frames = art.life('npc', template);
  const f = frames?.stand?.[0] ?? (frames && Object.values(frames)[0]?.[0]);
  const c = canvas.getContext('2d')!;
  if (!art.available) return drawHero(canvas, 3, true);
  c.imageSmoothingEnabled = false;
  if (f) {
    c.setTransform(2, 0, 0, 2, 0, 0);
    const scale = Math.min(1, 110 / f.h, 110 / f.w);
    c.scale(scale, scale);
    if (art.draw(c, f, 60 / scale, 114 / scale)) return;
  }
  if (attempt < 30) setTimeout(() => canvas.isConnected && drawNpc(canvas, template, attempt + 1), 100);
}
