// Item tooltips: what an item is, what it needs and what it gives, shown
// beside any item slot on hover or keyboard focus. Details come from the
// server once per item and are cached for the visit.
import type { Stats } from '../browser/messages.ts';
import type { ItemDetail } from '../browser/items.ts';

// The same labels the server uses for an item's base stats, for bonuses a copy adds.
const bonusNames: Record<string, string> = {
  Strength: 'STR',
  Dexterity: 'DEX',
  Intelligence: 'INT',
  Luck: 'LUK',
  Health: 'Max HP',
  Mana: 'Max MP',
  WeaponAttack: 'Weapon attack',
  MagicAttack: 'Magic attack',
  WeaponDefense: 'Weapon defense',
  MagicDefense: 'Magic defense',
  Accuracy: 'Accuracy',
  Avoidability: 'Avoidability',
  Agility: 'Hands',
  Speed: 'Speed',
  Jump: 'Jump',
};

type Owned = Partial<
  Pick<Stats['items'][number], 'quantity' | 'bonus' | 'slots' | 'successes' | 'slot'>
> & {
  id: number;
  name: string;
};

const cache = new Map<number, Promise<ItemDetail | undefined>>();
export function detail(id: number) {
  let found = cache.get(id);
  if (!found) {
    found = fetch('/item/' + id + '.json')
      .then((r) => (r.ok ? (r.json() as Promise<ItemDetail>) : undefined))
      .catch(() => undefined);
    cache.set(id, found);
  }
  return found;
}

const tip = document.createElement('div');
tip.id = 'tip';
tip.setAttribute('role', 'tooltip');
tip.hidden = true;
document.body.append(tip);
let owner: HTMLElement | undefined;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', cls = '') {
  const e = document.createElement(tag);
  e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

function render(
  d: ItemDetail,
  item: Owned,
  me: Stats | undefined,
  icon: (id: number, into: HTMLElement) => void,
) {
  const head = el('header');
  const plus = item.successes ? ' (+' + item.successes + ')' : '';
  head.append(
    el('b', d.name + plus, item.successes ? 'upgraded' : ''),
    el('small', d.kind + (d.cash ? ' · Cash' : '')),
  );
  const body = el('div', '', 'body');
  const pic = el('span', '', 'pic');
  icon(d.id, pic);
  const req = el('dl', '', 'req');
  const need: [string, number | undefined, number | undefined][] = [
    ['Level', d.req.level, me?.level],
    ['STR', d.req.str, me?.str],
    ['DEX', d.req.dex, me?.dex],
    ['INT', d.req.int, me?.int],
    ['LUK', d.req.luk, me?.luk],
    ['Fame', d.req.fame, me?.fame],
  ];
  for (const [label, value, have] of need) {
    if (!value) continue;
    const row = el('div', '', have !== undefined && have < value ? 'unmet' : '');
    row.append(el('dt', 'Req ' + label), el('dd', String(value)));
    req.append(row);
  }
  body.append(pic);
  if (req.childElementCount) body.append(req);
  tip.replaceChildren(head, body);

  const lines = el('ul', '', 'lines');
  const extra = new Map(Object.entries(item.bonus ?? {}).filter(([, v]) => v));
  for (const [label, base] of d.stats) {
    const key = Object.entries(bonusNames).find(([, v]) => v === label)?.[0];
    const add = key ? (extra.get(key) ?? 0) : 0;
    if (key) extra.delete(key);
    const li = el('li');
    li.append(label + ': ', el('b', String(base + add)));
    if (add) li.append(el('em', ' (' + (add > 0 ? '+' : '') + add + ')', add > 0 ? 'up' : 'down'));
    lines.append(li);
  }
  for (const [key, add] of extra) {
    const li = el('li');
    li.append((bonusNames[key] ?? key) + ': ', el('b', (add! > 0 ? '+' : '') + add));
    lines.append(li);
  }
  if (d.speed) lines.append(el('li', 'Attack speed: ' + d.speed));
  if (d.upgrades !== undefined)
    lines.append(el('li', 'Upgrades available: ' + (item.slots ?? d.upgrades), 'muted'));
  for (const e of d.effects) lines.append(el('li', e, 'effect'));
  if (lines.childElementCount) tip.append(lines);
  if (d.desc) tip.append(el('p', d.desc, 'desc'));
  const foot = [
    item.quantity && item.quantity > 1 ? 'You have ' + item.quantity.toLocaleString() : '',
    d.stack && d.stack > 1 ? 'Stacks to ' + d.stack.toLocaleString() : '',
    d.price ? 'Sells for ' + d.price.toLocaleString() + ' mesos' : '',
  ].filter(Boolean);
  if (foot.length) tip.append(el('footer', foot.join(' · ')));
}

