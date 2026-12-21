// Signing in and choosing a character, over the client's own login map.
import type { Step } from './lobby.ts';
import { lobby, my } from './state.ts';
import { button, content, el, home, node, say } from './page.ts';
import { send } from './controls.ts';
import { sfx } from './sound.ts';
import { clientButton, jobs } from './parts.ts';
import { close, panel } from './panel.ts';
import { setupGameUI } from './hud.ts';
import * as art from './art.ts';
import { offline } from './connection.ts';

export function quickPlay() {
  let code: string | null = null;
  try {
    const key = 'razzle.guest.v1';
    code = localStorage.getItem(key);
    if (!code && my.hello?.register) {
      code = crypto.randomUUID().replaceAll('-', '');
      localStorage.setItem(key, code);
    }
  } catch {
    return say('Guests need this browser to keep site data. Log in with an account instead.');
  }
  if (!code) return say('New guests are not let in here. Log in with an account.');
  if (!connected()) return;
  my.guest = true;
  send({ type: 'login', name: 'g_' + code.slice(0, 14), password: code.slice(14), register: true });
}

/** Whether the server can hear a sign-in; says so if not. */
function connected() {
  if (my.socket?.readyState === WebSocket.OPEN) return true;
  say('Still connecting. Try again in a moment.');
  return false;
}

const stepLabels: Partial<Record<Step, [number, string]>> = {
  world: [1, 'Choose a world'],
  roster: [2, 'Choose a character'],
  create: [3, 'Create a character'],
};

function go(step: Step) {
  lobby.go(step);
  home.dataset.step = step;
  const n = stepLabels[step],
    label = el('step-label');
  label.hidden = !n;
  if (n) label.replaceChildren(node('b', 'Step ' + n[0]), n[1]);
  lobby.standees = step === 'roster' ? standees() : step === 'create' ? [preview()] : [];
  if (step === 'world') worlds();
  if (step === 'roster') pick(my.selected);
  if (step === 'create') {
    roll();
    avatarRows();
    queueMicrotask(() => el('char-name').focus({ preventScroll: true }));
  }
  if (step === 'title' && !el<HTMLInputElement>('login-id').value)
    queueMicrotask(() => el('login-id').focus({ preventScroll: true }));
}

function worlds() {
  if (!my.hello) return;
  el('world-tag').textContent = my.hello.world;
  const box = el('channels');
  box.replaceChildren();
  for (let i = 0; i < my.hello.channels; i++) {
    const b = button('Ch. ' + (i + 1), () => {
      my.channel = i;
      for (const x of box.children) x.setAttribute('aria-pressed', String(x === b));
    });
    b.setAttribute('aria-label', 'Channel ' + (i + 1));
    b.setAttribute('aria-pressed', String(i === my.channel));
    b.ondblclick = enterWorld;
    box.append(b);
  }
}

function enterWorld() {
  my.chosenChannel = true;
  sfx('UI/WorldSelect');
  go(my.roster && !my.roster.characters.length && my.roster.create ? 'create' : 'roster');
}

// Characters stand on the roster bridge, spaced like the original three slots.
const slots = [-150, -20, 110];

function standees() {
  return (my.roster?.characters ?? []).slice(0, 3).map((c, i) => ({
    name: c.name,
    look: c.look,
    style: c.style,
    x: slots[i]!,
    y: -1130,
    selected: i === my.selected,
  }));
}

