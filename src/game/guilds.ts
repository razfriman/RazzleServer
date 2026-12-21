// Guilds, as GMS v55 had them: a master founds one for mesos and invites
// members; a junior master helps run it; the master names the five ranks,
// writes the notice, designs the emblem and buys room for more members. The
// guild has its own chat and a bulletin board. One directory per world, kept in
// memory and written through to the database.
import type { GuildRow, Store } from '../server/store.ts';
import type { Player } from './player.ts';
import type { Signal } from './signals.ts';

export const guildRules = {
  /** Mesos to found a guild, and the founder's minimum level. */
  createCost: 1_500_000,
  minLevel: 10,
  emblemCost: 5_000_000,
  startCapacity: 10,
  maxCapacity: 100,
  /** Members an invitation waits for, in milliseconds. */
  inviteFor: 60_000,
  noticeLength: 100,
  titleLength: 12,
  /** Guild points each member earns their guild by clearing a party quest. */
  partyQuestPoints: 10,
} as const;
/** Mesos to add five places to a guild of this size. */
export const expandCost = (capacity: number) =>
  [500_000, 1_000_000, 2_000_000, 3_000_000][(capacity - guildRules.startCapacity) / 5] ?? 5_000_000;
export const defaultTitles = ['Master', 'Jr. Master', 'Member', 'Member', 'Member'];
/** Ranks: 1 is the master, 2 junior masters, 3 to 5 members. */
export const Rank = { master: 1, junior: 2, member: 3, lowest: 5 } as const;

/** An emblem: a background shape and colour with a mark on it, drawn by the browser. */
export interface Emblem {
  shape: number;
  back: string;
  mark: number;
  color: string;
}
export const emblemShapes = 6;
export const emblemMarks = 16;
const colour = /^#[0-9a-f]{6}$/i;
export function validEmblem(e: Emblem) {
  return (
    Number.isInteger(e.shape) &&
    e.shape >= 0 &&
    e.shape < emblemShapes &&
    Number.isInteger(e.mark) &&
    e.mark >= 0 &&
    e.mark < emblemMarks &&
    colour.test(e.back) &&
    colour.test(e.color)
  );
}
export interface GuildMember {
  id: number;
  name: string;
  rank: number;
  joined: number;
  level: number;
  job: number;
}
export interface Guild {
  id: number;
  name: string;
  leader: number;
  notice: string;
  capacity: number;
  points: number;
  emblem?: Emblem;
  titles: string[];
  created: number;
  members: Map<number, GuildMember>;
}
interface Invitation {
  guild: number;
  from: number;
  until: number;
}
export const boardRules = {
  perPage: 10,
  title: 40,
  body: 1000,
  reply: 200,
  replies: 100,
  /** Icons a thread can wear beside its title. */
  icons: 8,
} as const;
export const validGuildName = (name: string) => /^[A-Za-z0-9]{4,12}$/.test(name);

/** What a guild action did: a message for the actor, and whether it worked. */
type Result = { ok: true; text?: string } | { ok: false; text: string };
const fail = (text: string): Result => ({ ok: false, text });
const done = (text?: string): Result => ({ ok: true, ...(text && { text }) });

