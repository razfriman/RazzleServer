// The one modal panel: menus, NPC chat, notices and forms.
import { my } from './state.ts';
import { action, reset } from './controls.ts';
import { content, dialog, el, node } from './page.ts';
import { clientButton } from './parts.ts';

export function close() {
  if (my.modal === 'dialogue' || my.modal === 'shop') action('cancel');
  dialog.close();
  my.modal = '';
}

// Menus, NPC chat, shops and notices are modal panels in the one dialog. Game
// windows such as the inventory float on the desk and keep the keyboard free.
export const focusables = () => [
  ...dialog.querySelectorAll<HTMLElement>('button:not(:disabled), input, [tabindex="0"]'),
];

export function panel(title: string, kind = 'menu', canClose = true) {
  reset();
  // A refresh of the same panel keeps keyboard focus on the same control.
  const keep =
    dialog.open && my.modal === kind ? focusables().indexOf(document.activeElement as HTMLElement) : -1;
  my.modal = kind;
  dialog.className = 'win win-' + kind + (kind === 'dialogue' ? '' : ' plain');
  el('close').hidden = !canClose;
  dialog.querySelector('h1')!.textContent = title;
  content.replaceChildren();
  if (!dialog.open) {
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  queueMicrotask(() => {
    if (keep >= 0) focusables()[keep]?.focus({ preventScroll: true });
    // Panels start on their first action rather than the close button.
    else if (document.activeElement === el('close') || !dialog.contains(document.activeElement))
      content.querySelector<HTMLElement>('button:not(:disabled), input')?.focus({ preventScroll: true });
  });
}

/** A name box with a button, for inviting or adding someone by name. */
export function nameForm(label: string, go: string, act: (name: string) => void, max = 12) {
  const f = node('form', '', 'byname');
  const input = node('input');
  input.maxLength = max;
  input.placeholder = label;
  input.setAttribute('aria-label', label);
  f.append(
    input,
    clientButton(go, () => f.requestSubmit(), 'orange'),
  );
  f.onsubmit = (e) => {
    e.preventDefault();
    if (input.value.trim()) act(input.value.trim());
    input.value = '';
  };
  return f;
}

/** Ask before something that cannot be undone, in a small card over the window. */
export function confirmThen(question: string, yes: () => void) {
  document.querySelector('.gconfirm')?.remove();
  const card = node('div', '', 'invite gconfirm');
  const row = node('div', '', 'row');
  const close = () => card.remove();
  row.append(
    clientButton(
      'Yes',
      () => {
        close();
        yes();
      },
      'orange',
    ),
    clientButton('No', close, 'blue'),
  );
  card.append(node('p', question), row);
  el('invites').hidden = false;
  el('invites').append(card);
}
