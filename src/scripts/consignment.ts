// Fredrick uses the Trading Post's listing IDs and transactional transfers.
// Nothing stays in memory at the counter when a customer leaves.
import type { Item } from '../game/character.ts';
import { maxMeso, tab } from '../game/character.ts';
import { canTrade } from '../game/inventory.ts';
import { buy, listingLimit, market, sell, settle } from '../game/market.ts';
import type { Player } from '../game/player.ts';
import { choose, confirm, numberInput, say, type Script } from './dialogue.ts';

const categories = ['Equipment', 'Use', 'Set-up', 'Etc.'];
const money = (n: number) => n.toLocaleString('en') + ' mesos';
function lot(name: string, item: Item) {
  const stats = Object.entries(item.bonus ?? {}).map(([key, value]) => key + ' +' + value);
  if (item.slots !== undefined) stats.push(item.slots + ' slots');
  return name + ' ×' + item.quantity + (stats.length ? ' (' + stats.join(', ') + ')' : '');
}

function offer(p: Player): Script {
  return function* () {
    const bag = 1 + (yield choose('Which bag is your item in?', categories));
    const items = p.c.items.filter(
      (i) => i.slot > 0 && tab(i.id) === bag && !i.cash && canTrade(p.data.items.get(i.id)),
    );
    if (!items.length) return void (yield say('There are no tradable items in that bag.'));
    const name = (i: Item) => p.data.names.Items[i.id] ?? 'Item ' + i.id;
    const item =
      items[
        yield choose(
          'What would you like me to sell?',
          items.map((i) => 'Slot ' + i.slot + ' · ' + lot(name(i), i)),
        )
      ]!;
    const all = item.quantity;
    const amount =
      all === 1 || bag === 1 || p.data.items.get(item.id)?.IsRechargeable
        ? all
        : yield numberInput('How many in this lot?', 1, all);
    const price = yield numberInput('Your total price in mesos for the whole lot?', 1, maxMeso);
    const net = price - Math.floor(price * market.commission);
    if (
      !(yield confirm(
        'List ' +
          name(item) +
          ' ×' +
          amount +
          ' for ' +
          money(price) +
          '? After commission you receive ' +
          money(net) +
          '.',
      ))
    )
      return;
    if (item.quantity !== all) return void (yield say('That stack changed. Please select it again.'));
    yield say(sell(p, item, amount, price) ?? 'Listed! I will keep selling while you are away.');
  };
}

function browse(p: Player): Script {
  return function* () {
    const bag = 1 + (yield choose('Which goods are you looking for?', categories));
    let page = 0;
    for (;;) {
      const { listings, total } = p.store.marketSearch(
        p.c.world,
        p.channel.now(),
        bag,
        '',
        page,
        market.page,
      );
      if (!listings.length) return void (yield say('There are no more goods here.'));
      const choices = listings.map(
        (l) => lot(l.name, l.item) + ' · ' + money(l.price) + (l.seller === p.c.id ? ' (yours)' : ''),
      );
      const next = (page + 1) * market.page < total;
      if (next) choices.push('Next page');
      if (page) choices.push('Previous page');
      const i = yield choose('Trading Post · Page ' + (page + 1), choices);
      const listing = listings[i];
      if (!listing) {
        page += next && i === listings.length ? 1 : -1;
        continue;
      }
      if (listing.seller === p.c.id)
        return void (yield say('Use My listings to take your own item back.'));
      if (
        yield confirm(
          'Buy ' +
            lot(listing.name, listing.item) +
            ' from ' +
            listing.sellerName +
            ' for ' +
            money(listing.price) +
            '?',
        )
      )
        yield say(buy(p, listing.id) ?? 'Thank you! The goods are in your bag.');
      return;
    }
  };
}

function collect(p: Player): Script {
  return function* () {
    const mine = p.store.marketMine(p.c.id, p.channel.now());
    if (!mine.length) return void (yield say('All settled. I have nothing of yours here.'));
    const choices = mine.map((l) =>
      l.status === 'sold'
        ? 'Collect ' + money(l.proceeds) + ' · ' + l.name
        : (l.status === 'open' ? 'Cancel sale' : 'Take back') + ' · ' + lot(l.name, l.item),
    );
    const i = yield choose('Your listings and earnings', choices);
    const selected = mine[i]!;
    if (!(yield confirm(choices[i] + '?'))) return;
    if (p.store.marketListing(selected.id, p.c.world)?.status !== selected.status)
      return void (yield say('This listing changed. Check your earnings again.'));
    yield say(
      settle(p, selected.id) ?? (selected.status === 'sold' ? 'Paid in full.' : 'Returned to your bag.'),
    );
  };
}

export function consignment(p: Player, id: number): Script | undefined {
  if (id !== 9030000) return;
  return function* (ctx) {
    if (p.occupied || !p.c.hp) return;
    const action = yield choose(
      'I sell through the Trading Post even while you are away. You can list ' +
        listingLimit(p) +
        ' lots for ' +
        market.days +
        ' days each. Commission is ' +
        Math.round(market.commission * 100) +
        '%.',
      ['Sell an item', 'Browse goods', 'My listings and earnings', 'How do hired merchants work?'],
    );
    if (action === 0) yield* offer(p)(ctx);
    else if (action === 1) yield* browse(p)(ctx);
    else if (action === 2) yield* collect(p)(ctx);
    else
      yield say(
        'Claim a hired merchant such as the Mushroom House Elf from your Cash Shop locker. While active it doubles your listing limit. Multiple merchants do not stack. Your existing listings stay on sale after the permit expires.',
      );
  };
}
