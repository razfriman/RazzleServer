// The page's own parts, and the few helpers everything that draws on it uses.

export const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export const dialog = document.querySelector('dialog')!,
  content = el('content'),
  message = el<HTMLInputElement>('message'),
  game = el('game'),
  home = el('home');

let toastTimer = 0;

export function node<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = '') {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = cls;
  return element;
}

export function button(label: string, click: () => void, cls = '') {
  const b = node('button', label, cls);
  b.type = 'button';
  b.onclick = click;
  return b;
}

export function say(text: string) {
  if (dialog.open) {
    content.querySelector('.error')?.remove();
    content.prepend(node('p', text, 'error'));
    return;
  }
  el('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el('toast').textContent = ''), 3300);
}

export function log(text: string, cls = '') {
  const box = el('log');
  box.append(node('div', text, cls));
  while (box.childElementCount > 7) box.firstChild?.remove();
}