function pick(i: number) {
  const list = my.roster?.characters ?? [];
  my.selected = Math.max(0, Math.min(i, list.length - 1));
  lobby.standees = standees();
  const box = el('standees');
  box.replaceChildren(
    ...list.slice(0, 3).map((c, j) => {
      const b = button('', () => {
        if (j !== my.selected) sfx('UI/CharSelect');
        pick(j);
      });
      b.setAttribute('aria-label', `${c.name}, level ${c.level}`);
      b.setAttribute('aria-pressed', String(j === my.selected));
      b.style.left = slots[j] + 'px';
      b.style.top = '-1130px';
      b.ondblclick = enter;
      return b;
    }),
  );
  const c = list[my.selected],
    info = el('char-info');
  info.hidden = !c;
  if (c) {
    const value = (k: string, v: string | number) =>
      (info.querySelector(`[data-k="${k}"]`)!.textContent = String(v));
    value('job', jobs[c.job] ?? 'Job ' + c.job);
    value('level', c.level);
    value('fame', c.fame);
    ['str', 'dex', 'int', 'luk'].forEach((k, n) => value(k, c.stats[n]!));
    value('world', my.hello?.world ?? '');
  }
  el<HTMLButtonElement>('bt-select').disabled = !c;
  el<HTMLButtonElement>('bt-delete').disabled = !c;
  el<HTMLButtonElement>('bt-new').disabled = !my.roster?.create;
}

function enter() {
  const c = my.roster?.characters[my.selected];
  if (c) send({ type: 'enter', channel: my.channel, id: c.id });
}

/** Delete the picked character, once its name is typed out. */
function deletePanel() {
  const c = my.roster?.characters[my.selected];
  if (!c) return;
  panel('Delete ' + c.name, 'amount');
  const name = node('input', '', 'amount');
  name.maxLength = 12;
  name.autocomplete = 'off';
  name.setAttribute('aria-label', 'Character name');
  const go = clientButton('Delete', () => {
    close();
    send({ type: 'delete', id: c.id, name: name.value });
  });
  const matches = () => name.value.trim().toLowerCase() === c.name.toLowerCase();
  go.disabled = true;
  name.oninput = () => (go.disabled = !matches());
  name.onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    go.click();
  };
  const actions = node('div', '', 'amount-actions');
  actions.append(go, clientButton('Keep', close, 'blue'));
  content.append(
    node(
      'p',
      `${c.name}, level ${c.level}, goes for good with everything they carry. Type the name to delete it.`,
    ),
    name,
    actions,
  );
  queueMicrotask(() => name.focus());
}

// Creation follows the client's eight rows, each cycling through the server's options.
const rows = ['Faces', 'Hairs', 'HairColors', 'Skins', 'Tops', 'Bottoms', 'Shoes', 'Weapons'] as const;

const rowNames = ['Face', 'Hair', 'Color', 'Skin', 'Top', 'Bottom', 'Shoes', 'Weapon'];

const hairColors = ['Black', 'Red', 'Orange', 'Blonde', 'Green', 'Blue', 'Violet', 'Brown'];

const skins = ['Light', 'Tanned', 'Dark', 'Pale'];

let choice = [0, 0, 0, 0, 0, 0, 0, 0],
  rolled: [number, number, number, number] = [7, 6, 6, 6];

function option(i: number) {
  const list = my.roster?.options[rows[i]!] ?? [];
  return list[choice[i]! % Math.max(1, list.length)];
}

function previewLook() {
  const [face, hair, color, skin, ...gear] = rows.map((_, i) => option(i));
  if (face === undefined || hair === undefined) return undefined;
  const ids = gear.filter((x): x is number => x !== undefined).sort((a, b) => a - b);
  return [skin ?? 0, face, hair + (color ?? 0), ...ids].join('.');
}

function preview() {
  // The drawn hero wears one of three hairstyles, as the server would pick for this one.
  const hair = option(1) ?? 0;
  const style = [30020, 31040].includes(hair) ? 1 : [30000, 31050].includes(hair) ? 2 : 0;
  return {
    name: el<HTMLInputElement>('char-name').value || ' ',
    look: previewLook(),
    style,
    x: 30,
    y: -1762,
  };
}

function label(i: number) {
  const id = option(i);
  if (id === undefined) return '—';
  if (rows[i] === 'HairColors') return hairColors[id] ?? 'Color ' + id;
  if (rows[i] === 'Skins') return skins[id] ?? 'Skin ' + id;
  return 'No. ' + (choice[i]! + 1);
}

