// Ability points and the figures they add up to.
import type { Stats } from '../browser/messages.ts';
import { drawPortrait, frame, jobs } from './parts.ts';
import { button, node } from './page.ts';
import { send } from './controls.ts';
import { my } from './state.ts';
import { crowd } from './friends.ts';
import { refreshWindows } from './windows.ts';

const statKeys = ['str', 'dex', 'int', 'luk', 'maxHp', 'maxMp'] as const;

// The character stat window: a portrait card, gauges and ability tiles. It
// follows the client's pink and green labels at twice the client's size.
export let statDetail = false;

export function statWindow(s: Stats) {
  const w = frame('w-stat', 'Character Stat');
  const raise = (key: (typeof statKeys)[number], name: string, capped: boolean, gain?: string) => {
    const up = button('', () => send({ type: 'stat', key }), 'up');
    up.setAttribute('aria-label', 'Raise ' + name);
    up.title = !s.ap
      ? 'No ability points'
      : capped
        ? name + ' is at its limit'
        : 'Spend 1 AP on ' + name + (gain ? ' (' + gain + ')' : '');
    up.disabled = !s.ap || capped;
    return up;
  };
  const card = node('div', '', 'card');
  const face = node('canvas');
  face.width = 240;
  face.height = 240;
  if (my.looks) drawPortrait(face, my.looks);
  const who = node('div', '', 'who');
  const level = node('span', '', 'lv');
  level.append(node('small', 'Lv.'), String(s.level));
  who.append(node('b', s.name, 'name'), node('span', jobs[s.job] ?? 'Job ' + s.job, 'job'), level);
  const facts = node('dl');
  for (const [k, v] of [
    ['Guild', crowd?.guild?.name ?? '-'],
    ['Fame', String(s.fame)],
  ])
    facts.append(node('dt', k), node('dd', v));
  who.append(facts);
  card.append(face, who);
  const gauges = node('div', '', 'gauges');
  const range = ([lo, hi]: [number, number], what: string) =>
    (lo === hi ? '+' + lo : `+${lo}–${hi}`) + ' ' + what;
  const gauge = (
    k: string,
    label: string,
    value: number,
    max: number,
    text: string,
    key?: 'maxHp' | 'maxMp',
  ) => {
    const g = node('div', '', 'meter ' + k);
    const bar = node('i');
    bar.style.setProperty('--fill', (max > 0 ? Math.min(1, value / max) * 100 : 0) + '%');
    bar.append(node('span', text));
    g.append(node('b', label), bar);
    if (key)
      g.append(
        raise(
          key,
          'Max ' + label,
          max >= 30000,
          range(key === 'maxHp' ? s.detail.apHp : s.detail.apMp, 'Max ' + label),
        ),
      );
    gauges.append(g);
  };
  gauge('hp', 'HP', s.hp, s.maxHp, `${s.hp} / ${s.maxHp}`, 'maxHp');
  gauge('mp', 'MP', s.mp, s.maxMp, `${s.mp} / ${s.maxMp}`, 'maxMp');
  const pct = s.next > 0 ? ((s.exp / s.next) * 100).toFixed(2) : '0.00';
  gauge('exp', 'EXP', s.exp, s.next, `${s.exp} / ${s.next} (${pct}%)`);
  const tiles = node('div', '', 'abilities');
  for (const [key, name] of [
    ['str', 'STR'],
    ['dex', 'DEX'],
    ['int', 'INT'],
    ['luk', 'LUK'],
  ] as const) {
    const base = s[key],
      extra = s.bonus[key];
    const t = node('div', '', 'tile');
    // As in the game: the total, with the base and equipment's part beside it.
    const value = node('output', String(base + extra));
    if (extra) value.append(node('small', `(${base}${extra > 0 ? '+' : ''}${extra})`));
    t.append(node('b', name), value, raise(key, name, base >= 999));
    tiles.append(t);
  }
  const foot = node('footer');
  const more = button(
    statDetail ? 'Detail ◂' : 'Detail ▸',
    () => {
      statDetail = !statDetail;
      refreshWindows('stats');
    },
    'detail-toggle',
  );
  more.setAttribute('aria-expanded', String(statDetail));
  foot.append(
    node('b', 'Ability Point'),
    node('output', String(s.ap), 'box' + (s.ap ? ' lit' : '')),
    more,
  );
  w.append(card, gauges, node('h3', 'Abilities'), tiles, foot);
  if (statDetail) {
    const d = s.detail;
    const grid = node('dl', '', 'details');
    for (const [k, v] of [
      [
        'Attack',
        d.attack[1] ? `${d.attack[0].toLocaleString()} ~ ${d.attack[1].toLocaleString()}` : '-',
      ],
      ['Weapon Def.', String(d.weaponDefense)],
      ['Magic', String(d.magic)],
      ['Magic Def.', String(d.magicDefense)],
      ['Accuracy', String(d.accuracy)],
      ['Avoidability', String(d.avoid)],
      ['Speed', d.speed + '%'],
      ['Jump', d.jump + '%'],
    ]) {
      const row = node('div');
      row.append(node('dt', k), node('dd', v));
      grid.append(row);
    }
    w.append(grid);
  }
  return w;
}
