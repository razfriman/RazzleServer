import { maxMeso, split, type Item } from './character.ts';
import { canTrade, grant, held, remove } from './inventory.ts';
import { permits } from './data.ts';
import type { Player } from './player.ts';

interface Listing {
  item: Item;
  bundles: number;
  price: number;
}
export { permits };
/** Items a stall can offer, and customers it holds. */
const shelves = 16,
  seats = 3;
/** Stalls keep this far from each other and from portals. */
const spacing = 130;
/**
 * Why a player may not open a stall here, or nothing when they may: stalls
 * need a permit and a Free Market room, with room around them.
 */
export function stallRefusal(p: Player) {
  if (!p.field.info.IsPersonalShop) return 'Stalls can only be set up in the Free Market rooms.';
  if (!p.c.items.some((i) => permits.includes(i.id) && i.slot > 0))
    return 'You need a store permit to open a stall.';
  if (p.busy) return 'Finish what you are doing first.';
  const at = p.body.position;
  for (const other of p.field.stalls.values()) {
    const o = other.owner.body.position;
    if (Math.abs(o.x - at.x) < spacing && Math.abs(o.y - at.y) < 100)
      return 'Too close to another stall. Move a little further away.';
  }
  // Spawn points are invisible, so only real doorways count.
  for (const portal of p.field.info.Portals) {
    if (portal.Label === 'sp' || !portal.Type) continue;
    const x = portal.Position?.X ?? 0,
      y = portal.Position?.Y ?? 0;
    if (Math.abs(x - at.x) < spacing && Math.abs(y - at.y) < 100)
      return 'Too close to a portal. Move a little further away.';
  }
}
export class Merchant {
  readonly owner: Player;
  readonly description: string;
  /** The permit the stall was opened with, for its look. */
  readonly permit: number;
  private listings: Listing[] = [];
  private users = new Map<number, Player>();
  private open = false;
  /** The latest lines said in the stall. */
  private chat: string[] = [];

  constructor(owner: Player, description: string) {
    this.owner = owner;
    this.description = description;
    this.permit = owner.c.items.find((i) => permits.includes(i.id) && i.slot > 0)?.id ?? permits[0]!;
    this.join(owner, 0);
  }
  /** Whether customers can come in. */
  get opened() {
    return this.open;
  }
  /** How many customers are inside. */
  get visitors() {
    return this.users.size - 1;
  }
  /** What one player in the stall sees: the goods, who is here and what was said. */
  view(p: Player) {
    const names = this.owner.data.names.Items;
    return {
      owner: this.owner.c.name,
      title: this.description,
      mine: p === this.owner,
      open: this.open,
      permit: this.permit,
      listings: this.listings.map(({ item, bundles, price }) => ({
        uid: item.uid,
        id: item.id,
        name: names[item.id] ?? 'Item ' + item.id,
        each: item.quantity,
        bundles,
        price,
      })),
      visitors: [...this.users].filter(([seat]) => seat > 0).map(([, u]) => u.c.name),
      chat: this.chat,
    };
  }
  /** Everyone inside sees the stall again. */
  private changed() {
    for (const p of this.users.values()) p.send({ type: 'community' });
  }
  /** Come in as a customer. False when there is no room, or the stall is closed. */
  visit(p: Player) {
    const seat = Array.from({ length: seats }, (_, i) => i + 1).find((n) => !this.users.has(n));
    if (!this.open || seat === undefined || p.busy || p.field !== this.owner.field) return false;
    this.join(p, seat);
    return true;
  }
  private join(p: Player, seat: number) {
    p.merchant = this;
    this.users.set(seat, p);
    this.changed();
  }
  /** Leave the stall; its owner leaving closes it. */
  leave(p: Player) {
    this.changed();
    if (p === this.owner) {
      if (this.open) this.owner.field.stalls.delete(p.c.id);
      for (const user of this.users.values()) user.merchant = undefined;
      this.users.clear();
      return;
    }
    for (const [seat, user] of this.users) if (user === p) this.users.delete(seat);
    p.merchant = undefined;
  }
  /** Whether this player may still change what is on sale. */
  private arranging(p: Player) {
    return p === this.owner && !this.open;
  }
  /** Put so many bundles of a bag item up for sale. */
  list(p: Player, item: Item, bundles: number, each: number, price: number) {
    if (
      !this.arranging(p) ||
      item.slot <= 0 ||
      bundles <= 0 ||
      each <= 0 ||
      price <= 0 ||
      bundles * each > item.quantity ||
      this.listings.length >= shelves ||
      !canTrade(this.owner.data.items.get(item.id)) ||
      this.listings.some((entry) => entry.item.uid === item.uid)
    )
      return;
    this.listings.push({ item: { ...item, quantity: each }, price, bundles });
    this.changed();
  }
  unlist(p: Player, uid: number) {
    if (!this.arranging(p)) return;
    this.listings = this.listings.filter((l) => l.item.uid !== uid);
    this.changed();
  }
  /** Let customers in. */
  start(p: Player) {
    if (!this.arranging(p) || !this.listings.length) return;
    this.open = true;
    p.field.stalls.set(p.c.id, this);
  }
  say(p: Player, text: string) {
    this.chat = [...this.chat, p.c.name + ' : ' + text].slice(-20);
    this.changed();
  }
  buy(p: Player, uid: number, n: number) {
    const listing = this.listings.find((l) => l.item.uid === uid);
    if (!this.open || p === this.owner || !listing || n <= 0 || n > listing.bundles) return;
    const { item, price } = listing;
    const cost = n * price,
      quantity = n * item.quantity;
    const seller = structuredClone(this.owner.c),
      buyer = structuredClone(p.c);
    const source = held(seller, item.uid);
    if (!source || source.quantity < quantity || buyer.meso < cost || seller.meso + cost > maxMeso)
      return;
    if (!grant(buyer, p.data, item.id, quantity, split(source, quantity)))
      return p.notice('Please make room in your inventory.');
    remove(seller, source, quantity);
    seller.meso += cost;
    buyer.meso -= cost;
    this.owner.commitTrade(seller, buyer);
    Object.assign(this.owner.c, seller);
    Object.assign(p.c, buyer);
    listing.bundles -= n;
    this.owner.stats();
    p.stats();
    this.changed();
    const name = p.data.names.Items[item.id] ?? 'an item';
    this.owner.notice(
      `${p.c.name} bought ${quantity} × ${name} for ${cost.toLocaleString('en')} mesos.`,
    );
    if (this.listings.every((l) => l.bundles === 0)) {
      this.owner.notice('Everything sold, so your stall has closed.');
      this.leave(this.owner);
    }
  }
}