function avatarRows() {
  const box = el('avatar-sel');
  box.replaceChildren(
    ...rows.map((_, i) => {
      const row = node('div');
      const out = node('output', label(i));
      const step = (d: number) => () => {
        const n = my.roster?.options[rows[i]!]?.length ?? 1;
        choice[i] = (choice[i]! + d + n) % n;
        out.textContent = label(i);
        lobby.standees = [preview()];
      };
      const left = button('', step(-1)),
        right = button('', step(1));
      left.setAttribute('aria-label', 'Previous ' + rowNames[i]!.toLowerCase());
      right.setAttribute('aria-label', 'Next ' + rowNames[i]!.toLowerCase());
      row.append(node('b', rowNames[i]), left, out, right);
      return row;
    }),
  );
}

// Roll 25 points with at least 4 in each stat, as the client's dice did.
function roll() {
  const s = [4, 4, 4, 4];
  for (let left = 9; left > 0;) {
    const k = Math.floor(Math.random() * 4);
    if (s[k]! < 13) {
      s[k]!++;
      left--;
    }
  }
  rolled = s as typeof rolled;
  el('roll')
    .querySelectorAll('span')
    .forEach((x, i) => (x.textContent = String(rolled[i])));
}

function login(register: boolean) {
  const id = el<HTMLInputElement>('login-id'),
    pw = el<HTMLInputElement>('login-pw');
  if (!id.reportValidity() || !pw.reportValidity() || !connected()) return;
  try {
    if (el<HTMLInputElement>('save-id-box').checked) localStorage.setItem('razzle.login.v1', id.value);
    else localStorage.removeItem('razzle.login.v1');
  } catch {
    // Storage is optional.
  }
  my.guest = false;
  send({ type: 'login', name: id.value, password: pw.value, register });
}

export function lobbyRoster() {
  if (!my.chosenChannel) return go('world');
  if (my.pendingCreate) return;
  if (!my.roster?.characters.length && my.roster?.create) return go('create');
  my.selected = Math.min(my.selected, Math.max(0, (my.roster?.characters.length ?? 1) - 1));
  go('roster');
}

export async function setupLobby() {
  try {
    const saved = localStorage.getItem('razzle.login.v1');
    if (saved) {
      el<HTMLInputElement>('login-id').value = saved;
      el<HTMLInputElement>('save-id-box').checked = true;
    }
  } catch {
    // Storage is optional.
  }
  if (my.hello) el('bt-register').hidden = !my.hello.register;
  setupGameUI();
  go('title');
  lobby.start();
  if (await art.probe()) await art.ready('/wz/login.json');
  lobby.settled = true;
}

el('board').onsubmit = (e) => {
  e.preventDefault();
  login(false);
};

el('bt-register').onclick = () => login(true);

el('bt-guest').onclick = quickPlay;

el('bt-goworld').onclick = enterWorld;

el('bt-select').onclick = enter;

el('bt-delete').onclick = deletePanel;

el('bt-new').onclick = () => my.roster?.create && go('create');

el('bt-start').onclick = () => location.reload();

el('bt-wselect').onclick = () => go('world');

el('bt-no').onclick = () => (my.roster?.characters.length ? go('roster') : go('world'));

el('bt-dice').onclick = roll;

el('char-name').oninput = () => (lobby.standees = [preview()]);

el('newchar').onsubmit = (e) => {
  e.preventDefault();
  const name = el<HTMLInputElement>('char-name');
  if (!name.reportValidity()) return;
  my.pendingCreate = true;
  send({
    type: 'create',
    name: name.value,
    style: 0,
    choice: choice.map((c, i) => c % Math.max(1, my.roster?.options[rows[i]!]?.length ?? 1)),
    stats: rolled,
  });
};

document.addEventListener('keydown', (e) => {
  if (home.hidden || (e.target as HTMLElement).closest('input')) return;
  if (lobby.step === 'roster') {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      pick(my.selected + (e.key === 'ArrowLeft' ? -1 : 1));
      sfx('UI/CharSelect');
    } else if (e.key === 'Enter') enter();
  } else if (lobby.step === 'world' && e.key === 'Enter') enterWorld();
});

export function signInAgain() {
  if (!my.credentials) return offline();
  my.rejoin = my.playing;
  send(my.credentials);
}
