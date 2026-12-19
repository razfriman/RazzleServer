import { Writer, type Reader } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';
import { appearance, itemData, update } from '../protocol/character.ts';
import { maxMeso, tab, type Item } from './character.ts';
import { canTrade, find, grant, remove } from './inventory.ts';
import type { Player } from './player.ts';

interface Listing {
  item: Item;
  bundles: number;
  price: number;
}
const packet = (code: number) => new Writer(Out.PlayerInteraction).u8(code);
export class Merchant {
  private owner: Player;
  private description: string;
  private listings: Listing[] = [];
  private users = new Map<number, Player>();
  private open = false;

  constructor(owner: Player, description: string) {
    this.owner = owner;
    this.description = description;
    this.join(owner, 0);
  }
  private broadcast(w: Writer) {
    for (const p of this.users.values()) p.send(w);
  }
  private content(w: Writer) {
    w.u8(this.listings.length);
    for (const { item, bundles, price } of this.listings) {
      w.i16(bundles).i16(item.quantity).i32(price);
      itemData(w, item, this.owner.data);
    }
    return w;
  }
  announce() {
    return new Writer(Out.AnnounceBox)
      .i32(this.owner.c.id)
      .u8(4)
      .i32(this.owner.c.id)
      .string(this.description)
      .zeros(2)
      .u8(this.users.size)
      .u8(4)
      .u8(0);
  }
  visit(p: Player) {
    const seat = [1, 2, 3].find((n) => !this.users.has(n));
    if (!this.open || seat === undefined || p.busy || p.field !== this.owner.field)
      return p.send(packet(10).u8(1).u8(10));
    this.broadcast(appearance(packet(4).u8(seat), p.c).string(p.c.name));
    this.join(p, seat);
    this.owner.field.broadcast(this.announce());
  }
  private join(p: Player, seat: number) {
    p.merchant = this;
    this.users.set(seat, p);
    const w = packet(5).u8(4).u8(4).u8(seat);
    for (const [slot, user] of this.users) appearance(w.u8(slot), user.c).string(user.c.name);
    p.send(this.content(w.u8(255).string(this.description).u8(16)));
  }
  leave(p: Player) {
    const field = this.owner.field;
    if (p === this.owner) {
      if (this.open) {
        field.stalls.delete(p.c.id);
        field.broadcast(new Writer(Out.AnnounceBox).i32(p.c.id).u8(0));
      }
      this.broadcast(packet(10).u8(0).u8(2));
      for (const user of this.users.values()) user.merchant = undefined;
      this.users.clear();
    } else {
      for (const [seat, user] of this.users)
        if (user === p) {
          this.broadcast(packet(10).u8(seat).u8(2));
          this.users.delete(seat);
          p.merchant = undefined;
          field.broadcast(this.announce());
        }
    }
  }
  private list(r: Reader) {
    const type = r.u8(),
      slot = r.i16(),
      bundles = r.i16(),
      quantity = r.i16(),
      price = r.i32();
    const item = find(this.owner.c, type, slot);
    if (
      !item ||
      slot <= 0 ||
      bundles <= 0 ||
      quantity <= 0 ||
      price <= 0 ||
      bundles * quantity > item.quantity ||
      this.listings.length >= 16
    )
      return;
    if (!canTrade(this.owner.data.items.get(item.id))) return;
    if (this.listings.some((entry) => tab(entry.item.id) === type && entry.item.slot === slot)) return;
    this.listings.push({ item: { ...item, quantity }, price, bundles });
    this.broadcast(this.content(packet(25)));
  }
  private buy(p: Player, index: number, n: number) {
    const listing = this.listings[index];
    if (!listing || n <= 0 || n > listing.bundles) return;
    const { item, price } = listing;
    const cost = n * price,
      quantity = n * item.quantity;
    const seller = structuredClone(this.owner.c),
      buyer = structuredClone(p.c);
    const source = find(seller, tab(item.id), item.slot);
    if (
      !source ||
      source.id !== item.id ||
      source.quantity < quantity ||
      buyer.meso < cost ||
      seller.meso + cost > maxMeso
    )
      return;
    const changes = grant(buyer, p.data, item.id, quantity, item);
    if (!changes) return p.notice('Please make room in your inventory.');
    const sold = remove(seller, source, quantity);
    seller.meso += cost;
    buyer.meso -= cost;
    this.owner.commitTrade(seller, buyer);
    Object.assign(this.owner.c, seller);
    Object.assign(p.c, buyer);
    listing.bundles -= n;
    this.owner.send(sold);
    this.owner.send(update(seller, 'meso'));
    for (const w of changes) p.send(w);
    p.send(update(buyer, 'meso'));
    this.broadcast(this.content(packet(25)));
    if (this.listings.every((l) => l.bundles === 0)) this.leave(this.owner);
  }
  handle(p: Player, code: number, r: Reader) {
    if (code === 10) return this.leave(p);
    if (code === 6) {
      const seat = [...this.users].find(([, user]) => user === p)![0];
      return this.broadcast(
        packet(6)
          .u8(8)
          .u8(seat)
          .string(p.c.name + ' : ' + r.string(150)),
      );
    }
    if (p !== this.owner) {
      if (code === 23 && this.open) this.buy(p, r.u8(), r.i16());
      return;
    }
    if (this.open) return;
    if (code === 22) this.list(r);
    if (code === 27) {
      const index = r.i16();
      if (index >= 0 && index < this.listings.length) this.listings.splice(index, 1);
      this.broadcast(this.content(packet(25)));
    }
    if ((code === 30 || code === 11) && this.listings.length) {
      this.open = true;
      p.field.stalls.set(p.c.id, this);
      p.field.broadcast(this.announce());
    }
  }
}