function place(target: HTMLElement) {
  const r = target.getBoundingClientRect();
  const { width: w, height: h } = tip.getBoundingClientRect();
  let x = r.right + 10;
  if (x + w > innerWidth - 8) x = r.left - w - 10;
  if (x < 8) x = Math.min(innerWidth - w - 8, Math.max(8, r.left));
  let y = r.top;
  if (y + h > innerHeight - 8) y = Math.max(8, innerHeight - h - 8);
  tip.style.translate = Math.round(x) + 'px ' + Math.round(y) + 'px';
}

/** A tooltip goes away with its item: when a window closes or redraws, no pointerleave comes. */
function watch() {
  if (tip.hidden) return;
  if (!owner?.isConnected) return hideTip();
  requestAnimationFrame(watch);
}
export function hideTip() {
  owner = undefined;
  tip.hidden = true;
}

/** Show this item's tooltip while the pointer is over target or it has focus. */
export function attachTip(
  target: HTMLElement,
  item: Owned,
  me: () => Stats | undefined,
  icon: (id: number, into: HTMLElement) => void,
) {
  const show = () => {
    owner = target;
    void detail(item.id).then((d) => {
      if (owner !== target || !d || !target.isConnected) return;
      render(d, item, me(), icon);
      tip.hidden = false;
      place(target);
      requestAnimationFrame(watch);
    });
  };
  const hide = () => {
    if (owner === target) hideTip();
  };
  target.addEventListener('pointerenter', show);
  target.addEventListener('focus', show);
  target.addEventListener('pointerleave', hide);
  target.addEventListener('blur', hide);
  target.addEventListener('pointerdown', hide);
  target.addEventListener('dragstart', hide);
}

// ---- Skills: the description, then this level's and the next level's effect. ----
interface SkillText {
  id: number;
  name: string;
  max: number;
  desc?: string;
  levels: Record<number, string>;
}
const skillCache = new Map<number, Promise<SkillText | undefined>>();
function skillText(id: number) {
  let found = skillCache.get(id);
  if (!found) {
    found = fetch('/skill/' + id + '.json')
      .then((r) => (r.ok ? (r.json() as Promise<SkillText>) : undefined))
      .catch(() => undefined);
    skillCache.set(id, found);
  }
  return found;
}
export interface SkillState {
  id: number;
  level: number;
  active: boolean;
  req?: { name: string; level: number; met: boolean }[];
}
export function attachSkillTip(
  target: HTMLElement,
  skill: () => SkillState | undefined,
  icon: (id: number, into: HTMLElement) => void,
) {
  const show = () => {
    const k = skill();
    if (!k) return;
    owner = target;
    void skillText(k.id).then((d) => {
      if (owner !== target || !d || !target.isConnected) return;
      const head = el('header');
      head.append(
        el('b', d.name),
        el('small', (k.active ? 'Active' : 'Passive') + ' · Master level ' + d.max),
      );
      const body = el('div', '', 'body');
      const pic = el('span', '', 'pic');
      icon(k.id, pic);
      body.append(pic);
      if (k.req?.length) {
        const req = el('dl', '', 'req');
        for (const r of k.req) {
          const row = el('div', '', r.met ? '' : 'unmet');
          row.append(el('dt', 'Req ' + r.name), el('dd', 'Lv. ' + r.level));
          req.append(row);
        }
        body.append(req);
      }
      tip.replaceChildren(head, body);
      if (d.desc) tip.append(el('p', d.desc, 'desc'));
      const lines = el('ul', '', 'lines levels');
      const now = k.level && d.levels[k.level];
      const next = k.level < d.max && d.levels[k.level + 1];
      if (now) {
        const li = el('li');
        li.append(el('b', '[Current Level: ' + k.level + ']'), el('span', now));
        lines.append(li);
      }
      if (next) {
        const li = el('li', '', 'next');
        li.append(el('b', '[Next Level: ' + (k.level + 1) + ']'), el('span', next));
        lines.append(li);
      }
      if (lines.childElementCount) tip.append(lines);
      tip.hidden = false;
      place(target);
      requestAnimationFrame(watch);
    });
  };
  const hide = () => {
    if (owner === target) hideTip();
  };
  target.addEventListener('pointerenter', show);
  target.addEventListener('focus', show);
  target.addEventListener('pointerleave', hide);
  target.addEventListener('blur', hide);
  target.addEventListener('pointerdown', hide);
  target.addEventListener('dragstart', hide);
}
