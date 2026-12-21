// Messenger.
import { clientButton, frame } from './parts.ts';
import { send } from './controls.ts';
import { crowd } from './friends.ts';
import { node } from './page.ts';
import { desk, my } from './state.ts';
import { nameForm } from './panel.ts';

// A chat room of up to three players on any channel. Opening the window starts
// one; invite people by name or with Chat beside a buddy or player nearby.
export function messengerButton(name: string) {
  const b = clientButton('Chat', () => send({ type: 'messenger', op: 'invite', name }), 'blue');
  b.title = 'Invite ' + name + ' to the messenger';
  b.disabled =
    (crowd?.messenger?.members.length ?? 0) >= 3 ||
    !!crowd?.messenger?.members.some((m) => m.name === name);
  return b;
}

export function messengerWindow() {
  const w = frame('w-messenger', 'Messenger');
  const room = crowd?.messenger;
  const people = node('div', '', 'people');
  for (let i = 0; i < 3; i++) {
    const m = room?.members[i];
    const seat = node('div', '', 'seat' + (m ? '' : ' empty') + (m?.me ? ' me' : ''));
    seat.append(node('i', m ? m.name.slice(0, 1).toUpperCase() : '+', 'face'));
    seat.append(
      node('b', m ? m.name : 'Open seat'),
      node('small', m ? 'Ch. ' + m.channel : 'Invite below'),
    );
    people.append(seat);
  }
  const talk = node('div', '', 'well talk');
  talk.dataset.scroll = 'messenger-talk';
  for (const line of room?.lines ?? []) {
    const p = node('p', line);
    if (!line.includes(' : ')) p.className = 'event';
    else if (line.startsWith((my.stats?.name ?? '') + ' : ')) p.className = 'mine';
    talk.append(p);
  }
  if (!room?.lines.length)
    talk.append(
      node(
        'p',
        room && room.members.length > 1
          ? 'Say hello.'
          : 'Invite up to two friends to chat across channels.',
        'hint',
      ),
    );
  queueMicrotask(() => (talk.scrollTop = talk.scrollHeight));
  const sayForm = nameForm(
    'Say something',
    'Say',
    (text) => send({ type: 'messenger', op: 'say', text }),
    160,
  );
  const foot = node('footer');
  if ((room?.members.length ?? 0) < 3)
    foot.append(
      nameForm('Invite by name', 'Invite', (name) => send({ type: 'messenger', op: 'invite', name })),
    );
  foot.append(clientButton('Leave', () => desk.close('messenger'), 'blue'));
  w.append(people, talk, sayForm, foot);
  return w;
}
