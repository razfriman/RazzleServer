// Upgrade scrolls: pick the equipment to try one on.
import type { Item } from './bag.ts';
import type { Stats } from '../browser/messages.ts';
import { refreshWindows, signature, signatures } from './windows.ts';
import { desk, my } from './state.ts';
import { itemOf, tabOf } from './bag.ts';
import { clientButton, frame, iconOf } from './parts.ts';
import { button, node } from './page.ts';
import { attachTip } from './tooltip.ts';
import { scrollFits, whiteScroll } from './scrolls.ts';
import { send } from './controls.ts';

export let scrollPick: { uid: number; id: number; gear?: number; white: boolean } | undefined;

export function scrollWindow(item: Item, gear?: number) {
  scrollPick = { uid: item.uid, id: item.id, gear, white: scrollPick?.white ?? false };
  signatures.set('scroll', signature('scroll'));
  desk.show('scroll', { build: () => scrollBody(my.stats!), at: [0.5, 0.3] });
}

function scrollBody(s: Stats) {
  const pick = scrollPick!;
  // The stack in hand may be used up while another remains.
  const paper = itemOf(pick.uid) ?? s.items.find((i) => i.id === pick.id && i.slot > 0);
  const w = frame('w-special', paper?.name ?? 'Upgrade scroll');
  if (!paper) {
    w.append(node('p', 'That was the last one.', 'hint'));
    return w;
  }
  const left = s.items
    .filter((i) => i.id === paper.id && i.slot > 0)
    .reduce((n, i) => n + i.quantity, 0);
  const head = node('div', '', 'sphead');
  const icon = node('span', '', 'icon');
  iconOf(paper.id, icon);
  attachTip(icon, paper, () => my.stats, iconOf);
  head.append(icon, node('b', paper.name), node('small', left > 1 ? `${left} left` : 'Last one'));
  const list = node('div', '', 'slots gear');
  list.dataset.scroll = 'gear';
  const fits = s.items
    .filter((i) => tabOf(i) === 1 && scrollFits(paper.id, i.id) && i.slots)
    .sort((a, b) => a.slot - b.slot);
  if (!fits.some((i) => i.uid === pick.gear)) pick.gear = fits[0]?.uid;
  for (const i of fits) {
    const b = button('', () => {
      pick.gear = i.uid;
      refreshWindows('scroll');
    });
    b.className = 'slot';
    b.setAttribute('aria-pressed', String(i.uid === pick.gear));
    b.setAttribute('aria-label', `${i.name}, ${i.slots} upgrades left${i.slot < 0 ? ', worn' : ''}`);
    iconOf(i.id, b);
    attachTip(b, i, () => my.stats, iconOf);
    b.append(node('span', String(i.slots), 'qty'));
    if (i.slot < 0) b.classList.add('worn');
    list.append(b);
  }
  w.append(head);
  if (!fits.length)
    w.append(node('p', 'You have nothing this scroll goes on with an upgrade left.', 'hint'));
  else w.append(list);
  const whites = s.items.filter((i) => i.id === whiteScroll).reduce((n, i) => n + i.quantity, 0);
  if (!whites) pick.white = false;
  else {
    const lab = node('label', '', 'check');
    const box = node('input');
    box.type = 'checkbox';
    box.checked = pick.white;
    box.onchange = () => (pick.white = box.checked);
    lab.append(box, node('span', `Use a White Scroll to keep the slot if it fails (${whites} left)`));
    w.append(lab);
  }
  const foot = node('footer');
  const go = clientButton('Upgrade', () => {
    if (pick.gear)
      send({ type: 'scroll', uid: paper.uid, gear: pick.gear, ...(pick.white && { white: true }) });
  });
  go.disabled = !pick.gear;
  foot.append(
    go,
    clientButton('Close', () => desk.close('scroll'), 'blue'),
  );
  w.append(foot);
  return w;
}
