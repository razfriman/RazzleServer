// Parcels belong to a recipient ID even when the player is offline. Their
// contents stay outside both bags until the recipient claims or returns them.
import { maxMeso, newUid, split, type Item } from './character.ts';
import { canTrade, grant, held, remove } from './inventory.ts';
import type { Player } from './player.ts';
import type { Command } from '../browser/messages.ts';

type Request = Extract<Command, { type: 'mail' }>['request'];
const seals = new WeakMap<Player, number>();

function mailable(p: Player, item: Item) {
  return (
    item.slot > 0 &&
    item.quantity > 0 &&
    !item.cash &&
    !item.pet &&
    !item.expires &&
    canTrade(p.data.items.get(item.id))
  );
}

export function inbox(p: Player) {
  const seal = seals.get(p) ?? newUid();
  seals.set(p, seal);
  const list = (outgoing: boolean) =>
    p.store.inbox(p.c.id, outgoing).map((m) => ({
      id: m.id,
      name: outgoing ? m.destination : m.name,
      returned: m.returned,
      note: m.note,
      meso: m.meso,
      created: m.created,
      canReturn: !outgoing && !m.returned && !!m.sender && !!(m.item || m.meso),
      item: m.item && {
        id: m.item.id,
        name: p.data.names.Items[m.item.id] ?? 'Item ' + m.item.id,
        quantity: m.item.quantity,
      },
    }));
  return {
    seal,
    mail: list(false),
    outbox: list(true),
    attachments: p.c.items
      .filter((i) => mailable(p, i))
      .map((i) => ({
        uid: i.uid,
        slot: i.slot,
        name: p.data.names.Items[i.id] ?? 'Item ' + i.id,
        quantity: i.quantity,
        whole: !!p.data.items.get(i.id)?.IsRechargeable,
      })),
    balance: p.c.meso,
  };
}

/** Refuse a stale draft before touching balances. Consume its seal only on success. */
export function deliver(p: Player, request: Exclude<Request, { op: 'open' }>) {
  const { c, store } = p;
  if (!c.hp || p.busy || p.instance || p.inTransit)
    return 'Finish what you are doing and return to a public field first.';
  const now = p.channel.now();
  if (request.op === 'send') {
    if (request.seal !== seals.get(p)) return 'This draft is out of date. Refresh your inbox.';
    if (p.mutedUntil > Date.now()) return 'You cannot send mail while muted.';
    if (!p.ready('mail', 1500)) return 'Wait a moment before sending another letter.';
    const to = store.identity(c.world, request.to);
    if (!to || to.id === c.id) return 'Choose another character in this world.';
    const note = request.note.trim();
    if (!note && !request.meso && !request.attachment) return 'Write a message or include a gift.';
    if (request.meso > c.meso) return 'You do not have enough mesos.';
    const copy = structuredClone(c);
    let item: Item | undefined;
    if (request.attachment) {
      const { uid, quantity } = request.attachment;
      const own = held(copy, uid);
      if (!own || !mailable(p, own) || quantity > own.quantity)
        return 'Choose a tradable item from your bag and check the quantity.';
      if (p.data.items.get(own.id)?.IsRechargeable && quantity !== own.quantity)
        return 'Send the whole rechargeable stack.';
      item = split(own, quantity);
      remove(copy, own, quantity);
    }
    copy.meso -= request.meso;
    p.flush();
    const refusal = store.post(copy, to.id, note, request.meso, item, now);
    if (refusal) return refusal;
    seals.delete(p);
    Object.assign(c, copy);
    p.stats();
    p.social.online.get(to.id)?.notice('New mail from ' + c.name + '. Open Mail in the menu.');
    return;
  }
  const recall = request.op === 'recall';
  const m = store.inbox(c.id, recall).find((row) => row.id === request.id);
  if (!m) return 'That delivery is no longer available.';
  if (request.op === 'return') {
    if (!store.returnMail(c, m.id, now)) return 'This delivery cannot be returned.';
    p.social.online.get(m.sender!)?.notice(c.name + ' returned a delivery. Open Mail in the menu.');
    return;
  }
  if (c.meso + m.meso > maxMeso) return 'Make room for the mesos in this delivery first.';
  const copy = structuredClone(c);
  if (m.item && !grant(copy, p.data, m.item.id, m.item.quantity, m.item))
    return 'Make room in your bag for this delivery first.';
  copy.meso += m.meso;
  p.flush();
  if (!store.collectMail(copy, m.id, recall)) return 'That delivery was already collected.';
  Object.assign(c, copy);
  p.stats();
}
