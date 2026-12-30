// The menu, channel list and help, and the buttons that open them.
import type { Event as Message } from '../browser/messages.ts';
import type { WinKey } from './keys.ts';
import { close, focusables, panel } from './panel.ts';
import { button, content, dialog, el, game, node, say } from './page.ts';
import { openWindow, refreshWindows } from './windows.ts';
import { action, boundKeys, send } from './controls.ts';
import { desk, keymap, my } from './state.ts';
import * as keyset from './keys.ts';
import { nameOf } from './keyboard.ts';
import { npcWindow } from './quests.ts';
import { soundOn, toggle } from './sound.ts';

/** The one menu, in the game and on the login screens, which have fewer things to choose. */
export function menu() {
  const playing = !game.hidden;
  panel(playing ? 'Adventure menu' : 'Menu');
  const to = (label: string, window: WinKey) =>
    button(label, () => {
      close();
      openWindow(window);
    });
  content.append(button(playing ? 'Resume' : 'Close', close, 'gold'));
  if (playing) content.append(to('Settings', 'settings'));
  content.append(
    button('How to play', help),
    button('Sound: ' + (soundOn() ? 'on' : 'off'), () => {
      toggle();
      refreshWindows('settings');
      menu();
    }),
  );
  // Phones that can't show a page full screen don't offer it.
  if (document.fullscreenEnabled)
    content.append(button(document.fullscreenElement ? 'Leave full screen' : 'Full screen', fullScreen));
  if (!playing) return;
  content.append(
    to('Messenger', 'messenger'),
    to('Skill macros', 'macros'),
    to('Trading Post', 'market'),
    to('Mail', 'mail'),
    to('Achievements', 'achievements'),
    button('Return to town', () => {
      close();
      action('town');
    }),
    button('Change channel', channelPanel),
    button('Switch character', () => send({ type: 'roster' })),
    button('Sign out', () => location.reload(), 'link'),
  );
}

function fullScreen() {
  close();
  void (
    document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
  ).catch(() => say('Full screen is unavailable.'));
}

/** Carry on with the same character on another channel. */
function channelPanel() {
  panel('Change channel');
  const here = my.field?.channel;
  for (let i = 0; i < (my.hello?.channels ?? 0); i++) {
    const b = button(`Channel ${i + 1}${i + 1 === here ? ' · you are here' : ''}`, () => {
      close();
      send({ type: 'channel', channel: i });
    });
    b.disabled = i + 1 === here;
    content.append(b);
  }
  content.append(button('Back', menu, 'link'));
}

export function help() {
  panel('How to play');
  const rows: [string, string][] = [
    ['← →', 'Move'],
    ['↑', 'Portal, climb'],
    ['↓ + jump', 'Drop down'],
    ['Enter', 'Chat'],
    ['Esc', 'Close a window, or the menu'],
  ];
  // Controls and windows only: skills, items and macros are in Key setting.
  const seen = new Map<string, string[]>();
  for (const row of keyset.layout.flat().concat(keyset.padLayout.flat())) {
    const b = keymap.get(row);
    if (!b || (b.t !== 'act' && b.t !== 'win')) continue;
    const name = nameOf(b);
    seen.set(name, [...(seen.get(name) ?? []), keyset.label(row)]);
  }
  for (const [name, keys] of seen) rows.push([[...new Set(keys)].join(' / '), name]);
  const list = node('div', '', 'keylist');
  for (const [key, text] of rows) list.append(node('kbd', key), node('span', text));
  content.append(
    list,
    node(
      'p',
      'Click a villager to talk. Skills, potions and macros on your keys are listed in Key setting; drag them onto the quick slots too.',
    ),
    ...(!game.hidden
      ? [
          button('Key setting', () => {
            close();
            openWindow('keys');
          }),
        ]
      : []),
    button('Got it', close, 'gold'),
  );
}

export function dialogue(d: Extract<Message, { type: 'dialogue' }>) {
  panel(d.name, 'dialogue');
  npcWindow(d);
}

// The shortcut menu above the status bar lists every window with its key.
export function shortcutMenu() {
  const pop = el('sb-pop');
  if (pop.matches(':popover-open')) return pop.hidePopover();
  pop.replaceChildren(
    ...(Object.keys(keyset.winNames) as WinKey[])
      .filter((k) => k !== 'admin' || my.stats?.admin)
      .map((k) => {
        const b = button('', () => {
          pop.hidePopover();
          openWindow(k);
        });
        b.append(node('span', keyset.winNames[k]));
        const keys = boundKeys({ t: 'win', k });
        if (keys.length) b.append(node('kbd', keys[0]));
        return b;
      }),
  );
  if (desk.kinds().length) {
    const all = button('Close all windows', () => {
      pop.hidePopover();
      desk.closeAll();
    });
    all.classList.add('quiet');
    pop.append(all);
  }
  pop.showPopover();
  const r = el('sb-short').getBoundingClientRect();
  pop.style.left = Math.max(8, r.right - pop.offsetWidth) + 'px';
  pop.style.top = r.top - pop.offsetHeight - 8 + 'px';
}

el('close').onclick = close;

// In modal panels the arrows move between buttons, and 1 to 9 pick an NPC's options.
dialog.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).tagName === 'INPUT') return;
  const n = /^(Digit|Numpad)([1-9])$/.exec(e.code);
  if (n) {
    const choice = content.querySelectorAll<HTMLButtonElement>('.choices button, #content > button')[
      Number(n[2]) - 1
    ];
    if (choice) {
      e.preventDefault();
      choice.click();
    }
    return;
  }
  const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.code];
  if (!d) return;
  e.preventDefault();
  moveFocus(d);
});

function moveFocus(d: number) {
  const items = focusables().filter((b) => b.id !== 'close' && b.offsetParent);
  if (!items.length) return;
  const i = items.indexOf(document.activeElement as HTMLElement);
  const next = i < 0 ? (d > 0 ? 0 : items.length - 1) : (i + d + items.length) % items.length;
  items[next]!.focus();
}

export function padDialog(button: number) {
  if (button === 0) {
    const active = document.activeElement;
    if (active instanceof HTMLButtonElement && dialog.contains(active)) active.click();
  } else if (button === 1 || button === 9) {
    if (!el('close').hidden) close();
  } else if (button >= 12) moveFocus(button % 2 ? 1 : -1);
}

dialog.oncancel = (e) => {
  e.preventDefault();
  if (!el('close').hidden) close();
};

el('bt-menu').onclick = menu;
