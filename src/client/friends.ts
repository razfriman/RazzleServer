// Party, buddies, players nearby, and one player's own card.
import type { Community } from '../browser/messages.ts';
import { desk, my } from './state.ts';
import { openWindow, refreshWindows, signature, signatures } from './windows.ts';
import { swapWindow } from './swap.ts';
import { sfx } from './sound.ts';
import { button, content, el, log, node } from './page.ts';
import { gameWindow } from './minigames.ts';
import { stallWindow } from './stalls.ts';
import { clientButton, drawPortrait, frame, jobName } from './parts.ts';
import { send } from './controls.ts';
import { close, nameForm, panel } from './panel.ts';
import { messengerButton } from './messenger.ts';
import { reportTypes } from './bag.ts';

export let crowd: Community | undefined;

export let friendsTab: 'party' | 'buddies' | 'nearby' = 'party';

export function community(msg: Community) {
  const before = crowd;
  crowd = msg;
  invites();
  // The trade window follows the trade: open while one is under way, gone after.
  const t = msg.trade;
  if (t && t.state !== 'invited') {
    if (!desk.has('trade')) {
      signatures.set('trade', signature('trade'));
      desk.show('trade', { build: () => swapWindow(my.stats!), at: [0.35, 0.25] });
      sfx('UI/DlgNotice');
    }
  } else if (desk.has('trade')) {
    my.quietClose = true;
    desk.close('trade');
    my.quietClose = false;
  }
  // The messenger opens when you join a chat, and says what is new while it is closed.
  if (msg.messenger && !before?.messenger && !desk.has('messenger')) openWindow('messenger');
  else if (!msg.messenger && before?.messenger && desk.has('messenger')) {
    my.quietClose = true;
    desk.close('messenger');
    my.quietClose = false;
  }
  for (const line of msg.messenger?.lines.slice(before?.messenger?.lines.length ?? 0) ?? [])
    if (!desk.has('messenger') && !line.startsWith(my.stats?.name + ' : ')) log('Messenger · ' + line);
  // The game window follows the room you sit in.
  if (msg.game) {
    my.gameNaming = undefined;
    if (!desk.has('game')) {
      signatures.set('game', signature('game'));
      desk.show('game', { build: () => gameWindow(), at: [0.5, 0.3] });
    }
    const g = msg.game,
      was = before?.game;
    if (g.playing && !was?.playing) sfx('UI/DlgNotice');
    if (g.result && g.result !== was?.result && was?.playing)
      sfx(g.result === 'won' ? 'Game/LevelUp' : 'UI/DlgNotice');
  } else if (desk.has('game') && my.gameNaming === undefined) {
    my.quietClose = true;
    desk.close('game');
    my.quietClose = false;
  }
  // The stall window follows the stall you run or visit.
  if (msg.stall) {
    my.naming = false;
    if (!desk.has('stall')) {
      signatures.set('stall', signature('stall'));
      desk.show('stall', { build: () => stallWindow(my.stats!), at: [0.3, 0.22] });
    }
  } else if (desk.has('stall') && !my.naming) {
    my.quietClose = true;
    desk.close('stall');
    my.quietClose = false;
  }
  if (before?.party && !msg.party) log('You left the party.');
  if (!before?.party && msg.party && msg.party.members.length > 1) log('You joined a party.');
  // Leaving or losing the guild closes its board and forgets the emblem draft.
  if (before?.guild && !msg.guild) {
    my.draft = undefined;
    my.boardData = undefined;
    if (desk.has('board')) desk.close('board');
  }
  if (msg.guild?.emblem && JSON.stringify(msg.guild.emblem) !== JSON.stringify(before?.guild?.emblem))
    my.draft = undefined;
  refreshWindows();
}

/** Cards over the field for a party or trade invitation, with yes and no. */
let inviteKey = '';

function invites() {
  const box = el('invites');
  // Rebuilt only when they change, so a click in progress is not lost.
  const key = JSON.stringify([
    crowd?.invite,
    crowd?.guildInvite,
    crowd?.trade?.state === 'invited' && crowd.trade.theirs?.name,
    crowd?.messengerInvite?.from,
  ]);
  if (key === inviteKey) return;
  inviteKey = key;
  box.replaceChildren();
  const card = (text: string, yes: string, onYes: () => void, onNo: () => void) => {
    const c = node('div', '', 'invite');
    const row = node('div', '', 'row');
    row.append(clientButton(yes, onYes, 'orange'), clientButton('No thanks', onNo, 'blue'));
    c.append(node('p', text), row);
    box.append(c);
  };
  if (crowd?.invite)
    card(
      crowd.invite.from + ' invited you to a party.',
      'Join',
      () => send({ type: 'party', op: 'accept' }),
      () => send({ type: 'party', op: 'decline' }),
    );
  if (crowd?.guildInvite)
    card(
      `${crowd.guildInvite.from} invited you to the guild ${crowd.guildInvite.guild}.`,
      'Join',
      () => send({ type: 'guild', op: 'accept' }),
      () => send({ type: 'guild', op: 'decline' }),
    );
  if (crowd?.messengerInvite)
    card(
      crowd.messengerInvite.from + ' invited you to chat in the messenger.',
      'Chat',
      () => send({ type: 'messenger', op: 'accept' }),
      () => send({ type: 'messenger', op: 'decline' }),
    );
  if (crowd?.trade?.state === 'invited')
    card(
      (crowd.trade.theirs?.name ?? 'Someone') + ' wants to trade.',
      'Trade',
      () => send({ type: 'trade', op: 'accept' }),
      () => send({ type: 'trade', op: 'decline' }),
    );
  box.hidden = !box.childElementCount;
}

