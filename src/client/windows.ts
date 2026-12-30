// Which window draws what, and redrawing the open ones when that changes.
import type { WinKey } from './keys.ts';
import type { Spec } from './desk.ts';
import type { CarnivalView } from '../game/carnival.ts';
import type { Stats } from '../browser/messages.ts';
import { desk, keymap, macros, my, scene } from './state.ts';
import { bagTab, equipWindow, inventoryWindow, itemOf, tabOf } from './bag.ts';
import { statDetail, statWindow } from './statwindow.ts';
import { skillBook, skillWindow } from './skillwindow.ts';
import { questTab, questWindow } from './quests.ts';
import { crowd, friendsTab, friendsWindow } from './friends.ts';
import { messengerWindow } from './messenger.ts';
import { guildTab, guildWindow, noticeEditing } from './guild.ts';
import { cashWindow } from './cashshop.ts';
import { achievementsWindow } from './achievements.ts';
import { mailWindow } from './mail.ts';
import { marketMode, marketWindow } from './market.ts';
import { macroPick, macroWindow } from './macrowindow.ts';
import { settingsWindow } from './settings.ts';
import { dragging, keyPick, keyWindow, refreshDock } from './keyboard.ts';
import { adminState, adminWindow } from './adminwindow.ts';
import { button, content, dialog, el, log, say } from './page.ts';
import { close, panel } from './panel.ts';
import { help, menu } from './menu.ts';
import { action, send } from './controls.ts';
import { carnivalTab, carnivalView } from './events.ts';
import { tradeTab } from './shops.ts';
import { boardCompose } from './board.ts';
import { specialItem } from './special.ts';
import { scrollPick } from './scrollwindow.ts';
import { sfx, soundOn, tone, volume } from './sound.ts';
import { statusBar } from './hud.ts';

function spec(kind: WinKey): Spec | undefined {
  const s = my.stats;
  if (!s) return;
  switch (kind) {
    case 'items':
      return { build: () => inventoryWindow(my.stats!), at: [0.97, 0.3] };
    case 'equip':
      return { build: () => equipWindow(my.stats!), at: [0.6, 0.25] };
    case 'stats':
      return { build: () => statWindow(my.stats!), at: [0.03, 0.3] };
    case 'skills':
      return { build: () => skillWindow(my.stats!), at: [0.32, 0.2] };
    case 'quests':
      return { build: () => questWindow(), at: [0.75, 0.18] };
    case 'friends':
      return { build: () => friendsWindow(), at: [0.22, 0.22] };
    case 'messenger':
      return { build: () => messengerWindow(), at: [0.7, 0.55] };
    case 'guild':
      return { build: () => guildWindow(), at: [0.3, 0.18] };
    case 'cash':
      return { build: () => cashWindow(my.stats!), at: [0.5, 0.3] };
    case 'achievements':
      return { build: achievementsWindow, at: [0.5, 0.25] };
    case 'mail':
      return { build: mailWindow, at: [0.5, 0.25] };
    case 'market':
      return { build: () => marketWindow(my.stats!), at: [0.5, 0.25] };
    case 'macros':
      return { build: () => macroWindow(my.stats!), at: [0.62, 0.3] };
    case 'settings':
      return { build: () => settingsWindow(), at: [0.5, 0.35] };
    case 'keys':
      return { build: () => keyWindow(my.stats!), at: [0.5, 0.97] };
    case 'admin':
      return s.admin ? { build: () => adminWindow(my.stats!), at: [0.02, 0.04] } : undefined;
  }
}

/** Open a game window, or with toggle close it when it is showing. */
export function openWindow(kind: WinKey, toggle = false) {
  if (kind === 'menu') return toggle && dialog.open && my.modal === 'menu' ? close() : menu();
  if (kind === 'help') return help();
  const s = spec(kind);
  if (!s) return kind === 'admin' && my.stats ? say('Only administrators can open that.') : undefined;
  if (toggle && desk.has(kind)) return desk.close(kind);
  if (kind === 'cash') send({ type: 'cash', op: 'open' });
  if (kind === 'achievements') send({ type: 'achievements' });
  if (kind === 'mail') send({ type: 'mail', request: { op: 'open' } });
  if (kind === 'market') {
    send({ type: 'market', op: 'open' });
    if (marketMode === 'sales' || marketMode === 'receipts' || marketMode === 'ranks')
      send({ type: 'marketRecords', mode: marketMode });
  }
  if (kind === 'messenger' && !crowd?.messenger) send({ type: 'messenger', op: 'open' });
  signatures.set(kind, signature(kind));
  desk.show(kind, s);
}

// Windows rebuild only when what they show has changed, so a stream of HP
// updates in a fight does not disturb hovering, dragging or scrolling.
export const signatures = new Map<string, string>();