export class Guilds {
  private loaded = false;
  private byId = new Map<number, Guild>();
  private byMember = new Map<number, Guild>();
  private invites = new Map<number, Invitation>();
  /** Bumped on every change, so views know to rebuild. */
  version = 0;
  private readonly online: Map<number, Player>;
  constructor(online: Map<number, Player>) {
    this.online = online;
  }
  /** Read the world's guilds the first time anyone needs them. */
  private load(store: Store, world: number) {
    if (this.loaded) return;
    this.loaded = true;
    for (const row of store.guilds(world)) this.adopt(store, row);
  }
  private adopt(store: Store, row: GuildRow) {
    const g: Guild = {
      id: row.id,
      name: row.name,
      leader: row.leader,
      notice: row.notice,
      capacity: row.capacity,
      points: row.points,
      emblem: row.emblem ? (JSON.parse(row.emblem) as Emblem) : undefined,
      titles: JSON.parse(row.titles) as string[],
      created: row.created,
      members: new Map(row.members.map((m) => [m.id, { ...m }])),
    };
    // A master whose character was deleted hands the guild to the next in rank.
    if (!g.members.has(g.leader)) {
      const next = [...g.members.values()].sort((a, b) => a.rank - b.rank || a.joined - b.joined)[0];
      if (!next) return store.deleteGuild(g.id);
      g.leader = next.id;
      next.rank = Rank.master;
      store.guildMember(g.id, next.id, Rank.master);
      this.save(store, g);
    }
    this.byId.set(g.id, g);
    for (const id of g.members.keys()) this.byMember.set(id, g);
  }
  private save(store: Store, g: Guild) {
    store.saveGuild({
      id: g.id,
      leader: g.leader,
      notice: g.notice,
      capacity: g.capacity,
      points: g.points,
      emblem: g.emblem ? JSON.stringify(g.emblem) : '',
      titles: JSON.stringify(g.titles),
    });
    this.version++;
  }
  /** The guild a player belongs to. */
  of(p: Player): Guild | undefined {
    this.load(p.store, p.c.world);
    return this.byMember.get(p.c.id);
  }
  /** The guild of a character by id, once the directory is loaded. */
  byCharacter(id: number) {
    return this.byMember.get(id);
  }
  get(id: number) {
    return this.byId.get(id);
  }
  all() {
    return [...this.byId.values()];
  }
  /** Online members of a guild. */
  present(g: Guild) {
    return [...g.members.keys()].flatMap((id) => this.online.get(id) ?? []);
  }
  /** Tell every online member something, as a notice. */
  private tell(g: Guild, text: string, except?: Player) {
    for (const q of this.present(g)) if (q !== except) q.notice(text);
  }
  /** The invitation waiting for this player, if it is still good. */
  invitation(p: Player) {
    const i = this.invites.get(p.c.id);
    if (!i || i.until <= p.channel.now()) return;
    const g = this.byId.get(i.guild);
    if (!g) return;
    return { guild: g.name, from: this.online.get(i.from)?.c.name ?? g.name };
  }
  /** Keep a member's level and job current for the roster. */
  refresh(p: Player) {
    const m = this.byMember.get(p.c.id)?.members.get(p.c.id);
    if (m && (m.level !== p.c.level || m.job !== p.c.job || m.name !== p.c.name)) {
      m.level = p.c.level;
      m.job = p.c.job;
      m.name = p.c.name;
      this.version++;
    }
  }