export function person(name: string, sub: string, ...actions: HTMLElement[]) {
  const r = node('div', '', 'person');
  const text = node('div', '', 'text');
  text.append(node('b', name), node('small', sub));
  r.append(node('i', name.slice(0, 1).toUpperCase(), 'face'), text, ...actions);
  return r;
}

export function friendsWindow() {
  const w = frame('w-friends', 'Friends');
  const c = crowd;
  const tabs = node('div', '', 'tabs');
  tabs.setAttribute('role', 'tablist');
  const pending = c?.buddies.filter((b) => b.pending === 'in').length ?? 0;
  for (const [key, name, n] of [
    ['party', 'Party', c?.party?.members.length ?? 0],
    ['buddies', 'Buddies', pending || (c?.buddies.filter((b) => b.online).length ?? 0)],
    ['nearby', 'Nearby', c?.nearby.length ?? 0],
  ] as const) {
    const t = button('', () => {
      friendsTab = key;
      refreshWindows('friends');
    });
    t.setAttribute('role', 'tab');
    t.setAttribute('aria-selected', String(friendsTab === key));
    t.append(name);
    if (n) t.append(node('small', String(n), key === 'buddies' && pending ? 'alert' : ''));
    tabs.append(t);
  }
  const list = node('div', '', 'well people');
  list.dataset.scroll = 'friends-' + friendsTab;
  const empty = (title: string, text: string) => {
    const e = node('div', '', 'empty');
    e.append(node('b', title), node('p', text));
    list.append(e);
  };
  const foot = node('footer');
  const self = my.field?.self;
  if (friendsTab === 'party') {
    const party = c?.party;
    const lead = !!party && party.leader === self;
    if (!party) {
      empty('Not in a party', 'Invite someone by name, or from the Nearby tab, to start one.');
    }
    for (const m of party?.members ?? []) {
      const sub = m.online
        ? `Lv. ${m.level} ${jobName(m.job)} · ${m.here ? 'Here' : m.map + ' · Ch. ' + m.channel}`
        : 'Offline';
      const row = person(
        m.name,
        sub,
        ...(lead && m.id !== self
          ? [clientButton('Kick', () => send({ type: 'party', op: 'kick', id: m.id }), 'blue')]
          : []),
      );
      row.classList.toggle('off', !m.online);
      if (m.id === party!.leader) row.querySelector('b')!.append(node('span', 'Leader', 'tag'));
      if (m.hp !== undefined && m.maxHp) {
        const bar = node('i', '', 'hp');
        bar.style.setProperty('--fill', (m.hp / m.maxHp) * 100 + '%');
        row.querySelector('.text')!.append(bar);
      }
      list.append(row);
    }
    foot.append(
      nameForm('Invite by name', 'Invite', (name) => send({ type: 'party', op: 'invite', name })),
    );
    if (party) foot.append(clientButton('Leave', () => send({ type: 'party', op: 'leave' }), 'blue'));
    else foot.append(clientButton('Create', () => send({ type: 'party', op: 'create' }), 'blue'));
  } else if (friendsTab === 'buddies') {
    if (!c?.buddies.length)
      empty('No buddies yet', 'Add a friend by name; they accept from their own list.');
    const order = [...(c?.buddies ?? [])].sort(
      (a, b) => +(b.pending === 'in') - +(a.pending === 'in') || +b.online - +a.online,
    );
    for (const b of order) {
      const sub =
        b.pending === 'in'
          ? 'Wants to be your buddy'
          : b.pending === 'out'
            ? 'Request sent'
            : b.online
              ? 'Online · Ch. ' + b.channel
              : 'Offline';
      const actions =
        b.pending === 'in'
          ? [
              clientButton('Accept', () => send({ type: 'buddy', op: 'accept', id: b.id }), 'orange'),
              clientButton('Decline', () => send({ type: 'buddy', op: 'remove', id: b.id }), 'blue'),
            ]
          : [
              ...(b.online ? [messengerButton(b.name)] : []),
              clientButton('Remove', () => send({ type: 'buddy', op: 'remove', id: b.id }), 'blue'),
            ];
      const row = person(b.name, sub, ...actions);
      row.classList.toggle('off', !b.online && !b.pending);
      row.classList.toggle('online', b.online);
      list.append(row);
    }
    foot.append(nameForm('Add by name', 'Add', (name) => send({ type: 'buddy', op: 'add', name })));
  } else {
    if (!c?.nearby.length) empty('Nobody else here', 'Players on this map show up here.');
    for (const m of c?.nearby ?? []) list.append(nearbyRow(m));
    foot.append(node('small', 'Click a player in the world for the same options.', 'hint'));
  }
  w.append(tabs, list, foot);
  return w;
}

