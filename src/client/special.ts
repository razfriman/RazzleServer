// Items that need more than a click: megaphones, weather, teleport rocks and the like.
import { nameTag } from './benefits.ts';
import type { SpecialKind } from './cashitems.ts';
import type { Item } from './bag.ts';
import { isPermit, specialKind } from './cashitems.ts';
import { nameStall } from './stalls.ts';
import { isGameSet, nameRoom } from './minigames.ts';
import { isScroll, whiteScroll } from './scrolls.ts';
import { scrollWindow } from './scrollwindow.ts';
import { el, log, node } from './page.ts';
import { send } from './controls.ts';
import { desk, my } from './state.ts';
import { signature, signatures } from './windows.ts';
import { itemOf } from './bag.ts';
import { clientButton, frame, iconOf } from './parts.ts';
import { nameForm } from './panel.ts';

// Teleport Rock and AP reset each open a small window; sacks of mesos and the
// congratulatory song work at once. ----
export let specialItem: { uid: number; id: number; kind: SpecialKind | 'nameTag' } | undefined;

/** Use an item: cash items that need a choice open their window first. */
export function useItem(item: Item | undefined) {
  if (!item || !item.usable) return;
  const { uid } = item;
  if (isPermit(item.id)) return nameStall();
  if (isGameSet(item.id)) return nameRoom(item.id);
  if (isScroll(item.id)) return scrollWindow(item);
  if (item.id === whiteScroll) return log('Use an upgrade scroll and tick the White Scroll there.');
  const kind = item.id === nameTag ? 'nameTag' : specialKind(item.id);
  if (!kind) return send({ type: 'item', uid });
  if (kind === 'instant') return send({ type: 'special', uid });
  specialItem = { uid, id: item.id, kind };
  if (kind === 'rock') send({ type: 'rock', op: 'list' });
  if (desk.has('special')) desk.close('special');
  signatures.set('special', signature('special'));
  desk.show('special', { build: () => specialWindow(), at: [0.5, 0.3] });
}

