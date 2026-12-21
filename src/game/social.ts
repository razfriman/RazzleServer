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
/** How long an invitation stands. */
const patience = 30000;
/** Why the save refused a change of fame, by its code. */
const fameRefusals: Record<number, string> = {
  3: "You have already changed someone's fame today.",
  4: "You have already changed that player's fame this month.",
};
const partySize = 6,
  messengerSize = 3;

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
  join(p: Player, moved = false) {
    this.online.set(p.c.id, p);
    const guild = this.guilds.of(p);
    if (guild) {
      this.guilds.refresh(p);
      for (const q of this.guilds.present(guild))
        if (q !== p && !moved) q.notice(`Guild member ${p.c.name} is online.`);
    }
  }
  leave(p: Player, transfer: boolean) {
    const id = p.c.id;
    this.closeMessenger(id);
    this.online.delete(id);
    this.invites.delete(id);
    this.invitations.delete(id);
    if (!transfer) this.remove(id);
  }
  private remove(id: number) {
    const g = this.groups.get(id);
    if (!g) return;
    const disband = id === g.leader;
    const recipients = [...g.members];
    if (!disband) g.members.delete(id);
    for (const member of recipients) {
      if (disband || member === id) this.groups.delete(member);
      const q = this.online.get(member);
      if (q?.instance && (disband || member === id)) {
        if (disband) q.instance.cancel();
        else q.leaveInstance();
      }
    }
  }
  startParty(p: Player) {
    const { id } = p.c;
    if (!this.party(p)) this.groups.set(id, { id: this.next++, leader: id, members: new Set([id]) });
  }
  leaveParty(p: Player) {
    this.remove(p.c.id);
  }
  inviteToParty(p: Player, target: Player) {
    const { id } = p.c,
      g = this.party(p);
    if (g?.leader !== id || p.instance || this.party(target) || g.members.size >= partySize) return;
    this.invitations.set(target.c.id, { id: g.id, from: id, until: p.channel.now() + patience });
  }
  acceptParty(p: Player, party: number) {
    const { id } = p.c,
      invite = this.invitations.get(id);
    if (this.party(p) || invite?.id !== party || invite.until <= p.channel.now()) return;
    const target = this.groups.get(invite.from);
    if (
      target?.id !== party ||
      target.members.size >= partySize ||
      this.online.get(target.leader)?.instance
    )
      return;
    this.invitations.delete(id);
    target.members.add(id);
    this.groups.set(id, target);
  }
  declineParty(p: Player) {
    this.invitations.delete(p.c.id);
  }
  kickFromParty(p: Player, who: number) {
    const g = this.party(p);
    if (g?.leader === p.c.id && who !== p.c.id && g.members.has(who)) this.remove(who);
  }
  /** Ask someone to be buddies, by name; accept who asked; or drop someone. */
  buddy(p: Player, change: { add: string } | { accept: number } | { remove: number }) {
    const { store, c } = p;
    const [id, action] =
      'add' in change
        ? [store.identity(c.world, change.add)?.id, 1]
        : 'accept' in change
          ? [change.accept, 2]
          : [change.remove, 3];
    if (!id || !store.buddy(c.id, id, action)) p.notice('Cannot update buddy list.');
  }
  /** Raise or lower another player's fame. Returns why not, or nothing. */
  fame(p: Player, target: Player | undefined, up: boolean) {
    if (!target || target.field !== p.field) return 'Stand on the same map to do that.';
    if (p === target) return 'You cannot change your own fame.';
    if (p.c.level < 15) return 'You must be level 15 to change fame.';
    const refused = p.store.fame(p.c.id, target.c, up ? 1 : -1, p.channel.now());
    if (refused) return fameRefusals[refused] ?? 'You cannot do that now.';
    target.stats('fame');
    target.notice(`${p.c.name} ${up ? 'raised' : 'lowered'} your fame.`);
  }
  /** Everyone in a messenger room sees it again. */
  private refresh(room: Map<number, number>) {
    for (const id of room.keys()) this.online.get(id)?.send({ type: 'community' });
  }
  private closeMessenger(id: number) {
    const room = this.rooms.get(id);
    if (!room) return;
    room.delete(id);
    this.rooms.delete(id);
    const name = this.online.get(id)?.c.name;
    if (name) this.note(room, name + ' left.');
    this.refresh(room);
  }
  private enter(p: Player, room: Map<number, number>) {
    const { id } = p.c;
    this.invites.delete(id);
    room.set(
      id,
      [0, 1, 2].find((i) => ![...room.values()].includes(i))!,
    );
    this.rooms.set(id, room);
    if (room.size > 1) this.note(room, p.c.name + ' joined.');
    this.refresh(room);
  }
  openMessenger(p: Player) {
    if (!this.rooms.has(p.c.id)) this.enter(p, new Map());
  }
  /** Take up an invitation to someone's messenger. */
  joinMessenger(p: Player, from: number) {
    const invite = this.invites.get(p.c.id),
      room = this.rooms.get(from);
    if (this.rooms.has(p.c.id) || invite?.id !== from || invite.until <= p.channel.now()) return;
    if (room && room.size < messengerSize) this.enter(p, room);
  }
  leaveMessenger(p: Player) {
    this.closeMessenger(p.c.id);
  }
  inviteToMessenger(p: Player, target: Player) {
    const { id } = p.c,
      room = this.rooms.get(id);
    if (!room || room.size >= messengerSize || this.rooms.has(target.c.id)) return;
    this.invites.set(target.c.id, { id, from: id, until: p.channel.now() + patience });
    target.send({ type: 'community' });
  }
  declineMessenger(p: Player) {
    this.invites.delete(p.c.id);
  }
  sayInMessenger(p: Player, text: string) {
    const room = this.rooms.get(p.c.id);
    if (!room || !p.ready('messenger', 250)) return;
    this.note(room, p.c.name + ' : ' + text);
    this.refresh(room);
  }
}
