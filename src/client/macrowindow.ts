// Skill macros: running one, and the window that makes them.
import type { Stats } from '../browser/messages.ts';
import type { Binding } from './keys.ts';
import { macros, my } from './state.ts';
import { clientButton, frame, skillPicture } from './parts.ts';
import { button, log, node } from './page.ts';
import { crowd } from './friends.ts';
import { boundKeys, send } from './controls.ts';
import * as keyset from './keys.ts';
import { bindNext, carry, dragType, refreshDock } from './keyboard.ts';
import { refreshWindows } from './windows.ts';

// Up to five macros of three skills each, cast one after another from one key,
// as in the later client. They live in the browser with the character's keys.
export let macroPick = 0;

let macroTimer = 0;

/** Between casts in a macro: a little over the server's swing gate and the cast animation. */
const macroGap = 640;

export const macroName = (n: number) => macros.list[n]?.name || 'Macro ' + (n + 1);

export function macroFace(n: number, into: HTMLElement) {
  const first = macros.list[n]?.skills[0];
  if (first) into.append(skillPicture(first));
  into.append(node('span', 'M' + (n + 1), 'qty'));
}

export function runMacro(n: number) {
  const m = macros.list[n];
  if (!m?.skills.length) return log(macroName(n) + ' is empty. Set it up in Skill macros.');
  if (macroTimer) return;
  const known = m.skills.filter((id) => my.stats?.skills.some((k) => k.id === id && k.level));
  if (!known.length) return log("You haven't learned the skills in " + macroName(n) + '.');
  if (m.party && crowd?.party && crowd.party.members.length > 1)
    send({ type: 'chat', to: 'party', text: 'Using ' + macroName(n) });
  let i = 0;
  const step = () => {
    send({ type: 'cast', id: known[i]! });
    i++;
    macroTimer = window.setTimeout(i < known.length ? step : () => (macroTimer = 0), macroGap);
  };
  step();
}

function setMacro(n: number, change: (m: keyset.Macro) => void) {
  const m = macros.list[n];
  if (!m) return;
  change(m);
  m.skills = m.skills.slice(0, keyset.macroLength);
  macros.save();
  my.keyVersion++;
  refreshDock();
  refreshWindows('macros', 'keys');
}

export function macroWindow(s: Stats) {
  const w = frame('w-macros', 'Skill macros');
  w.append(
    node(
      'p',
      'Put up to three skills in a macro, then give it a key. The skills are cast one after another.',
      'hint',
    ),
  );
  const active = s.skills.filter((k) => k.active && k.level);
  const list = node('div', '', 'macros');
  macros.list.forEach((m, n) => {
    const card = node('div', '', 'macro' + (n === macroPick ? ' picked' : ''));
    card.onclick = (e) => {
      if (macroPick === n || (e.target as HTMLElement).closest('input, button, label')) return;
      macroPick = n;
      refreshWindows('macros');
    };
    const binding: Binding = { t: 'macro', n };
    const badge = node('span', '', 'badge');
    macroFace(n, badge);
    if (m.skills.length) carry(badge, binding);
    badge.title = m.skills.length ? 'Drag onto a key' : 'Add skills first';
    const name = document.createElement('input');
    name.maxLength = 16;
    name.placeholder = 'Macro ' + (n + 1);
    name.value = m.name;
    name.setAttribute('aria-label', 'Name of macro ' + (n + 1));
    name.onfocus = () => {
      if (macroPick !== n) {
        macroPick = n;
        card.classList.add('picked');
      }
    };
    name.onchange = () => setMacro(n, (x) => (x.name = name.value.replace(/[^\x20-\x7e]/g, '').trim()));
    const slots = node('div', '', 'slots');
    for (let i = 0; i < keyset.macroLength; i++) {
      const id = m.skills[i];
      const slot = button(
        '',
        () => {
          if (id) setMacro(n, (x) => x.skills.splice(i, 1));
          else if (macroPick !== n) {
            macroPick = n;
            refreshWindows('macros');
          }
        },
        'slot' + (id ? ' full' : ''),
      );
      const skill = id ? s.skills.find((k) => k.id === id) : undefined;
      if (id) slot.append(skillPicture(id));
      else slot.append(node('em', String(i + 1)));
      slot.title = id ? (skill?.name ?? 'Skill') + ' · click to remove' : 'Empty · pick a skill below';
      slot.ondragover = (e) => {
        if (!e.dataTransfer!.types.includes(dragType)) return;
        e.preventDefault();
        slot.classList.add('over');
      };
      slot.ondragleave = () => slot.classList.remove('over');
      slot.ondrop = (e) => {
        slot.classList.remove('over');
        const data = e.dataTransfer!.getData(dragType);
        if (!data) return;
        const { b } = JSON.parse(data) as { b: Binding };
        if (b.t !== 'skill') return;
        e.preventDefault();
        setMacro(n, (x) => {
          if (i < x.skills.length) x.skills[i] = b.id;
          else x.skills.push(b.id);
        });
      };
      slots.append(slot);
    }
    const party = document.createElement('label');
    party.className = 'party';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = m.party;
    box.onchange = () => setMacro(n, (x) => (x.party = box.checked));
    party.append(box, node('span', 'Tell party'));
    const keys = boundKeys(binding);
    const waiting = my.pending && keyset.same(my.pending, binding);
    const set = button(
      waiting ? 'Press a key' : keys.length ? 'Key ' + keys[0] : 'Set key',
      () => bindNext(binding, macroName(n)),
      'bind',
    );
    set.classList.toggle('waiting', !!waiting);
    set.disabled = !m.skills.length;
    const run = clientButton('Try', () => runMacro(n), 'blue');
    run.disabled = !m.skills.length;
    card.append(badge, name, slots, party, set, run);
    list.append(card);
  });
  w.append(list);
  const pick = node('div', '', 'well pickskills');
  pick.append(node('h3', 'Add to ' + macroName(macroPick)));
  const chips = node('div', '', 'chips');
  for (const k of active) {
    const chip = button(
      '',
      () =>
        setMacro(macroPick, (x) => {
          if (x.skills.length < keyset.macroLength) x.skills.push(k.id);
          else log(macroName(macroPick) + ' already has three skills.');
        }),
      'chip',
    );
    chip.append(skillPicture(k.id), node('span', k.name, 'name'));
    chip.title = 'Add ' + k.name;
    carry(chip, { t: 'skill', id: k.id });
    chips.append(chip);
  }
  if (!active.length) chips.append(node('p', 'Learn an active skill first.', 'hint'));
  pick.append(chips);
  w.append(pick);
  return w;
}
