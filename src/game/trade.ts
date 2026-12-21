import { Writer, type Reader } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';
import { appearance, itemData, update } from '../protocol/character.ts';
import { maxMeso, split, type Item } from './character.ts';
import { find, grant, held, remove } from './inventory.ts';
import { Merchant, stallRefusal } from './merchant.ts';
import type { Player } from './player.ts';

const action = {
  create: 0,
  invite: 2,
  decline: 3,
  visit: 4,
  room: 5,
  chat: 6,
  exit: 10,
  item: 15,
  meso: 16,
  confirm: 17,
};
const packet = (code: number) => new Writer(Out.PlayerInteraction).u8(code);
interface Offer {
  player: Player;
  items: Map<number, Item>;
  meso: number;
  confirmed: boolean;
}
const offer = (player: Player): Offer => ({ player, items: new Map(), meso: 0, confirmed: false });

// Offers reserve no persistent state. Validate both complete inventories on
// copies, then commit both snapshots together before publishing the result.
function plan(from: Offer, to: Offer) {
  const c = structuredClone(from.player.c);
  if (c.meso < from.meso || c.meso - from.meso + to.meso > maxMeso) return;
  c.meso += to.meso - from.meso;
  const packets = [update(c, 'meso')];
  for (const i of from.items.values()) {
    const item = held(c, i.uid);
    if (!item || item.quantity < i.quantity) return;
    packets.push(remove(c, item, i.quantity));
  }
  for (const i of to.items.values()) {
    const item = held(to.player.c, i.uid);
    const added = item && grant(c, from.player.data, i.id, i.quantity, split(item, i.quantity));
    if (!added) return;
    packets.push(...added);
  }
  return { c, packets };
}

export class Trade {
  private owner: Offer;
  private visitor?: Offer;
  private active = false;
  readonly expires: number;
  constructor(owner: Player) {
    this.expires = owner.channel.now() + 120000;
    this.owner = offer(owner);
    owner.trade = this;
    const w = packet(action.room).u8(3).u8(2).u8(0).u8(0);
    owner.send(appearance(w, owner.c).string(owner.c.name).u8(255));
  }
  /** What one side of the trade sees: who, what is on the table and who has agreed. */
  view(p: Player) {
    const mine = p === this.owner.player ? this.owner : this.visitor;
    const theirs = mine === this.owner ? this.visitor : this.owner;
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
  close(success = false) {
    for (const side of [this.owner, this.visitor]) {
      if (!side) continue;
      side.player.trade = undefined;
      side.player.send(
        packet(action.exit)
          .u8(0)
          .u8(success ? 6 : 2),
      );
    }
  }
  private invite(id: number) {
    const owner = this.owner.player;
    const target = owner.field.players.get(id);
    if (!target || target === owner || target.busy || !target.c.hp) return this.close();
    this.visitor = offer(target);
    target.trade = this;
    target.send(packet(action.invite).u8(3).string(owner.c.name).i32(owner.c.id));
  }
  private visit(visitor: Player) {
    this.active = true;
    const owner = this.owner.player;
    owner.send(appearance(packet(action.visit).u8(1), visitor.c).string(visitor.c.name));
    const w = packet(action.room).u8(3).u8(2).u8(1).u8(0);
    appearance(w, owner.c).string(owner.c.name).u8(1);
    visitor.send(appearance(w, visitor.c).string(visitor.c.name).u8(255));
  }
  private finish(a: Offer, b: Offer) {
    const first = plan(a, b),
      second = plan(b, a);
    if (!first || !second) return this.close();
    a.player.commitTrade(first.c, second.c);
    for (const [player, result] of [
      [a.player, first],
      [b.player, second],
    ] as const) {
      Object.assign(player.c, result.c);
      for (const w of result.packets) player.send(w);
    }
    this.close(true);
  }
  handle(p: Player, code: number, r: Reader) {
    if (code === action.exit || code === action.decline) return this.close();
    if (!this.visitor) {
      if (code === action.invite && p === this.owner.player) this.invite(r.i32());
      return;
    }
    if (!this.active) {
      if (p === this.visitor.player && code === action.visit) this.visit(p);
      return;
    }
    const [a, b] = p === this.owner.player ? [this.owner, this.visitor] : [this.visitor, this.owner];
    if (code === action.chat) {
      const w = packet(code)
        .u8(8)
        .bool(a === this.visitor)
        .string(p.c.name + ' : ' + r.string(150));
      p.send(w);
      b.player.send(w);
      return;
    }
    if (a.confirmed) return;
    if (code === action.confirm) {
      a.confirmed = true;
      b.player.send(packet(code));
      if (b.confirmed) this.finish(a, b);
      return;
    }
    if (b.confirmed) return;
    if (code === action.meso) {
      const n = r.i32();
      if (n <= 0 || a.meso + n > p.c.meso) return;
      a.meso += n;
      p.send(packet(code).u8(0).i32(a.meso));
      b.player.send(packet(code).u8(1).i32(a.meso));
    } else if (code === action.item) {
      const type = r.u8(),
        slot = r.i16(),
        quantity = r.i16(),
        target = r.u8();
      const item = find(p.c, type, slot);
      if (
        !item ||
        item.cash ||
        slot <= 0 ||
        quantity < 1 ||
        quantity > item.quantity ||
        target < 1 ||
        target > 9 ||
        a.items.has(target)
      )
        return;
      if ([...a.items.values()].some((i) => i.uid === item.uid)) return;
      const offered = { ...item, quantity };
      a.items.set(target, offered);
      p.send(itemData(packet(code).u8(0).u8(target), offered, p.data));
      b.player.send(itemData(packet(code).u8(1).u8(target), offered, p.data));
    }
  }
}
export function interact(p: Player, r: Reader) {
  const code = r.u8();
  if (p.trade) return p.trade.handle(p, code, r);
  if (p.merchant) return p.merchant.handle(p, code, r);
  if (code === action.create && !p.busy) {
    const type = r.u8();
    if (type === 3) {
      new Trade(p);
      return;
    }
    if (type === 4) {
      const title = r.string(80).trim();
      const refusal = stallRefusal(p) ?? (title ? undefined : 'Give your stall a title.');
      if (refusal) return p.notice(refusal);
      new Merchant(p, title);
      return;
    }
  }
  if (code === action.visit && !p.busy) {
    const stall = p.field.stalls.get(r.i32());
    if (stall) return stall.visit(p);
  }
  p.send(packet(action.exit).u8(0).u8(2));
}
