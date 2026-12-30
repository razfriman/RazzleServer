// Mail stays on the server. Only the unsent draft lives on the page, and
// only until the player sends it or leaves this character.
import type { Command, Event as Message } from '../browser/messages.ts';
import { send } from './controls.ts';
import { node } from './page.ts';
import { clientButton, frame, iconOf, mesos } from './parts.ts';
import { confirmThen } from './panel.ts';
import { refreshWindows } from './windows.ts';

type Mail = Extract<Message, { type: 'mail' }>;
type Request = Extract<Command, { type: 'mail' }>['request'];
const request = (request: Request) => send({ type: 'mail', request });
const blank = () => ({ to: '', note: '', meso: '0', uid: '', amount: '1' });
let draft = blank();
let current: Mail | undefined;
let mode: 'inbox' | 'outbox' | 'write' = 'inbox';

export function receiveMail(data?: Mail) {
  current = data;
  if (!data || data.sent) {
    draft = blank();
    mode = data ? 'outbox' : 'inbox';
  }
  if (data) refreshWindows('mail');
}

export function mailWindow() {
  const w = frame('w-trade w-market w-mail', 'Mail');
  const data = current;
  if (!data) {
    w.append(node('p', 'Checking for mail…', 'hint'));
    return w;
  }
  const tools = node('div', '', 'modes');
  for (const [key, label] of [
    ['inbox', `Inbox (${data.mail.length})`],
    ['outbox', `Pending (${data.outbox.length})`],
    ['write', 'Write'],
  ] as const) {
    const tab = clientButton(label, () => {
      mode = key;
      refreshWindows('mail');
    });
    tab.setAttribute('aria-selected', String(mode === key));
    tools.append(tab);
  }
  w.append(tools);
  if (data.error) w.append(node('p', data.error, 'post-error'));
  if (mode === 'write') w.append(compose(data));
  else {
    const list = node('div', '', 'well list');
    const outgoing = mode === 'outbox';
    const rows = outgoing ? data.outbox : data.mail;
    list.dataset.scroll = mode;
    if (!rows.length)
      list.append(
        node(
          'p',
          outgoing
            ? 'No unclaimed mail sent by you.'
            : 'Your inbox is empty. Send a note or gift to a character in this world, even when they’re offline.',
          'hint',
        ),
      );
    for (const letter of rows) {
      const { id, name, returned, item, meso, note } = letter;
      const card = node('article');
      const header = node('div', '', 'post-row');
      header.append(
        node('strong', (outgoing ? 'To ' : returned ? 'Returned by ' : 'From ') + name),
        node('small', new Date(letter.created).toLocaleString()),
      );
      card.append(header);
      if (note) card.append(node('p', note, 'letter'));
      const row = node('div', '', 'post-row');
      if (item) {
        const pic = node('span', '', 'post-icon');
        iconOf(item.id, pic);
        row.append(pic, node('b', item.name + ' × ' + item.quantity));
      }
      if (meso) row.append(mesos(meso));
      row.append(node('span', '', 'grow'));
      if (letter.canReturn)
        row.append(
          clientButton(
            'Return',
            () => confirmThen('Return this gift to ' + name + '?', () => request({ op: 'return', id })),
            'blue',
          ),
        );
      if (outgoing)
        row.append(
          clientButton(
            'Recall',
            () =>
              confirmThen('Recall this delivery to ' + name + '?', () => request({ op: 'recall', id })),
            'blue',
          ),
        );
      else
        row.append(
          clientButton(
            item || meso ? 'Collect' : 'Delete',
            () => {
              const claim = () => request({ op: 'claim', id });
              if (!item && !meso) confirmThen('Delete this message?', claim);
              else claim();
            },
            item || meso ? 'green' : 'blue',
          ),
        );
      card.append(row);
      list.append(card);
    }
    w.append(list);
  }
  const footer = node('footer');
  footer.append(
    clientButton('Refresh', () => request({ op: 'open' }), 'blue'),
    node(
      'small',
      data.sent
        ? 'Mail sent.'
        : mode === 'outbox'
          ? 'Only unclaimed deliveries can be recalled.'
          : mode === 'write'
            ? 'Check the name before sending.'
            : 'Collecting a gift removes its note.',
    ),
    node('span', '', 'grow'),
    mesos(data.balance),
  );
  w.append(footer);
  return w;
}

function compose(data: Mail) {
  const form = node('form', '', 'well post-compose');
  const field = (name: string, input: HTMLElement) => {
    const label = node('label', name);
    label.append(input);
    return label;
  };
  const to = node('input');
  to.required = true;
  to.maxLength = 12;
  to.value = draft.to;
  to.oninput = () => (draft.to = to.value);
  const note = node('textarea');
  note.maxLength = 160;
  note.value = draft.note;
  note.rows = 3;
  note.oninput = () => (draft.note = note.value);
  const cash = node('input');
  cash.type = 'number';
  cash.min = '0';
  cash.max = String(data.balance);
  cash.value = draft.meso;
  cash.oninput = () => (draft.meso = cash.value);
  const item = node('select');
  item.append(new Option('No item', ''));
  for (const i of data.attachments)
    item.append(new Option(i.name + ' × ' + i.quantity + ' · Slot ' + i.slot, String(i.uid)));
  item.value = draft.uid;
  const count = node('input');
  count.type = 'number';
  count.min = '1';
  count.required = true;
  count.oninput = () => (draft.amount = count.value);
  const selected = () => data.attachments.find((i) => String(i.uid) === item.value);
  const limits = () => {
    const i = selected();
    count.disabled = !i || i.quantity === 1 || i.whole;
    count.max = String(i?.quantity ?? 1);
    count.value = count.disabled ? count.max : draft.amount;
  };
  limits();
  item.onchange = () => {
    draft.uid = item.value;
    draft.amount = '1';
    limits();
  };
  form.append(
    field('Recipient', to),
    field('Mesos', cash),
    field('Message · 160 characters', note),
    field('From your bag', item),
    field('Quantity', count),
    clientButton('Review delivery', () => form.requestSubmit(), 'orange'),
  );
  form.onsubmit = (e) => {
    e.preventDefault();
    const i = selected();
    const quantity = Number(count.value);
    const meso = Number(cash.value);
    const recipient = to.value.trim();
    const message: Request = {
      op: 'send',
      seal: data.seal,
      to: recipient,
      note: note.value,
      meso,
      attachment: i ? { uid: i.uid, quantity } : undefined,
    };
    const gifts = [
      i ? i.name + ' × ' + quantity : '',
      meso ? meso.toLocaleString() + ' mesos' : '',
    ].filter(Boolean);
    confirmThen('Send ' + (gifts.join(' and ') || 'this note') + ' to ' + recipient + '?', () => {
      if (form.isConnected && data === current) request(message);
    });
  };
  return form;
}