  create(p: Player, name: string): Result {
    if (this.of(p)) return fail('You are already in a guild.');
    if (!validGuildName(name)) return fail('A guild name is 4 to 12 letters or digits.');
    if (p.c.level < guildRules.minLevel)
      return fail(`You must be level ${guildRules.minLevel} to found a guild.`);
    if (p.c.meso < guildRules.createCost)
      return fail(`Founding a guild costs ${guildRules.createCost.toLocaleString('en')} mesos.`);
    if (this.all().some((g) => g.name.toLowerCase() === name.toLowerCase()))
      return fail('That guild name is taken.');
    const id = p.store.createGuild(p.c.world, name, p.c.id, defaultTitles);
    if (!id) return fail('That guild name is taken.');
    p.money(-guildRules.createCost);
    p.stats('meso');
    const row = p.store.guilds(p.c.world).find((g) => g.id === id)!;
    this.adopt(p.store, row);
    this.version++;
    return done(`You founded the guild ${name}.`);
  }
  invite(p: Player, q: Player): Result {
    const g = this.of(p);
    if (!g) return fail('You are not in a guild.');
    if (g.members.get(p.c.id)!.rank > Rank.junior)
      return fail('Only the master and junior masters can invite.');
    if (this.of(q)) return fail(q.c.name + ' is already in a guild.');
    if (g.members.size >= g.capacity)
      return fail('Your guild is full. The master can make room for more.');
    if (this.invitation(q)) return fail(q.c.name + ' is considering another invitation.');
    this.invites.set(q.c.id, {
      guild: g.id,
      from: p.c.id,
      until: p.channel.now() + guildRules.inviteFor,
    });
    this.version++;
    return done(`Invited ${q.c.name} to ${g.name}.`);
  }
  accept(p: Player): Result {
    const i = this.invites.get(p.c.id);
    this.invites.delete(p.c.id);
    const g = i && i.until > p.channel.now() ? this.byId.get(i.guild) : undefined;
    if (!g) return fail('That invitation has expired.');
    if (this.of(p)) return fail('You are already in a guild.');
    if (g.members.size >= g.capacity) return fail(g.name + ' is full.');
    if (!p.store.guildMember(g.id, p.c.id, Rank.member)) return fail('You could not join.');
    g.members.set(p.c.id, {
      id: p.c.id,
      name: p.c.name,
      rank: Rank.member,
      joined: p.channel.now(),
      level: p.c.level,
      job: p.c.job,
    });
    this.byMember.set(p.c.id, g);
    this.version++;
    this.tell(g, `${p.c.name} joined the guild.`, p);
    return done(`You joined ${g.name}.`);
  }
  decline(p: Player): Result {
    const i = this.invites.get(p.c.id);
    this.invites.delete(p.c.id);
    if (i) this.online.get(i.from)?.notice(`${p.c.name} declined the guild invitation.`);
    this.version++;
    return done();
  }
  private drop(store: Store, g: Guild, id: number) {
    store.leaveGuild(id);
    g.members.delete(id);
    this.byMember.delete(id);
    this.version++;
  }
  /** Take a character about to be deleted out of their guild, or say why they can't go yet. */
  release(store: Store, world: number, id: number): Result {
    this.load(store, world);
    const g = this.byMember.get(id);
    if (!g) return done();
    if (g.leader !== id) {
      const name = g.members.get(id)?.name;
      this.drop(store, g, id);
      this.tell(g, `${name} left the guild.`);
    } else if (g.members.size > 1)
      return fail(`Hand ${g.name} to another member, or disband it, before deleting its master.`);
    else {
      store.deleteGuild(g.id);
      this.byId.delete(g.id);
      this.byMember.delete(id);
      this.version++;
    }
    return done();
  }
  leave(p: Player): Result {
    const g = this.of(p);
    if (!g) return fail('You are not in a guild.');
    if (g.leader === p.c.id) {
      if (g.members.size > 1)
        return fail('Hand the guild to another member, or disband it, before leaving.');
      return this.disband(p);
    }
    this.drop(p.store, g, p.c.id);
    this.tell(g, `${p.c.name} left the guild.`);
    return done(`You left ${g.name}.`);
  }
  expel(p: Player, id: number): Result {
    const g = this.of(p);
    const me = g?.members.get(p.c.id);
    const them = g?.members.get(id);
    if (!g || !me || !them || id === p.c.id) return fail('That member is not in your guild.');
    if (me.rank > Rank.junior || them.rank <= me.rank) return fail('You cannot expel that member.');
    this.drop(p.store, g, id);
    this.online.get(id)?.notice(`You were expelled from ${g.name}.`);
    this.tell(g, `${them.name} was expelled from the guild.`);
    return done();
  }
  /** Set a member's rank, 2 to 5; only the master may. */
  rank(p: Player, id: number, rank: number): Result {
    const g = this.of(p);
    const them = g?.members.get(id);
    if (!g || g.leader !== p.c.id) return fail('Only the guild master can change ranks.');
    if (!them || id === p.c.id) return fail('That member is not in your guild.');
    if (!Number.isInteger(rank) || rank < Rank.junior || rank > Rank.lowest)
      return fail('No such rank.');
    them.rank = rank;
    p.store.guildMember(g.id, id, rank);
    this.version++;
    this.tell(g, `${them.name} is now ${g.titles[rank - 1]}.`);
    return done();
  }
  /** Hand the guild to another member; the old master becomes a junior master. */
  transfer(p: Player, id: number): Result {
    const g = this.of(p);
    const them = g?.members.get(id);
    if (!g || g.leader !== p.c.id) return fail('Only the guild master can do that.');
    if (!them || id === p.c.id) return fail('That member is not in your guild.');
    const me = g.members.get(p.c.id)!;
    me.rank = Rank.junior;
    them.rank = Rank.master;
    g.leader = id;
    p.store.guildMember(g.id, p.c.id, Rank.junior);
    p.store.guildMember(g.id, id, Rank.master);
    this.save(p.store, g);
    this.tell(g, `${them.name} is the new guild master.`);
    return done();
  }
  titles(p: Player, titles: string[]): Result {
    const g = this.of(p);
    if (!g || g.leader !== p.c.id) return fail('Only the guild master can rename ranks.');
    const clean = titles.map((t) => t.trim());
    if (clean.length !== 5 || clean.some((t) => !t || t.length > guildRules.titleLength))
      return fail(`Each of the five ranks needs a name of up to ${guildRules.titleLength} characters.`);
    g.titles = clean;
    this.save(p.store, g);
    return done('Rank names saved.');
  }
  notice(p: Player, text: string): Result {
    const g = this.of(p);
    if (!g || g.members.get(p.c.id)!.rank > Rank.junior)
      return fail('Only the master and junior masters can change the notice.');
    g.notice = text.trim().slice(0, guildRules.noticeLength);
    this.save(p.store, g);
    this.tell(g, `Guild notice: ${g.notice || '(cleared)'}`);
    return done();
  }
  expand(p: Player): Result {
    const g = this.of(p);
    if (!g || g.leader !== p.c.id) return fail('Only the guild master can make room for more members.');
    if (g.capacity >= guildRules.maxCapacity) return fail('Your guild is as large as a guild can be.');
    const cost = expandCost(g.capacity);
    if (!p.money(-cost)) return fail(`Five more places cost ${cost.toLocaleString('en')} mesos.`);
    p.stats('meso');
    g.capacity += 5;
    this.save(p.store, g);
    this.tell(g, `The guild can now hold ${g.capacity} members.`);
    return done();
  }
  emblem(p: Player, e: Emblem | undefined): Result {
    const g = this.of(p);
    if (!g || g.leader !== p.c.id) return fail('Only the guild master can change the emblem.');
    if (!e) {
      g.emblem = undefined;
      this.save(p.store, g);
      return done('Emblem removed.');
    }
    if (!validEmblem(e)) return fail('That emblem cannot be made.');
    if (!p.money(-guildRules.emblemCost))
      return fail(`An emblem costs ${guildRules.emblemCost.toLocaleString('en')} mesos.`);
    p.stats('meso');
    g.emblem = {
      shape: e.shape,
      back: e.back.toLowerCase(),
      mark: e.mark,
      color: e.color.toLowerCase(),
    };
    this.save(p.store, g);
    this.tell(g, 'The guild has a new emblem.');
    return done();
  }
  disband(p: Player): Result {
    const g = this.of(p);
    if (!g || g.leader !== p.c.id) return fail('Only the guild master can disband the guild.');
    const members = this.present(g);
    p.store.deleteGuild(g.id);
    this.byId.delete(g.id);
    for (const id of g.members.keys()) this.byMember.delete(id);
    for (const [who, i] of this.invites) if (i.guild === g.id) this.invites.delete(who);
    this.version++;
    for (const q of members) if (q !== p) q.notice(`${g.name} was disbanded.`);
    return done(`You disbanded ${g.name}.`);
  }
  /** Guild chat to every online member. */
  chat(p: Player, text: string): Result {
    const g = this.of(p);
    if (!g) return fail('You are not in a guild.');
    const signal: Signal = { type: 'chat', channel: 'guild', name: p.c.name, text: text.slice(0, 200) };
    for (const q of this.present(g)) q.send(signal);
    return done();
  }
  /** Guild points, earned together, for the guild ranking. */
  award(g: Guild, store: Store, points: number) {
    g.points = Math.max(0, Math.min(2_000_000_000, g.points + points));
    this.save(store, g);
  }
  /** Guild points for each member who clears a party quest; the guild hears about it. */
  credit(players: Iterable<Player>, points: number, what: string) {
    const earned = new Map<Guild, number>();
    for (const p of players) {
      const g = this.of(p);
      if (g) earned.set(g, (earned.get(g) ?? 0) + points);
    }
    for (const [g, gp] of earned) {
      const someone = [...g.members.keys()].map((id) => this.online.get(id)).find(Boolean);
      if (!someone) continue;
      this.award(g, someone.store, gp);
      this.version++;
      for (const id of g.members.keys())
        this.online.get(id)?.notice(`${g.name} earned ${gp} guild points from ${what}.`);
    }
  }
  // ---- The guild bulletin board ----
  /** A page of threads, ten to a page, the notice first. */
  threads(p: Player, page: number) {
    const g = this.of(p);
    if (!g) return;
    const total = p.store.guildThreadCount(g.id);
    const pages = Math.max(1, Math.ceil(total / boardRules.perPage));
    const at = Math.min(Math.max(0, page), pages - 1);
    return {
      page: at,
      pages,
      threads: p.store.guildThreads(g.id, at * boardRules.perPage, boardRules.perPage),
    };
  }
  read(p: Player, id: number) {
    const g = this.of(p);
    return g && p.store.guildPost(g.id, id);
  }
  /** Whether a player may change or delete a post: its author, or the master and juniors. */
  private mayModerate(p: Player, g: Guild, author: number) {
    return author === p.c.id || g.members.get(p.c.id)!.rank <= Rank.junior;
  }
  post(p: Player, title: string, body: string, icon: number, notice: boolean): Result & { id?: number } {
    const g = this.of(p);
    if (!g) return fail('You are not in a guild.');
    title = title.trim().slice(0, boardRules.title);
    body = body.trim().slice(0, boardRules.body);
    if (!title || !body) return fail('A post needs a title and some text.');
    if (notice && g.members.get(p.c.id)!.rank > Rank.junior)
      return fail('Only the master and junior masters can post the notice.');
    if (!p.ready('guild-post', 5000)) return fail('Wait a moment before posting again.');
    const id = p.store.addGuildPost(g.id, {
      author: p.c.id,
      authorName: p.c.name,
      title,
      body,
      icon: Math.min(Math.max(0, Math.trunc(icon)), boardRules.icons - 1),
      notice,
    });
    if (notice) p.store.guildNotice(g.id, id);
    this.version++;
    return { ...done(), id };
  }
  reply(p: Player, thread: number, text: string): Result {
    const g = this.of(p);
    const head = g && p.store.guildPost(g.id, thread);
    if (!g || !head) return fail('That post is gone.');
    text = text.trim().slice(0, boardRules.reply);
    if (!text) return fail('Write a reply first.');
    if (head.replies.length >= boardRules.replies) return fail('That thread is full.');
    if (!p.ready('guild-reply', 2000)) return fail('Wait a moment before replying again.');
    p.store.addGuildPost(g.id, {
      parent: thread,
      author: p.c.id,
      authorName: p.c.name,
      title: '',
      body: text,
    });
    this.version++;
    return done();
  }
  edit(p: Player, id: number, title: string, body: string, icon: number): Result {
    const g = this.of(p);
    const post = g && p.store.guildPost(g.id, id);
    if (!g || !post) return fail('That post is gone.');
    if (post.author !== p.c.id) return fail('Only its author can edit a post.');
    title = title.trim().slice(0, boardRules.title);
    body = body.trim().slice(0, boardRules.body);
    if (!title || !body) return fail('A post needs a title and some text.');
    p.store.editGuildPost(
      g.id,
      id,
      title,
      body,
      Math.min(Math.max(0, Math.trunc(icon)), boardRules.icons - 1),
    );
    this.version++;
    return done();
  }
  /** Delete a thread with its replies, or one reply. */
  remove(p: Player, id: number, thread?: number): Result {
    const g = this.of(p);
    if (!g) return fail('You are not in a guild.');
    const head = p.store.guildPost(g.id, thread ?? id);
    const target = thread === undefined ? head : head?.replies.find((r) => r.id === id);
    if (!target) return fail('That post is gone.');
    if (!this.mayModerate(p, g, target.author)) return fail('You cannot delete that post.');
    p.store.deleteGuildPost(g.id, id);
    this.version++;
    return done();
  }
  /** Guilds by points, for the ranking board. */
  ranking(limit = 50) {
    return this.all()
      .sort((a, b) => b.points - a.points || a.created - b.created)
      .slice(0, limit);
  }
}
