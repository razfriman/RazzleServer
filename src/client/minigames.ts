// Omok and Match Cards.
import type { Command, GameView } from '../browser/messages.ts';
import { crowd } from './friends.ts';
import { desk, my } from './state.ts';
import { refreshWindows, signature, signatures } from './windows.ts';
import { button, node } from './page.ts';
import { clientButton, frame, iconOf } from './parts.ts';
import { nameForm } from './panel.ts';
import { send } from './controls.ts';

// A game set opens a room; another player clicks its sign to sit down. The
// visitor says they are ready, the owner starts, and both play in turn.

export const isGameSet = (id: number) => (id >= 4080000 && id <= 4080005) || id === 4080100;

/** Monster drops used as card faces, one per pair. */
const cardFaces = Array.from(
  { length: 15 },
  (_, i) => 4000000 + [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 12, 15, 16, 17, 20][i]!,
);

let cardCount = 20;

export function nameRoom(set: number) {
  if (crowd?.game) return;
  my.gameNaming = set;
  signatures.set('game', signature('game'));
  if (desk.has('game')) refreshWindows('game');
  else desk.show('game', { build: () => gameWindow(), at: [0.5, 0.3] });
}

function sideCard(
  side: GameView['owner'] | undefined,
  label: string,
  active: boolean,
  extra?: HTMLElement,
) {
  const c = node('div', '', 'gside' + (active ? ' turn' : '') + (side ? '' : ' empty'));
  const head = node('div', '', 'who');
  head.append(node('b', side?.name ?? 'Waiting for a player…'), node('small', label));
  c.append(head);
  if (side) c.append(node('small', `${side.wins}W · ${side.ties}T · ${side.losses}L`, 'rec'));
  if (extra) c.append(extra);
  return c;
}

