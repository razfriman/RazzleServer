// Offers and invitations belong to the current sessions. Relationships,
// reservations and ceremony rewards survive restarts in the world database.
import { choose, confirm, say, type Script } from '../scripts/dialogue.ts';
import { grant } from './inventory.ts';
import type { Player } from './player.ts';

const amoria = 680000000,
  photo = 680000300,
  chapel = 680000110,
  cathedral = 680000210;
const proposal = new WeakMap<Player, { from: number; until: number }>();
const invites = new WeakMap<Player, { id: number; from: number; reserved: number }>();
const vows = new WeakMap<Player, { id: number; reserved: number; until: number }>();
const staff = new Set([
  9201002, 9201004, 9201005, 9201006, 9201008, 9201009, 9201010, 9201011, 9201012, 9201013, 9201014,
  9201021, 9201022, 9201049,
]);
function here(p: Player, other: Player | undefined): other is Player {
  return (
    !!other &&
    other !== p &&
    other.field === p.field &&
    other.c.hp > 0 &&
    !other.busy &&
    !other.instance &&
    !other.inTransit
  );
}
export const weddingVenue = (map: number) => map === chapel || map === cathedral;
const weddingArea = (id: number) => id >= amoria && id <= 680000500;
export function weddingHost(p: Player, id: number): Script | undefined {
  if ([9201001, 9201023, 9201024, 9201025, 9201026, 9201027].includes(id))
    return function* () {
      if (
        (yield confirm('Travel to Amoria? You can return to this town from the wedding desk.')) &&
        !p.instance &&
        !p.inTransit
      ) {
        const origin = p.c.map;
        if (p.warp(amoria)) {
          p.c.flags.weddingOrigin = origin;
          p.dirty = true;
        }
      }
    };
  if (!staff.has(id)) return;
  return function* (ctx) {
    const i = yield choose('Wedding desk', [
      'Plan a ceremony',
      'Visit the photo garden',
      'Go to Amoria',
      'Return home',
    ]);
    if (!i) {
      const w = ctx.prefix + 'wedding ';
      yield say(
        'Both partners meet in Amoria. Use ' +
          w +
          'propose Name and ' +
          w +
          'accept Name. Reserve a venue for 15 minutes with ' +
          w +
          'chapel or ' +
          w +
          'cathedral.',
        true,
      );
      yield say(
        'Use ' +
          w +
          'invite Name to invite a guest. Participants use ' +
          w +
          'enter, then each partner uses ' +
          w +
          'vow at the altar. Send gifts by mail.',
      );
    } else if (i === 1) p.warp(photo);
    else if (i === 2) p.warp(amoria);
    else {
      const origin = p.c.flags.weddingOrigin;
      if (!origin || !p.data.maps.get(origin)?.IsTown || !p.warp(origin)) p.warp(100000000);
      delete p.c.flags.weddingOrigin;
    }
  };
}
export function wedding(p: Player, action?: string, name?: string) {
  const { c, store, channel } = p;
  const now = channel.now(),
    prefix = p.config.CommandIndicator + 'wedding ';
  const couple = store.couple(c.id);
  const partner = couple && (couple.first === c.id ? couple.second : couple.first);
  const target = name ? channel.online.get(name.toLowerCase()) : undefined;
  if (!action) {
    p.notice(
      (couple?.married ? 'Married. ' : couple ? 'Engaged. ' : '') +
        'Meet in Amoria. ' +
        prefix +
        'propose Name, accept Name, chapel, cathedral, invite Name, enter, vow, photo, exit or separate.',
    );
    return;
  }
  if (!c.hp || p.busy || p.instance || p.inTransit || !weddingArea(c.map))
    return p.notice('Visit the wedding desk in Amoria first.');
  if (action === 'exit') return void p.warp(amoria);
  if (action === 'photo') return void p.warp(photo);
  if (action === 'separate' && couple) {
    if (name !== String(couple.id))
      return p.notice(
        'End this relationship permanently? Confirm with ' + prefix + 'separate ' + couple.id,
      );
    if (store.separate(couple.id, c.id)) {
      channel.social.online.get(partner!)?.notice('Your relationship has ended.');
      p.notice('Your relationship has ended.');
    }
    return;
  }
  if (action === 'propose' || action === 'accept') {
    if (
      c.map !== amoria ||
      couple ||
      !here(p, target) ||
      target.c.account === c.account ||
      store.couple(target.c.id) ||
      p.mutedUntil > now
    )
      return p.notice('Both partners must be available and single in Amoria.');
    if (action === 'propose') {
      if (!p.ready('proposal', 10000)) return;
      proposal.set(target, { from: c.id, until: now + 60000 });
      target.notice(c.name + ' proposes! Accept within a minute with ' + prefix + 'accept ' + c.name);
      return p.notice('Proposal sent.');
    }
    const offered = proposal.get(p);
    if (!offered || offered.from !== target.c.id || offered.until <= now)
      return p.notice('There is no current proposal from that player.');
    proposal.delete(p);
    if (store.engage(c.id, target.c.id))
      for (const q of [p, target])
        q.notice('You are engaged. Choose ' + prefix + 'chapel or ' + prefix + 'cathedral.');
    return;
  }
  if (action === 'enter') {
    const invite = invites.get(p);
    const booked = invite && store.couple(invite.from);
    const pass =
      booked && booked.id === invite?.id && booked.reserved === invite.reserved ? booked : undefined;
    const booking = couple && couple.reserved > now - 900000 ? couple : pass;
    if (!booking?.venue || booking.reserved <= now - 900000)
      return p.notice('No current reservation or invitation.');
    if (!p.warp(booking.venue)) p.notice('Venue unavailable.');
    return;
  }
  if (!couple || !partner) return p.notice('Ask your partner to accept a proposal first.');
  if (action === 'chapel' || action === 'cathedral') {
    const venue = action === 'chapel' ? chapel : cathedral;
    if (!couple.married && p.data.maps.has(venue) && store.reserveWedding(c.id, couple.id, venue, now)) {
      for (const q of [p, channel.social.online.get(partner)])
        q?.notice(
          'Venue reserved for 15 minutes. Use ' + prefix + 'invite Name or ' + prefix + 'enter.',
        );
    } else p.notice('That reservation is unavailable.');
    return;
  }
  if (!couple.venue || couple.reserved <= now - 900000) return p.notice('Book a venue first.');
  if (
    action === 'invite' &&
    target &&
    target !== p &&
    target.c.id !== partner &&
    p.mutedUntil <= now &&
    p.ready('guest', 1000)
  ) {
    invites.set(target, { from: c.id, id: couple.id, reserved: couple.reserved });
    target.notice(c.name + ' invites you to a wedding. In Amoria use ' + prefix + 'enter.');
    return p.notice('Invitation sent.');
  }
  if (action !== 'vow' || couple.married)
    return p.notice('Use ' + prefix.trim() + ' for wedding options.');
  const other = channel.social.online.get(partner);
  if (c.map !== couple.venue || !here(p, other))
    return p.notice('Both partners need to be at the same altar on the same channel.');
  const first = vows.get(other);
  if (first?.id !== couple.id || first.reserved !== couple.reserved || first.until <= now) {
    vows.set(p, { id: couple.id, reserved: couple.reserved, until: now + 60000 });
    p.notice('Waiting for your partner’s vow.');
    return other.notice(
      c.name + ' has said their vows. Confirm with ' + prefix + 'vow within one minute.',
    );
  }
  const a = structuredClone(c),
    b = structuredClone(other.c);
  for (const copy of [a, b])
    if (!copy.flags.weddingRing) {
      if (!grant(copy, p.data, 1112803, 1)) return p.notice('Both partners need a free equipment slot.');
      copy.flags.weddingRing = 1;
    }
  if (!store.marry(couple.id, a, b, couple.venue, now)) return p.notice('Reservation expired.');
  vows.delete(p);
  vows.delete(other);
  for (const [q, copy] of [
    [p, a],
    [other, b],
  ] as const) {
    q.c.flags = copy.flags;
    q.c.items = copy.items;
    q.stats();
  }
  for (const q of p.field.players.values())
    q.notice(
      c.name + ' and ' + other.c.name + ' are married! Use ' + prefix + 'photo for the photo garden.',
    );
}
