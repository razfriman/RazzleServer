// Settings.
import * as art from './art.ts';
import { frame } from './parts.ts';
import { setVolume, sfx, soundOn, toggle, volume } from './sound.ts';
import { button, el, node } from './page.ts';
import { refreshWindows, signature, signatures } from './windows.ts';
import { desk, my } from './state.ts';
import { uiScale } from './hud.ts';
import { toggleMap } from './controls.ts';

const artHelp: Record<art.ArtMode, string> = {
  original: "The client's own art and sound everywhere.",
  new: 'Our redrawn art and sound wherever it exists, the original elsewhere.',
  mark: 'Our art where it exists; art still waiting for a replacement is tinted pink.',
};

export function settingsWindow() {
  const w = frame('w-settings', 'Settings');
  const v = volume();
  const group = (title: string, ...rows: HTMLElement[]) => {
    const g = node('section', '', 'group');
    g.append(node('h3', title), ...rows);
    return g;
  };
  const slider = (label: string, kind: 'music' | 'effects') => {
    const row = node('label', '', 'slider');
    const range = node('input');
    range.type = 'range';
    range.min = '0';
    range.max = '100';
    range.value = String(Math.round(v[kind] * 100));
    const out = node('output', range.value + '%');
    range.style.setProperty('--fill', range.value + '%');
    range.oninput = () => {
      setVolume(kind, Number(range.value) / 100);
      out.textContent = range.value + '%';
      range.style.setProperty('--fill', range.value + '%');
    };
    // Effects play a sample once the slider is let go.
    range.onchange = () => {
      if (kind === 'effects') sfx('UI/BtMouseClick');
      signatures.set('settings', signature('settings'));
    };
    row.append(node('span', label), range, out);
    return row;
  };
  const switchRow = (label: string, about: string, on: boolean, flip: () => void) => {
    const t = node('label', '', 'toggle');
    const box = node('input');
    box.type = 'checkbox';
    box.checked = on;
    box.onchange = () => {
      flip();
      refreshWindows('settings');
    };
    const text = node('span');
    text.append(node('b', label), node('small', about));
    t.append(box, text);
    return t;
  };
  const artModes = node('div', '', 'seg');
  for (const [mode, label] of [
    ['original', 'Original'],
    ['new', 'New'],
    ['mark', 'Mark gaps'],
  ] as const) {
    const b = button(label, () => {
      art.setArtMode(mode);
      // Item icons in open windows pick up the new art when redrawn.
      refreshWindows(...desk.kinds());
    });
    b.setAttribute('aria-pressed', String(art.artMode() === mode));
    artModes.append(b);
  }
  const sizes = node('div', '', 'seg');
  for (const [n, label] of [
    [0.8, 'Small'],
    [1, 'Normal'],
    [1.15, 'Large'],
    [1.3, 'Larger'],
  ] as const) {
    const b = button(label, () => {
      my.uiSize = n;
      try {
        localStorage.setItem('razzle.uisize', String(n));
      } catch {
        // The size lasts for this visit.
      }
      uiScale();
      refreshWindows('settings');
    });
    b.setAttribute('aria-pressed', String(my.uiSize === n));
    sizes.append(b);
  }
  w.append(
    group(
      'Sound',
      switchRow('Sound', 'Music and effects from the game.', soundOn(), () => {
        el('audio').setAttribute('aria-pressed', String(toggle()));
      }),
      slider('Music', 'music'),
      slider('Effects', 'effects'),
    ),
    group('Interface size', sizes),
    group('Art', artModes, node('p', artHelp[art.artMode()], 'hint')),
    group(
      'Screen',
      switchRow(
        'Minimap',
        'The map under the map name. M also toggles it.',
        !el('where').classList.contains('nomap'),
        () => toggleMap(),
      ),
    ),
  );
  return w;
}
