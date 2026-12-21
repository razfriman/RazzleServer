// Moderation for administrators: see who is online, kick, ban, mute, send a
// world-wide announcement and read player reports. Every action is written to
// the audit log, along with other administrator tools that change the world.
import { Writer } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';
import type { Player } from './player.ts';

export const moderationOps = [
  'kick',
  'ban',
  'unban',
  'mute',
  'unmute',
  'broadcast',
  'goto',
  'summon',
  'resolve',
] as const;
export type ModerationOp = (typeof moderationOps)[number];

/** Everyone online in this player's world, for the moderation list. */
export function online(p: Player) {
  const now = Date.now();
  return [...p.social.online.values()]
    .map((q) => ({
      id: q.c.id,
      name: q.c.name,
      level: q.c.level,
      job: q.c.job,
      map: p.data.names.Maps[q.c.map] ?? 'Map ' + q.c.map,
      channel: q.channel.index + 1,
      admin: q.admin,
      muted: q.mutedUntil > now ? q.mutedUntil : 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
export const span = (minutes: number) =>
  !minutes
    ? 'for good'
    : minutes % 1440 === 0
      ? `for ${minutes / 1440} day${minutes === 1440 ? '' : 's'}`
      : minutes % 60 === 0
        ? `for ${minutes / 60} hour${minutes === 60 ? '' : 's'}`
        : `for ${minutes} minute${minutes === 1 ? '' : 's'}`;

/**
 * Carry out a moderation action and return what to tell the administrator.
 * Bans with no length last until lifted; mutes default to ten minutes.
 */
export function moderate(
  p: Player,
  op: ModerationOp,
  arg: { name?: string; minutes?: number; text?: string; id?: number },
): string {
  if (!p.admin) return 'Only administrators can do that.';
  const { store, social } = p;
  const world = p.c.world;
  const name = arg.name?.trim() ?? '';
  const log = (action: string, detail: string) => store.audit(p.c.name, action, detail);
  const target = name ? social.named(name) : undefined;
  switch (op) {
    case 'broadcast': {
      const text = arg.text?.trim().slice(0, 180);
      if (!text) return 'Type a message to send.';
      p.announce(new Writer(Out.Notice).u8(0).string(text));
      log('broadcast', text);
      return 'Sent to everyone in the world.';
    }
    case 'resolve':
      if (arg.id === undefined || !store.resolve(arg.id)) return 'No such report.';
      log('resolve', 'report #' + arg.id);
      return 'Report resolved.';
    case 'goto': {
      if (!target) return name + ' is not online.';
      if (p.instance || p.inTransit || !p.warp(target.c.map)) return 'Cannot go there right now.';
      log('goto', target.c.name);
      return target.channel === p.channel
        ? 'Went to ' + target.c.name + '.'
        : `Went to ${target.c.name}'s map; they are on channel ${target.channel.index + 1}.`;
    }
    case 'summon': {
      if (!target || target === p) return name + ' is not online.';
      if (target.instance || target.inTransit || !target.warp(p.c.map, { ...p.body.position }))
        return 'Cannot bring ' + target.c.name + ' here right now.';
      target.notice('An administrator brought you here.');
      log('summon', target.c.name);
      return 'Brought ' + target.c.name + ' here.';
    }
  }
  const owner = store.owner(world, name);
  if (!owner) return 'No character named ' + name + '.';
  if (owner.id === p.c.account) return "You can't do that to yourself.";
  const who = owner.character;
  switch (op) {
    case 'kick':
      if (!target) return who + ' is not online.';
      target.kick('An administrator disconnected you.');
      log('kick', who);
      return 'Disconnected ' + who + '.';
    case 'ban': {
      const minutes = Math.max(0, Math.floor(arg.minutes ?? 0));
      const reason = arg.text?.trim().slice(0, 120) ?? '';
      store.ban(owner.id, minutes ? Date.now() + minutes * 60000 : Infinity, reason);
      target?.kick('This account is banned' + (reason ? ': ' + reason : '.'));
      log('ban', `${who} (${owner.name}) ${span(minutes)}${reason ? ': ' + reason : ''}`);
      return `Banned ${who} ${span(minutes)}.`;
    }
    case 'unban':
      store.ban(owner.id, 0);
      log('unban', `${who} (${owner.name})`);
      return 'Lifted the ban on ' + who + '.';
    case 'mute': {
      const minutes = Math.max(1, Math.floor(arg.minutes ?? 10));
      const until = Date.now() + minutes * 60000;
      store.mute(owner.id, until);
      for (const q of social.online.values())
        if (q.c.account === owner.id) {
          q.mutedUntil = until;
          q.notice(`An administrator muted you ${span(minutes)}.`);
        }
      log('mute', `${who} ${span(minutes)}`);
      return `Muted ${who} ${span(minutes)}.`;
    }
    case 'unmute':
      store.mute(owner.id, 0);
      for (const q of social.online.values())
        if (q.c.account === owner.id) {
          q.mutedUntil = 0;
          q.notice('You can chat again.');
        }
      log('unmute', who);
      return 'Unmuted ' + who + '.';
  }
}

/** Chat commands for the same actions: !kick name, !ban name [hours] [reason], and so on. */
export function moderationCommand(p: Player, cmd: string, args: string[]) {
  const [name, n, ...rest] = args;
  const number = Number(n);
  const has = n !== undefined && Number.isFinite(number);
  switch (cmd) {
    case 'kick':
    case 'unban':
    case 'unmute':
    case 'goto':
    case 'summon':
      return p.notice(moderate(p, cmd, { name }));
    case 'ban':
      // Hours, or none for good; whatever follows is the reason.
      return p.notice(
        moderate(p, 'ban', {
          name,
          minutes: has ? number * 60 : 0,
          text: (has ? rest : [n, ...rest]).filter(Boolean).join(' '),
        }),
      );
    case 'mute':
      return p.notice(moderate(p, 'mute', { name, minutes: has ? number : 10 }));
    case 'notice':
      return p.notice(moderate(p, 'broadcast', { text: args.join(' ') }));
  }
}
export const moderationCommands = ['kick', 'ban', 'unban', 'mute', 'unmute', 'goto', 'summon', 'notice'];
