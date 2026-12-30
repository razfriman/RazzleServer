import {
  active,
  cards,
  hiredMerchants,
  merchantSlots,
  nameTag,
  safetyCharm,
  schedule,
  treats,
  type Boost,
} from '../client/benefits.ts';
import { validName, type Character, type Item } from './character.ts';
import { experience } from './experience.ts';
import { remove } from './inventory.ts';
import type { Player } from './player.ts';

function heldNow(item: Item, now: number) {
  return item.cash && item.slot > 0 && (item.expires === undefined || item.expires > now);
}
export function extraListings(c: Character, now: number) {
  return c.items.some((i) => hiredMerchants.has(i.id) && heldNow(i, now)) ? merchantSlots : 0;
}
/** One card per kind, independently of the channel's rate. Check the clock
 * at the kill, even before the next inventory expiration tick. */
export function multiplier(c: Character, kind: Boost, now: number) {
  for (const item of c.items) {
    if (!heldNow(item, now)) continue;
    const card = cards.get(item.id);
    if (card?.boost === kind && active(card, now)) return 2;
  }
  return 1;
}

function spend(p: Player, item: Item) {
  remove(p.c, item, 1);
  p.dirty = true;
  p.stats();
}
export function onDeath(p: Player) {
  p.closeInteraction();
  p.buffs.clear();
  p.companions.close();
  p.cure();
  const { c, field, channel } = p;
  if (
    !c.job ||
    c.level >= 200 ||
    !c.exp ||
    p.admin ||
    p.instance ||
    p.inTransit ||
    field.info.IsTown ||
    channel.events.spec?.maps.includes(field.id)
  )
    return;
  const now = channel.now();
  const charm = c.items.find((i) => i.id === safetyCharm && heldNow(i, now));
  if (charm) {
    spend(p, charm);
    return p.notice('A Safety Charm protected your EXP.');
  }
  // Lose five percent of one level outdoors. Never lose a level.
  const lost = Math.min(c.exp, Math.max(1, Math.floor(experience[c.level]! / 20)));
  c.exp -= lost;
  p.stats('exp');
  p.notice('You lost ' + lost.toLocaleString() + ' EXP.');
}

export function renamePet(p: Player, name = '', uid?: number) {
  const pet = p.c.items.find((i) => i.uid === p.companions.petUid)?.pet;
  if (!pet) return p.notice('Call your pet out first.');
  if (!validName(name, p.data) || pet.name === name)
    return p.notice('Choose a new pet name with 4–12 letters or numbers.');
  const tag = p.c.items.find(
    (i) => i.id === nameTag && (uid === undefined || i.uid === uid) && heldNow(i, p.channel.now()),
  );
  if (!tag) return p.notice('You need a Pet Name Tag in your Cash tab.');
  pet.name = name;
  spend(p, tag);
  p.notice('You named your pet ' + name + '.');
}

export function useBenefit(p: Player, item: Item) {
  const now = p.channel.now();
  if (!p.c.items.includes(item) || !heldNow(item, now)) return p.notice('This item is unavailable.');
  if (hiredMerchants.has(item.id))
    return p.notice(
      'Hired merchant active. You have ' +
        merchantSlots +
        ' extra listings with Fredrick and the Trading Post. Multiple merchants do not stack.',
    );
  const card = cards.get(item.id);
  if (card) {
    const expires = item.expires ? ' Expires ' + new Date(item.expires).toUTCString() + '.' : '';
    return p.notice(
      '2× monster ' +
        (card.boost === 'exp' ? 'EXP' : 'drops') +
        (active(card, now) ? ' active. ' : ' inactive. ') +
        schedule(card) +
        '. Matching cards do not stack.' +
        expires,
    );
  }
  if (item.id === safetyCharm)
    return p.notice('One charm is used automatically when you would lose EXP on death.');
  if (item.id === nameTag)
    return p.notice(
      'Call out your pet and type ' + p.config.CommandIndicator + 'petname followed by its new name.',
    );
  if (treats.has(item.id) && p.companions.treat()) spend(p, item);
}
