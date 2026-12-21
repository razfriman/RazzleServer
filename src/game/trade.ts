import { maxMeso, split, type Item } from './character.ts';
import { grant, held, remove } from './inventory.ts';
import type { Player } from './player.ts';

interface Offer {
  player: Player;
  /** What is on the table, by its place from 1 to 9. */
  items: Map<number, Item>;
  meso: number;
  confirmed: boolean;
}
const offer = (player: Player): Offer => ({ player, items: new Map(), meso: 0, confirmed: false });
const places = 9;

// Offers reserve no persistent state. Validate both complete inventories on
// copies, then commit both snapshots together before publishing the result.
function plan(from: Offer, to: Offer) {
  const c = structuredClone(from.player.c);
  if (c.meso < from.meso || c.meso - from.meso + to.meso > maxMeso) return;
  c.meso += to.meso - from.meso;
  for (const i of from.items.values()) {
    const item = held(c, i.uid);
    if (!item || item.quantity < i.quantity) return;
    remove(c, item, i.quantity);
  }
  for (const i of to.items.values()) {
    const item = held(to.player.c, i.uid);
    if (!item || !grant(c, from.player.data, i.id, i.quantity, split(item, i.quantity))) return;
  }
  return c;
}

/**
 * Two players swapping items and mesos. Opening it makes its owner wait; they
 * invite one player, who joins or declines. Once either side confirms nothing
 * on the table can change, and when both have, everything moves at once.
 */
export class Trade {
  private owner: Offer;
  private visitor?: Offer;
  private active = false;
  readonly expires: number;
  constructor(owner: Player) {
    this.expires = owner.channel.now() + 120000;
    this.owner = offer(owner);
    owner.trade = this;
    this.changed();
  }
  /** Both sides see the table again. */
  private changed() {
    for (const side of [this.owner, this.visitor]) side?.player.send({ type: 'community' });
  }
  /** What one side of the trade sees: who, what is on the table and who has agreed. */
  view(p: Player) {
    const [mine, theirs] = this.sides(p);
    if (!mine) return;
    const side = (o?: Offer) =>
      o && {
        name: o.player.c.name,
        meso: o.meso,
        confirmed: o.confirmed,
        items: [...o.items].map(([at, i]) => ({ at, id: i.id, quantity: i.quantity })),
      };
    return {
      // Waiting: the owner has opened a trade nobody has joined; invited: someone asked you.
      state: this.active
        ? ('open' as const)
        : mine === this.owner
          ? ('waiting' as const)
          : ('invited' as const),
      mine: side(mine)!,
      theirs: side(theirs),
    };
  }
  /** This player's side, then the other one's. */
  private sides(p: Player) {
    return p === this.owner.player ? [this.owner, this.visitor] : [this.visitor, this.owner];
  }
  /** Call the trade off, or put it away once done: nothing left on the table changes hands. */
  close() {
    for (const side of [this.owner, this.visitor]) if (side) side.player.trade = undefined;
    this.changed();
  }
  invite(p: Player, target: Player) {
    const owner = this.owner.player;
    if (p !== owner || this.visitor) return;
    if (target === owner || target.field !== owner.field || target.busy || !target.c.hp)
      return this.close();
    this.visitor = offer(target);
    target.trade = this;
    this.changed();
  }
  /** Take up the invitation. */
  accept(p: Player) {
    if (this.active || p !== this.visitor?.player) return;
    this.active = true;
    this.changed();
  }
  /** This player's side and the other's, while the table can still change. */
  private table(p: Player) {
    const [mine, theirs] = this.sides(p);
    if (this.active && mine && theirs && !mine.confirmed) return { mine, theirs };
  }
  confirm(p: Player) {
    const table = this.table(p);
    if (!table) return;
    const { mine, theirs } = table;
    mine.confirmed = true;
    this.changed();
    if (theirs.confirmed) this.finish(mine, theirs);
  }
  /** Add mesos to what this player offers. */
  addMesos(p: Player, n: number) {
    const table = this.table(p);
    if (!table || table.theirs.confirmed || n <= 0 || table.mine.meso + n > p.c.meso) return;
    table.mine.meso += n;
    this.changed();
  }
  /** Put some of a bag item on the table. False when the table is full. */
  addItem(p: Player, item: Item, quantity: number) {
    const table = this.table(p);
    if (!table || table.theirs.confirmed) return true;
    const { items } = table.mine;
    const at = Array.from({ length: places }, (_, i) => i + 1).find((n) => !items.has(n));
    if (!at) return false;
    if (item.cash || item.slot <= 0 || quantity < 1 || quantity > item.quantity) return true;
    if ([...items.values()].some((i) => i.uid === item.uid)) return true;
    items.set(at, { ...item, quantity });
    this.changed();
    return true;
  }
  private finish(a: Offer, b: Offer) {
    const first = plan(a, b),
      second = plan(b, a);
    if (first && second) {
      a.player.commitTrade(first, second);
      Object.assign(a.player.c, first);
      Object.assign(b.player.c, second);
      a.player.stats();
      b.player.stats();
    }
    this.close();
  }
}
