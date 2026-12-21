// Announcements, and the countdown of timed maps.
import { el } from './page.ts';

// The world's scrolling ticker across the top of the screen.

/** An administrator's announcement across the top of the screen for a while. */
let announceTimer = 0;

export function announce(text: string) {
  const box = el('announce');
  box.textContent = text;
  box.hidden = false;
  box.classList.remove('show');
  void box.offsetWidth;
  box.classList.add('show');
  clearTimeout(announceTimer);
  announceTimer = window.setTimeout(() => (box.hidden = true), 9000);
}

export function ticker(text: string) {
  const bar = el('ticker');
  bar.hidden = !text;
  const span = bar.querySelector('span')!;
  span.textContent = text;
  span.style.animationDuration = Math.max(12, text.length * 0.28) + 's';
}

let clockEnd = 0,
  clockTimer = 0;

export function clock(seconds: number) {
  const box = document.getElementById('clock')!;
  clearInterval(clockTimer);
  box.hidden = seconds <= 0;
  if (seconds <= 0) return;
  clockEnd = performance.now() + seconds * 1000;
  const draw = () => {
    const left = Math.max(0, Math.ceil((clockEnd - performance.now()) / 1000));
    box.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    box.classList.toggle('low', left <= 30);
    if (!left) clearInterval(clockTimer);
  };
  draw();
  clockTimer = window.setInterval(draw, 250);
}