export function signature(kind: string) {
  const s = my.stats;
  if (!s) return '';
  const look = my.looks?.look ?? '';
  switch (kind) {
    case 'items':
      return JSON.stringify([s.items.filter((i) => i.slot > 0), s.meso, bagTab, my.pending]);
    case 'equip':
      return JSON.stringify([s.items.filter((i) => i.slot < 0 || i.pet?.out), look]);
    case 'stats': {
      const { skills: _, items: __, admin: ___, ...rest } = s;
      return JSON.stringify([rest, look, statDetail, crowd?.guild?.name]);
    }
    case 'skills':
      return JSON.stringify([s.skills, s.sp, s.job, my.keyVersion, my.pending, skillBook]);
    case 'quests':
      return JSON.stringify([my.questLog, questTab]);
    case 'carnival': {
      const { seconds: _, ...rest } = carnivalView ?? ({} as Partial<CarnivalView>);
      return JSON.stringify([rest, carnivalTab]);
    }
    case 'friends': {
      const { trade: _, stall: __, messenger: ___, game: ____, ...rest } = crowd ?? {};
      return JSON.stringify([rest, friendsTab]);
    }
    case 'trade':
      return JSON.stringify([crowd?.trade, s.items.filter((i) => i.slot > 0), s.meso, tradeTab]);
    case 'messenger':
      return JSON.stringify(crowd?.messenger ?? null);
    case 'game':
      return JSON.stringify([crowd?.game, my.naming]);
    case 'stall':
      return JSON.stringify([
        crowd?.stall,
        my.naming,
        s.items.filter((i) => i.slot > 0),
        s.meso,
        tradeTab,
      ]);
    case 'guild':
      return JSON.stringify([
        crowd?.guild,
        crowd?.founding,
        guildTab,
        noticeEditing,
        my.draft,
        my.ranking,
      ]);
    case 'board':
      return JSON.stringify([my.boardData, boardCompose, crowd?.guild?.rank]);
    case 'special': {
      const item = specialItem && itemOf(specialItem.uid);
      return JSON.stringify([specialItem, item?.id, item?.quantity, my.rocksView]);
    }
    case 'scroll':
      return JSON.stringify([scrollPick, s.items.filter((i) => tabOf(i) < 3)]);
    case 'profile':
      return JSON.stringify(my.profileData);
    case 'cash':
      return JSON.stringify([my.cashData, s.meso]);
    case 'macros':
      return JSON.stringify([
        macros.list,
        macroPick,
        my.keyVersion,
        my.pending,
        s.skills.filter((k) => k.active && k.level).map((k) => k.id),
      ]);
    case 'market':
      return JSON.stringify([
        my.marketData,
        marketMode,
        s.items.filter((i) => i.slot > 0),
        s.meso,
        tradeTab,
      ]);
    case 'settings':
      return JSON.stringify([
        volume(),
        my.uiSize,
        keymap.bufferJumps,
        soundOn(),
        el('where').classList.contains('nomap'),
      ]);
    case 'keys':
      return JSON.stringify([
        s.items.filter((i) => tabOf(i) === 2 && i.slot > 0),
        s.skills,
        my.keyVersion,
        keyPick,
      ]);
    case 'admin':
      return JSON.stringify([s.admin, s.level, s.job, adminState]);
    case 'shop':
    case 'storage':
      return JSON.stringify([
        s.items.filter((i) => i.slot > 0),
        s.meso,
        tradeTab,
        kind === 'shop' ? my.shopData : my.vaultData,
      ]);
  }
  return '';
}

export function refreshWindows(...force: string[]) {
  if (dragging) return;
  for (const kind of desk.kinds()) {
    const sig = signature(kind);
    if (force.includes(kind) || signatures.get(kind) !== sig) {
      signatures.set(kind, sig);
      desk.refresh(kind);
    }
  }
}

export function update(s: Stats) {
  if (my.stats) {
    if (s.level > my.stats.level) {
      scene.pop('LEVEL UP!');
      sfx('Game/LevelUp');
      tone(659, 0.3);
      tone(880, 0.4, 0.1);
      tone(1318, 0.5, 0.2);
    } else if (s.exp > my.stats.exp) scene.pop('+' + (s.exp - my.stats.exp) + ' XP', '#beff8c');
    if (s.hp < my.stats.hp) scene.pop('−' + (my.stats.hp - s.hp), '#ff9999');
    if (s.meso > my.stats.meso) {
      log('+' + (s.meso - my.stats.meso) + ' mesos');
      tone(1150, 0.18);
    }
  }
  // Ledger retains unchanged lists. HP and XP reports need no new icon
  // requests or DOM replacements on the quick slots.
  const changed = my.stats?.items !== s.items || my.stats?.skills !== s.skills;
  my.stats = s;
  statusBar(s);
  if (!s.hp) {
    panel('Knocked out', 'dead', false);
    content.append(button('Revive in town', () => action('revive'), 'gold'));
  }
  if (!s.admin) desk.close('admin');
  refreshWindows();
  if (changed) refreshDock();
}