export function gameWindow() {
  const g = crowd?.game;
  if (!g) {
    const set = my.gameNaming ?? 4080000;
    const cards = set === 4080100;
    const w = frame('w-game naming', cards ? 'Open a Match Cards room' : 'Open an Omok room');
    w.append(
      node('p', 'Other players see your title on a sign above you and click it to sit down.', 'hint'),
    );
    if (cards) {
      const pick = node('div', '', 'count');
      pick.append(node('small', 'Cards'));
      for (const n of [12, 20, 30]) {
        const b = button(String(n), () => {
          cardCount = n;
          refreshWindows('game');
        });
        b.setAttribute('aria-pressed', String(cardCount === n));
        pick.append(b);
      }
      w.append(pick);
    }
    w.append(
      nameForm(
        'Room title',
        'Open',
        (text) => send({ type: 'game', op: 'open', id: set, text, ...(cards && { count: cardCount }) }),
        30,
      ),
    );
    return w;
  }
  const w = frame('w-game ' + g.kind, g.title);
  const me = g.seat,
    them = (1 - me) as 0 | 1;
  const sides = [g.owner, g.visitor] as const;
  const piece = (seat: 0 | 1) => {
    const pic = node('span', '', 'piece-pic');
    if (g.omok) iconOf(g.omok.pieces[seat], pic);
    else pic.append(node('b', String(g.cards!.scores[seat])));
    return pic;
  };
  const turnOf = (seat: 0 | 1) => g.playing && (seat === me ? g.yourTurn : !g.yourTurn);
  const head = node('div', '', 'gsides');
  head.append(
    sideCard(sides[me], me === 0 ? 'You · Room owner' : 'You', turnOf(me), piece(me)),
    node('span', 'VS', 'vs'),
    sideCard(
      sides[them],
      them === 0 ? 'Room owner' : g.visitor?.ready ? 'Ready' : g.visitor ? 'Not ready' : 'Open seat',
      turnOf(them),
      sides[them] ? piece(them) : undefined,
    ),
  );
  w.append(head);
  const status = node(
    'p',
    g.playing
      ? g.tieOffer === 'theirs'
        ? `${sides[them]?.name} offers a tie.`
        : g.tieOffer === 'mine'
          ? 'You offered a tie…'
          : g.yourTurn
            ? g.omok
              ? 'Your move: place a piece.'
              : 'Your turn: turn over two cards.'
            : `${sides[them]?.name}'s turn…`
      : g.result
        ? g.result === 'won'
          ? 'You won!'
          : g.result === 'lost'
            ? 'You lost. Ready for another?'
            : 'A tie.'
        : !g.visitor
          ? 'Waiting for someone to sit down.'
          : g.mine
            ? g.visitor.ready
              ? `${g.visitor.name} is ready. Start when you are.`
              : `Waiting for ${g.visitor.name} to get ready.`
            : g.visitor.ready
              ? 'Waiting for the owner to start.'
              : 'Press Ready when you want to play.',
    'gstatus' + (g.yourTurn ? ' go' : '') + (g.result && !g.playing ? ' ' + g.result : ''),
  );
  w.append(status);
  if (g.omok) {
    const board = node('div', '', 'omok-board');
    const n = 15;
    g.omok.board.forEach((v, i) => {
      const cell = node('button', '', 'cell' + (i === g.omok!.last ? ' last' : ''));
      cell.type = 'button';
      cell.setAttribute(
        'aria-label',
        `Row ${Math.floor(i / n) + 1}, column ${(i % n) + 1}` +
          (v ? (v - 1 === me ? ', yours' : ', theirs') : ''),
      );
      if (v) iconOf(g.omok!.pieces[(v - 1) as 0 | 1], cell);
      else cell.disabled = !g.yourTurn;
      cell.onclick = () => send({ type: 'game', op: 'move', index: i });
      board.append(cell);
    });
    w.append(board);
  } else if (g.cards) {
    const cols = g.cards.count === 12 ? 4 : g.cards.count === 20 ? 5 : 6;
    const grid = node('div', '', 'card-grid');
    grid.style.setProperty('--cols', String(cols));
    grid.style.setProperty('--rows', String(g.cards.count / cols));
    const live = g.playing || !!g.result;
    g.cards.faces.forEach((face, i) => {
      const owner = g.cards!.matched[i]!;
      const card = node(
        'button',
        '',
        'card' + (face >= 0 ? ' faceup' : '') + (owner >= 0 ? (owner === me ? ' mine' : ' theirs') : ''),
      );
      card.type = 'button';
      if (face >= 0) iconOf(cardFaces[face % cardFaces.length]!, card);
      card.disabled = !g.yourTurn || face >= 0 || !live;
      card.setAttribute('aria-label', face >= 0 ? 'Card ' + (i + 1) + ', face up' : 'Card ' + (i + 1));
      card.onclick = () => send({ type: 'game', op: 'move', index: i });
      grid.append(card);
    });
    w.append(grid);
  }
  const talk = node('div', '', 'well talk');
  talk.dataset.scroll = 'game-talk';
  for (const line of g.chat) talk.append(node('p', line, line.includes(' : ') ? '' : 'event'));
  queueMicrotask(() => (talk.scrollTop = talk.scrollHeight));
  w.append(
    talk,
    nameForm('Say something', 'Say', (text) => send({ type: 'game', op: 'say', text }), 100),
  );
  const foot = node('footer');
  const act = (
    label: string,
    op: Extract<Command, { type: 'game' }>['op'],
    tone: 'orange' | 'blue' | 'green' | 'red' = 'blue',
  ) => clientButton(label, () => send({ type: 'game', op }), tone);
  if (g.playing) {
    if (g.tieOffer === 'theirs')
      foot.append(act('Accept tie', 'tieyes', 'green'), act('Play on', 'tieno'));
    else {
      const tie = act('Offer tie', 'tie');
      tie.disabled = g.tieOffer === 'mine';
      foot.append(tie);
    }
    foot.append(act('Give up', 'giveup', 'red'));
  } else if (g.mine) {
    if (g.cards) {
      const pick = node('div', '', 'count');
      pick.append(node('small', 'Cards'));
      for (const n of [12, 20, 30]) {
        const b = button(String(n), () => send({ type: 'game', op: 'cards', count: n }));
        b.setAttribute('aria-pressed', String(g.cards.count === n));
        pick.append(b);
      }
      foot.append(pick);
    }
    const start = act('Start', 'start', 'green');
    start.disabled = !g.visitor?.ready;
    foot.append(start);
    if (g.visitor) foot.append(act('Ask to leave', 'kick'));
    foot.append(act('Close room', 'leave', 'red'));
  } else {
    foot.append(
      g.visitor?.ready ? act('Not ready', 'unready') : act('Ready', 'ready', 'green'),
      act('Leave', 'leave', 'red'),
    );
  }
  w.append(foot);
  return w;
}