function nearbyRow(m: Community['nearby'][number]) {
  const inParty = crowd?.party?.members.some((x) => x.id === m.id);
  const isBuddy = crowd?.buddies.some((b) => b.id === m.id);
  const party = clientButton('Party', () => send({ type: 'party', op: 'invite', id: m.id }), 'orange');
  party.disabled = !!inParty;
  const buddy = clientButton('Buddy', () => send({ type: 'buddy', op: 'add', id: m.id }), 'blue');
  buddy.disabled = !!isBuddy;
  const trade = clientButton('Trade', () => send({ type: 'trade', op: 'invite', id: m.id }), 'green');
  return person(
    m.name,
    `Lv. ${m.level} ${jobName(m.job)}`,
    party,
    buddy,
    trade,
    messengerButton(m.name),
  );
}

/** A small card by a clicked player: party, buddy and trade. */
export function playerMenu(id: number, x: number, y: number) {
  const m = crowd?.nearby.find((p) => p.id === id);
  const old = document.querySelector('.pmenu');
  old?.remove();
  if (!m) return;
  const card = node('div', '', 'pmenu');
  const more = node('div', '', 'row');
  more.append(
    clientButton('Info', () => send({ type: 'profile', id }), 'blue'),
    clientButton('Fame +', () => send({ type: 'fame', id, up: true }), 'green'),
    clientButton('Fame −', () => send({ type: 'fame', id, up: false }), 'orange'),
    clientButton('Report', () => reportPanel(id, m.name), 'blue'),
  );
  card.append(nearbyRow(m), more);
  card.style.left = Math.max(10, Math.min(x - 195, innerWidth - 400)) + 'px';
  card.style.top = Math.max(10, y - 90) + 'px';
  document.body.append(card);
  card.onclick = () => card.remove();
  setTimeout(() =>
    addEventListener(
      'pointerdown',
      (e) => {
        if (!card.contains(e.target as Node)) card.remove();
      },
      { once: true },
    ),
  );
}

export function profileWindow() {
  const d = my.profileData!;
  const w = frame('w-profile', d.name);
  const cols = node('div', '', 'cols');
  const portrait = node('canvas', '', 'portrait');
  portrait.width = 240;
  portrait.height = 300;
  drawPortrait(portrait, d);
  const list = node('dl');
  const row = (label: string, value: string) => list.append(node('dt', label), node('dd', value));
  row('Level', String(d.level));
  row('Job', jobName(d.job));
  row('Fame', d.fame.toLocaleString());
  row('Guild', d.guild ?? 'None');
  if (d.pets)
    for (const [i, pet] of d.pets.entries())
      row(i ? 'Pet' : 'Lead pet', pet.name + ' · Lv. ' + pet.level);
  else if (d.pet) row('Pet', `${d.pet.name} · Lv. ${d.pet.level}`);
  if (d.mount) row('Mount', `Lv. ${d.mount.level}`);
  cols.append(portrait, list);
  const { id } = d;
  const foot = node('footer');
  foot.append(
    clientButton('Fame +', () => send({ type: 'fame', id, up: true }), 'green'),
    clientButton('Fame −', () => send({ type: 'fame', id, up: false }), 'orange'),
    clientButton('Report', () => reportPanel(id, d.name), 'blue'),
  );
  w.append(cols, foot);
  return w;
}

/** Tell the administrators about a player. */
function reportPanel(id: number, name: string) {
  panel('Report ' + name, 'amount');
  const reason = node('select');
  reason.setAttribute('aria-label', 'Reason');
  // Other comes first by number, and last to choose from.
  for (const i of [...reportTypes.keys()].slice(1).concat(0)) {
    const o = node('option', reportTypes[i]);
    o.value = String(i);
    reason.append(o);
  }
  const text = node('input', '', 'amount');
  text.maxLength = 200;
  text.placeholder = 'What happened?';
  text.setAttribute('aria-label', 'What happened');
  const actions = node('div', '', 'amount-actions');
  actions.append(
    clientButton('Send', () => {
      if (!text.value.trim()) return text.focus();
      send({ type: 'report', id, reason: Number(reason.value), text: text.value.trim() });
      close();
    }),
    clientButton('Cancel', close, 'blue'),
  );
  content.append(node('p', 'The administrators will see your report.'), reason, text, actions);
}
