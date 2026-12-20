import { Writer, type Reader } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';
import type { Player } from './player.ts';
import { Guilds } from './guilds.ts';

export interface Party {
  id: number;
  leader: number;
  members: Set<number>;
}
interface Invitation {
  id: number;
  from: number;
  until: number;
}
const partyPacket = (code: number) => new Writer(Out.PartyOperation).u8(code);
const message = (code: number) => new Writer(Out.Messenger).u8(code);
const hp = (p: Player) => new Writer(Out.PartyHp).i32(p.c.id).i32(p.c.hp).i32(p.buffs.maxHp);

// One directory per world. Groups contain IDs so a channel transfer never
// retains the previous socket or sends updates through a stale Player.
export class Social {
  readonly online = new Map<number, Player>();
  readonly guilds = new Guilds(this.online);
  private groups = new Map<number, Party>();
  private invitations = new Map<number, Invitation>();
  private rooms = new Map<number, Map<number, number>>();
  /** The latest lines said in each messenger room, with who came and went. */
  private logs = new WeakMap<Map<number, number>, string[]>();
  private note(room: Map<number, number>, line: string) {
    this.logs.set(room, [...(this.logs.get(room) ?? []), line].slice(-40));
  }
  /** Your messenger room as the browser shows it: who is in it, and what was said. */
  messengerView(p: Player) {
    const room = this.rooms.get(p.c.id);
    if (!room) return;
    return {
      members: [...room]
        .sort((a, b) => a[1] - b[1])
        .flatMap(([id]) => {
          const q = this.online.get(id);
          return q ? [{ id, name: q.c.name, channel: q.channel.index + 1, me: id === p.c.id }] : [];
        }),
      lines: this.logs.get(room) ?? [],
    };
  }
  /** Who asked you into their messenger, while the invitation stands. */
  messengerInvite(p: Player) {
    const invite = this.invites.get(p.c.id);
    if (!invite || invite.until <= p.channel.now() || !this.rooms.has(invite.from)) return;
    return { id: invite.id, from: this.online.get(invite.from)?.c.name ?? '' };
  }
  private invites = new Map<number, Invitation>();
  private next = 1;
  party(p: Player) {
    return this.groups.get(p.c.id);
  }
  members(p: Player) {
    const group = this.party(p);
    return group ? [...group.members].flatMap((id) => this.online.get(id) ?? []) : [];
  }
  /** The party invitation waiting for this player, if it is still good. */
  invitation(p: Player) {
    const invite = this.invitations.get(p.c.id);
    if (!invite || invite.until <= p.channel.now()) return;
    return { id: invite.id, from: this.online.get(invite.from)?.c.name ?? '' };
  }
  /** An online player in this world, by name, ignoring case. */
  named(name: string) {
    const key = name.toLowerCase();
    for (const q of this.online.values()) if (q.c.name.toLowerCase() === key) return q;
  }
  nearby(p: Player) {
    return this.members(p).filter((q) => q.field === p.field && q.c.hp > 0);
  }
  join(p: Player) {
    this.online.set(p.c.id, p);
    const guild = this.guilds.of(p);
    if (guild) {
      this.guilds.refresh(p);
      for (const q of this.guilds.present(guild))
        if (q !== p) q.notice(`Guild member ${p.c.name} is online.`);
    }
    this.refresh(p);
    this.contacts(p, true);
    this.presence(p);
  }
  leave(p: Player, transfer: boolean) {
    const id = p.c.id;
    this.closeMessenger(id);
    this.online.delete(id);
    this.invites.delete(id);
    this.invitations.delete(id);
    if (!transfer) this.remove(id);
    else this.refresh(p);
    this.presence(p);
  }
  private roster(w: Writer, g: Party) {
    const ids = [...g.members];
    for (let i = 0; i < 6; i++) w.i32(ids[i] ?? 0);
    const members = Array.from({ length: 6 }, (_, i) => this.online.get(ids[i] ?? 0));
    for (const m of members) w.string(m?.c.name ?? '', 13);
    for (const m of members) w.i32(m?.c.map ?? -2);
    w.i32(g.leader);
    for (const m of members) w.i32(m?.channel.index ?? -2);
    for (const m of members) w.i32(m?.c.map ?? 999999999).zeros(12);
    return w;
  }
  health(p: Player) {
    if (this.party(p))
      for (const other of this.members(p)) if (other !== p && other.field === p.field) other.send(hp(p));
  }
  refresh(p: Player) {
    const g = this.party(p);
    if (!g) return;
    for (const other of this.members(p)) {
      other.send(this.roster(partyPacket(6).i32(g.id), g));
      if (p !== other && p.field === other.field && this.online.has(p.c.id)) {
        other.send(hp(p));
        p.send(hp(other));
      }
    }
  }
  private remove(id: number, kick = false) {
    const g = this.groups.get(id);
    if (!g) return;
    const disband = id === g.leader;
    const w = partyPacket(11).i32(g.id).i32(id).bool(!disband);
    const recipients = [...g.members];
    if (!disband) {
      g.members.delete(id);
      w.bool(kick).string(this.online.get(id)?.c.name ?? '');
      this.roster(w, g);
    }
    for (const member of recipients) {
      if (disband || member === id) this.groups.delete(member);
      const q = this.online.get(member);
      q?.send(w);
      if (q?.instance && (disband || member === id)) {
        if (disband) q.instance.cancel();
        else q.leaveInstance();
      }
    }
  }
  operate(p: Player, r: Reader) {
    const op = r.u8(),
      id = p.c.id,
      g = this.party(p);
    if (op === 1) {
      if (g) return p.send(partyPacket(8));
      const group = { id: this.next++, leader: id, members: new Set([id]) };
      this.groups.set(id, group);
      p.send(partyPacket(7).i32(group.id).i32(999999999).i32(999999999).i32(0));
    } else if (op === 2) this.remove(id);
    else if (op === 3) {
      const invite = this.invitations.get(id),
        requested = r.i32();
      if (g || !invite || invite.id !== requested || invite.until <= p.channel.now())
        return p.send(partyPacket(16));
      const target = this.groups.get(invite.from);
      if (
        !target ||
        target.id !== requested ||
        target.members.size >= 6 ||
        this.online.get(target.leader)?.instance
      )
        return p.send(partyPacket(16));
      this.invitations.delete(id);
      target.members.add(id);
      this.groups.set(id, target);
      const packet = this.roster(partyPacket(14).i32(target.id).string(p.c.name), target);
      for (const member of this.members(p)) member.send(packet);
      this.refresh(p);
    } else if (g?.leader === id && op === 4 && !p.instance) {
      const target = this.online.get(r.i32());
      if (!target || this.party(target) || g.members.size >= 6) return p.send(partyPacket(16));
      this.invitations.set(target.c.id, { id: g.id, from: id, until: p.channel.now() + 30000 });
      target.send(partyPacket(4).i32(g.id).string(p.c.name));
    } else if (g?.leader === id && op === 5) {
      const who = r.i32();
      if (who !== id && g.members.has(who)) this.remove(who, true);
    }
  }
  decline(p: Player, r: Reader) {
    const code = r.u8(),
      invite = this.invitations.get(p.c.id);
    if (!invite || code < 19 || code > 21) return;
    this.invitations.delete(p.c.id);
    this.online.get(invite.from)?.send(partyPacket(code).string(p.c.name));
  }
  private presence(p: Player) {
    for (const c of p.store.contacts(p.c.id))
      if (c.accepted)
        this.online.get(c.id)?.send(
          new Writer(Out.BuddyOperation)
            .u8(20)
            .i32(p.c.id)
            .u8(0)
            .i32(this.online.has(p.c.id) ? p.channel.index : -1),
        );
  }
  private contacts(p: Player, initial = false) {
    const contacts = p.store.contacts(p.c.id);
    if (initial && !contacts.length) return;
    const known = contacts.filter((c) => c.accepted || c.sender === p.c.id);
    const w = new Writer(Out.BuddyOperation).u8(7).u8(known.length);
    for (const c of known)
      w.i32(c.id)
        .string(c.name, 13)
        .bool(!c.accepted)
        .i32(c.accepted ? (this.online.get(c.id)?.channel.index ?? -1) : -1);
    p.send(w.zeros(known.length * 4));
    for (const c of contacts)
      if (!c.accepted && c.sender !== p.c.id)
        p.send(
          new Writer(Out.BuddyOperation)
            .u8(9)
            .i32(c.id)
            .string(c.name)
            .i32(c.id)
            .string(c.name, 13)
            .u8(1)
            .i32(0)
            .u8(1),
        );
  }
  buddy(p: Player, r: Reader) {
    const action = r.u8(),
      id = action === 1 ? p.store.identity(p.c.world, r.string(12))?.id : r.i32();
    if (!id || !p.store.buddy(p.c.id, id, action)) return p.notice('Cannot update buddy list.');
    this.contacts(p);
    const other = this.online.get(id);
    if (other) this.contacts(other);
  }
  chat(p: Player, r: Reader) {
    const mode = r.u8(),
      count = r.u8();
    if (mode > 1 || count > 30 || !p.ready('multi', 300)) return;
    const ids = new Set(Array.from({ length: count }, () => r.i32()));
    const w = new Writer(Out.GroupMessage).u8(mode).string(p.c.name).string(r.string(200));
    const recipients =
      mode === 1
        ? this.members(p)
        : p.store
            .contacts(p.c.id)
            .flatMap((c) => (c.accepted && ids.has(c.id) ? (this.online.get(c.id) ?? []) : []));
    for (const q of recipients) if (q !== p) q.send(w);
  }
  fame(p: Player, r: Reader) {
    const target = p.field.players.get(r.i32()),
      up = !!r.u8();
    const error =
      !target || p === target
        ? 1
        : p.c.level < 15
          ? 2
          : p.store.fame(p.c.id, target.c, up ? 1 : -1, p.channel.now());
    if (!target || error) return p.send(new Writer(Out.Fame).i32(error));
    target.stats('fame');
    target.send(new Writer(Out.Fame).u8(5).string(p.c.name).bool(up));
    p.send(new Writer(Out.Fame).u8(0).string(target.c.name).bool(up).i32(target.c.fame));
  }
  private closeMessenger(id: number) {
    const room = this.rooms.get(id);
    if (!room) return;
    const packet = message(2).i32(room.get(id)!);
    room.delete(id);
    this.rooms.delete(id);
    const name = this.online.get(id)?.c.name;
    if (name) this.note(room, name + ' left.');
    for (const other of room.keys()) this.online.get(other)?.send(packet);
  }
  messenger(p: Player, r: Reader) {
    const op = r.u8(),
      id = p.c.id;
    let room = this.rooms.get(id);
    if (op === 0 && !room) {
      const requested = r.i32(),
        invite = this.invites.get(id);
      if (requested) {
        if (!invite || invite.id !== requested || invite.until <= p.channel.now()) return;
        room = this.rooms.get(invite.from);
        if (!room || room.size >= 3 || !room.has(requested)) return;
      } else room = new Map();
      this.invites.delete(id);
      const slot = [0, 1, 2].find((i) => ![...room!.values()].includes(i))!;
      p.send(message(1).i32(slot));
      const add = (q: Player, i: number) =>
        message(0).i32(i).string(q.c.name).i32(q.channel.index).u8(0);
      for (const [member, index] of room) {
        const q = this.online.get(member)!;
        p.send(add(q, index));
        q.send(add(p, slot));
      }
      room.set(id, slot);
      this.rooms.set(id, room);
      if (room.size > 1) this.note(room, p.c.name + ' joined.');
    } else if (op === 2) this.closeMessenger(id);
    else if (op === 3 && room && room.size < 3) {
      const contact = p.store.identity(p.c.world, r.string(12));
      const q = contact && this.online.get(contact.id);
      if (!q || this.rooms.has(q.c.id)) return;
      this.invites.set(q.c.id, { id, from: id, until: p.channel.now() + 30000 });
      q.send(message(3).string(p.c.name).u8(0).i32(id).u8(0));
    } else if (op === 5) this.invites.delete(id);
    else if (op === 6 && room && p.ready('messenger', 250)) {
      const line = p.c.name + ' : ' + r.string(160);
      this.note(room, line);
      const packet = message(6).string(line);
      for (const member of room.keys()) if (member !== id) this.online.get(member)?.send(packet);
    }
  }
}