function specialWindow() {
  const sp = specialItem;
  const item = sp && itemOf(sp.uid);
  const w = frame('w-special', item?.name ?? 'Item');
  if (!sp || !item || item.id !== sp.id) {
    w.append(node('p', 'That item is gone.', 'hint'));
    return w;
  }
  const head = node('div', '', 'sphead');
  const icon = node('span', '', 'icon');
  iconOf(item.id, icon);
  // Cash items each take a stack of their own: count them all.
  const left = (my.stats?.items ?? [])
    .filter((i) => i.id === item.id && i.slot > 0)
    .reduce((n, i) => n + i.quantity, 0);
  head.append(icon, node('b', item.name), node('small', left > 1 ? `${left} left` : 'Last one'));
  w.append(head);
  const foot = node('footer');
  const close = () => desk.close('special');
  if (sp.kind === 'megaphone' || sp.kind === 'world' || sp.kind === 'weather') {
    const form = node('form', '', 'spform');
    const input = node('input');
    input.maxLength = 60;
    input.placeholder =
      sp.kind === 'weather' ? 'A message to show with the weather' : 'What do you want to shout?';
    input.setAttribute('aria-label', 'Message');
    const count = node('small', '0 / 60', 'count');
    const preview = node(
      'div',
      '',
      'preview ' + (sp.kind === 'world' ? 'c-world' : sp.kind === 'weather' ? 'c-weather' : 'c-mega'),
    );
    const me = my.stats?.name ?? '';
    const show = () => {
      count.textContent = `${input.value.length} / 60`;
      preview.textContent = (sp.kind === 'weather' ? '' : me + ' : ') + (input.value || '…');
    };
    input.oninput = show;
    show();
    form.append(
      node(
        'p',
        sp.kind === 'world'
          ? 'Everyone on every channel of this world sees your message.'
          : sp.kind === 'weather'
            ? 'Fills this map with weather for 30 seconds, with your message.'
            : 'Everyone on this map sees your message.',
      ),
      input,
      count,
      preview,
    );
    let whisper: HTMLInputElement | undefined;
    if (sp.kind === 'world') {
      const lab = node('label', '', 'check');
      whisper = node('input');
      whisper.type = 'checkbox';
      whisper.checked = true;
      lab.append(whisper, node('span', 'Let people whisper back from the message'));
      form.append(lab);
    }
    form.onsubmit = (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return input.focus();
      send({ type: 'special', uid: sp.uid, text, ...(whisper && { whisper: whisper.checked }) });
      close();
    };
    w.append(form);
    foot.append(
      clientButton('Send', () => form.requestSubmit(), 'orange'),
      clientButton('Cancel', close, 'blue'),
    );
    setTimeout(() => input.focus());
  } else if (sp.kind === 'rock') {
    const r = my.rocksView;
    const body = node('div', '', 'well rocks');
    if (!r) body.append(node('p', 'Loading…', 'hint'));
    else {
      body.append(node('h3', `Saved maps · ${r.maps.length} of 5`));
      if (!r.maps.length)
        body.append(node('p', 'No maps saved yet. Save this one to come back to it.', 'hint'));
      for (const m of r.maps) {
        const row = node('div', '', 'rock');
        row.append(
          node('b', m.name),
          clientButton(
            'Go',
            () => {
              send({ type: 'special', uid: sp.uid, map: m.id });
              close();
            },
            'orange',
          ),
          clientButton('Forget', () => send({ type: 'rock', op: 'forget', map: m.id }), 'blue'),
        );
        row.classList.toggle('here', m.id === r.here.id);
        body.append(row);
      }
      const save = clientButton(
        `Save ${r.here.name}`,
        () => send({ type: 'rock', op: 'save' }),
        'green',
      );
      save.disabled = !r.here.allowed || r.maps.length >= 5 || r.maps.some((m) => m.id === r.here.id);
      save.title = !r.here.allowed
        ? 'This map cannot be saved.'
        : r.maps.length >= 5
          ? 'Forget a map to make room.'
          : '';
      body.append(save);
      body.append(node('h3', 'Go to a player'));
      body.append(
        nameForm('Name', 'Go', (name) => {
          send({ type: 'special', uid: sp.uid, name });
          close();
        }),
      );
    }
    w.append(body);
    foot.append(
      node('small', 'A trip uses one rock. Saving and forgetting are free.', 'hint'),
      clientButton('Close', close, 'blue'),
    );
  } else if (sp.kind === 'nameTag') {
    const pet = my.stats?.items.find((i) => i.pet?.out && (i.pet.order ?? 1) === 1)?.pet;
    if (!pet) w.append(node('p', 'Call your pet out first.', 'hint'));
    else
      w.append(
        node('p', 'Rename ' + pet.name + ' using 4–12 letters or numbers. This uses one tag.'),
        nameForm('New pet name', 'Rename', (name) => {
          send({ type: 'special', uid: sp.uid, name });
          close();
        }),
      );
    foot.append(clientButton('Cancel', close, 'blue'));
  } else if (sp.kind === 'reset') {
    const s = my.stats!;
    const keysAp = ['str', 'dex', 'int', 'luk'] as const;
    const names = { str: 'STR', dex: 'DEX', int: 'INT', luk: 'LUK' };
    const form = node('form', '', 'spform reset');
    const pick = (label: string, start: (typeof keysAp)[number]) => {
      const sel = node('select');
      sel.setAttribute('aria-label', label);
      for (const k of keysAp) {
        const o = node('option', `${names[k]} · ${s[k]}`);
        o.value = k;
        o.selected = k === start;
        sel.append(o);
      }
      const lab = node('label');
      lab.append(node('span', label), sel);
      form.append(lab);
      return sel;
    };
    form.append(
      node('p', 'Moves one ability point from one stat to another. A stat cannot go below 4.'),
    );
    const add = pick('Raise', 'dex'),
      sub = pick('Lower', 'str');
    form.onsubmit = (e) => {
      e.preventDefault();
      if (add.value === sub.value) return log('Choose two different stats.');
      send({
        type: 'special',
        uid: sp.uid,
        add: add.value as (typeof keysAp)[number],
        subtract: sub.value as (typeof keysAp)[number],
      });
      close();
    };
    w.append(form);
    foot.append(
      clientButton('Move a point', () => form.requestSubmit(), 'orange'),
      clientButton('Cancel', close, 'blue'),
    );
  }
  w.append(foot);
  return w;
}

export function weatherNote(item: number, text: string, ms: number) {
  const box = el('weather-note');
  box.replaceChildren();
  if (!text || ms <= 0) return void (box.hidden = true);
  const icon = node('span', '', 'icon');
  iconOf(item, icon);
  box.append(icon, node('span', text));
  box.hidden = false;
  clearTimeout(weatherTimer);
  weatherTimer = window.setTimeout(() => (box.hidden = true), ms);
}

let weatherTimer = 0;
