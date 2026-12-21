// The status bar and quick slots, and how large the interface is drawn.
import type { Stats } from '../browser/messages.ts';
import { my } from './state.ts';
import { el, message, node } from './page.ts';
import { iconOf, jobs, skillPicture } from './parts.ts';
import * as keyset from './keys.ts';
import { keyCap } from './keyboard.ts';
import { menu, shortcutMenu } from './menu.ts';
import { openWindow } from './windows.ts';
import { Timers } from './timers.ts';
import { send } from './controls.ts';

export function uiScale() {
  const ui = Math.max(
    0.5,
    // A phone held upright folds the status bar in two, so it needs less width.
    Math.min(
      innerWidth / (innerWidth <= 600 ? 480 : 800),
      Math.max(1, Math.round((innerHeight / 600) * 2) / 2),
    ) * my.uiSize,
  );
  document.documentElement.style.setProperty('--ui', String(ui));
}

export function statusBar(s: Stats) {
  el('sb-level').replaceChildren(node('b', String(s.level)));
  el('sb-name').querySelector('b')!.textContent = s.name;
  el('sb-name').querySelector('small')!.textContent = jobs[s.job] ?? '';
  const gauge = (k: string, value: number, max: number, text: string) => {
    const g = el('sb-gauges').querySelector<HTMLElement>(`[data-k="${k}"]`)!;
    const ratio = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
    g.style.setProperty('--fill', ratio * 100 + '%');
    g.querySelector('span')!.textContent = text;
  };
  gauge('hp', s.hp, s.maxHp, `${s.hp} / ${s.maxHp}`);
  gauge('mp', s.mp, s.maxMp, `${s.mp} / ${s.maxMp}`);
  const pct = s.next > 0 ? ((s.exp / s.next) * 100).toFixed(2) : '0.00';
  gauge('exp', s.exp, s.next, `${s.exp} [${pct}%]`);
}

export function setupGameUI() {
  el('sb-chatline').append(el('chat'));
  message.placeholder = 'Press Enter to chat';
  const box = el('quickslot');
  box.replaceChildren(...keyset.dock.map((code) => keyCap(code, 'dock')));
  el('sb-quick').onclick = () => {
    box.hidden = !box.hidden;
    el('sb-quick').setAttribute('aria-pressed', String(!box.hidden));
  };
  el('sb-menu').onclick = menu;
  el<HTMLButtonElement>('sb-shop').disabled = false;
  el('sb-shop').onclick = () => openWindow('cash', true);
  el('sb-short').onclick = () => shortcutMenu();
  el('sb-key').onclick = () => openWindow('keys', true);
  if (my.stats) statusBar(my.stats);
}

export const timers = new Timers(
  el('timers'),
  el('quickslot'),
  (id, into) => {
    if (id < 0) return iconOf(-id, into);
    into.append(skillPicture(id));
  },
  (id) => send({ type: 'unbuff', id }),
);
