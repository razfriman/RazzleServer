// Public recruitment is an explicit opt-in by both leader and applicant.
// The board only makes parties. Recruiters still own all admission and rewards.
import type { Player } from './player.ts';
import type { Channel } from './field.ts';
import {
  PartyQuest,
  henesys,
  ludibrium,
  maze,
  orbis,
  guildQuest,
  type QuestSpec,
} from './partyquest.ts';
import { amoria } from './amoria.ts';
import { pirate } from './pirate.ts';
import { Carnival, office, carnivalLevels, roomMinimum, roomMaximum } from './carnival.ts';
import { trialGrounds } from './trialgrounds.ts';
import { papulatusRoom, horntailBattle } from './bosses.ts';
import { Zakum } from '../scripts/zakum.ts';
import { Kerning } from './instance.ts';

type Rules = Pick<QuestSpec, 'recruit' | 'size' | 'levels' | 'rule'>;
interface Activity {
  rules: Rules;
  guide: string;
}

const activities = new Map<string, Activity>([
  [
    'henesys',
    {
      rules: henesys,
      guide:
        'Talk to Tory. Plant the six seeds, defend the Moon Bunny, then bring ten rice cakes to Growlie.',
    },
  ],
  [
    'kerning',
    {
      rules: { recruit: 103000000, levels: [21, 30], size: [4, 4] },
      guide:
        'Talk to Lakelis. Each non-leader gathers three coupons. Solve the ropes, platforms and barrels, then defeat King Slime.',
    },
  ],
  [
    'carnival',
    {
      rules: { recruit: office, levels: carnivalLevels, size: [roomMinimum[0]!, roomMaximum] },
      guide:
        'Visit Spiegelmann. Meet a team of equal size. The waiting leader must accept at the lobby NPC. Spend CP on summons, curses or guardians.',
    },
  ],
  [
    'ludibrium',
    {
      rules: ludibrium,
      guide:
        'Talk to the Red Sign. Collect passes, work together on the platform puzzle, then bring the boss key to the balloon.',
    },
  ],
  [
    'amoria',
    {
      rules: amoria,
      guide:
        'Ask Amos. Form a mixed party. Bring a ticket or ten Lip Lock Keys for entry. Break the mirror, solve the switches and retrieve the fang.',
    },
  ],
  [
    'zakum',
    {
      rules: { recruit: Zakum.door, levels: [Zakum.level, 200], size: [1, 6] },
      guide:
        'Ask Adobis. Recover Fire Ore, clear the lava climb, and bring both proofs plus 30 gold teeth. Offer an Eye of Fire on the altar.',
    },
  ],
  [
    'maze',
    {
      rules: maze,
      guide:
        'Talk to Rolly. Gather coupons from the monsters in the maze. Regroup at the exit to trade them in.',
    },
  ],
  [
    'orbis',
    {
      rules: orbis,
      guide: 'Talk to Wonky. Collect cloud pieces, recover the statue fragments, and defeat Papa Pixie.',
    },
  ],
  [
    'pirate',
    {
      rules: pirate,
      guide:
        'Talk to Guon. Gather 20 marks of each rank in turn. Seal the four engine room doors, defeat Lord Pirate and rescue Wu Yang.',
    },
  ],
  [
    'papulatus',
    {
      rules: papulatusRoom,
      guide:
        'The leader needs a Ludibrium Medal at the gate. Drop a Piece of Cracked Dimension on the crack inside.',
    },
  ],
  [
    'trials',
    {
      rules: trialGrounds,
      guide:
        "Ask Horntail's Schedule. Leave one player to receive keys in the maze. Collect five crystal keys, then six blue keys and a red key.",
    },
  ],
  [
    'horntail',
    {
      rules: horntailBattle,
      guide:
        'Enter through the trials or use the Dragon Squad certificate. Speak to the Mark of the Squad. Defeat both heads and strike the crystal.',
    },
  ],
  [
    'guild',
    {
      rules: guildQuest,
      guide:
        'Guild officers register with Shuang. Join there during strategy time. Include a member level 30 or below for the waterway.',
    },
  ],
]);

interface Listing {
  party: number;
  activity: string;
  expires: number;
  // Disallow an immediate rejoin after being removed from an open party.
  admitted: Set<number>;
}
const channels = new WeakMap<Channel, Map<number, Listing>>();

function current(p: Player) {
  let board = channels.get(p.channel);
  if (!board) channels.set(p.channel, (board = new Map()));
  const now = p.channel.now();
  for (const [id, listing] of board) {
    const leader = p.social.online.get(id);
    const group = leader && p.social.party(leader);
    if (
      !leader ||
      leader.channel !== p.channel ||
      group?.id !== listing.party ||
      group.leader !== id ||
      leader.instance ||
      listing.expires <= now
    )
      board.delete(id);
  }
  return board;
}

const eligible = (p: Player, rules: Rules) =>
  p.c.level >= rules.levels[0] && p.c.level <= rules.levels[1];
const free = (p: Player) => !!p.c.hp && !p.instance && !p.inTransit && !p.busy;
const place = (p: Player, rules: Rules) => p.data.names.Maps[rules.recruit] ?? String(rules.recruit);
const range = ([low, high]: [number, number]) => (low === high ? String(low) : `${low}–${high}`);

function guide(p: Player, key: string, activity: Activity) {
  const { rules } = activity;
  p.notice(`${key} · Lv. ${range(rules.levels)} · ${range(rules.size)} players · ${place(p, rules)}`);
  p.notice(activity.guide);
  for (const run of p.channel.instances)
    if (run instanceof PartyQuest && run.spec === rules && run !== p.instance) {
      p.notice(`In use on this channel. Current timer has ${Math.ceil(run.seconds / 60)} minutes left.`);
      break;
    }
}

function status(p: Player) {
  const run = p.instance;
  if (run instanceof PartyQuest) {
    p.notice(
      `${run.spec.title} · ${run.players.length} players · ${run.seconds}s left · ${run.cleared.size} stages cleared`,
    );
    const activity = [...activities.values()].find((a) => a.rules === run.spec);
    if (activity) p.notice(activity.guide);
    return;
  }
  if (run instanceof Carnival)
    return p.notice(
      `Carnival · Red ${run.scores[0].total} CP · Blue ${run.scores[1].total} CP · ${run.seconds}s left`,
    );
  if (run instanceof Kerning) return p.notice(activities.get('kerning')!.guide);
  const group = p.social.party(p);
  if (!group) return p.notice('You are not in a party.');
  const listing = current(p).get(group.leader);
  const members = p.social.members(p);
  p.notice(
    `Party of ${group.members.size} · ${members.map((q) => q.c.name + ' Lv.' + q.c.level).join(', ')}`,
  );
  if (!listing) return p.notice('No public listing for this party on this channel.');
  const rules = activities.get(listing.activity)!.rules;
  const ready = members.filter(
    (q) => q.channel === p.channel && free(q) && eligible(q, rules) && q.c.map === rules.recruit,
  );
  const need = Math.max(group.members.size, rules.size[0]);
  const why = ready.length === need ? rules.rule?.(ready) : undefined;
  p.notice(
    `${listing.activity} · ${ready.length}/${need} ready at ${place(p, rules)} · listing expires in ${Math.ceil((listing.expires - p.channel.now()) / 60000)} min`,
  );
  if (why) p.notice(why);
}

function compatible(leader: Player, rules: Rules, extra?: Player) {
  const members = leader.social.members(leader);
  if (extra) members.push(extra);
  if (
    members.length > rules.size[1] ||
    members.some((q) => q.channel !== leader.channel || !eligible(q, rules) || q.instance)
  )
    return false;
  return members.length < rules.size[1] || !rules.rule?.(members);
}

export function partyBoard(p: Player, action = 'help', value = '') {
  const key = value.toLowerCase();
  const cmd = p.config.CommandIndicator + 'party';
  if (action === 'status') return status(p);
  if (action === 'guide') {
    const selected = activities.get(key);
    if (selected) return guide(p, key, selected);
    p.notice('Activities · ' + [...activities.keys()].join(', '));
    return p.notice(`Use ${cmd} guide <activity> for directions and requirements.`);
  }
  const board = current(p);
  if (action === 'close')
    return p.notice(
      board.delete(p.c.id) ? 'Listing closed. Your party stays together.' : 'No open listing.',
    );
  if (action === 'list' || action === 'join' || (action === 'match' && activities.has(key))) {
    const join = action !== 'list';
    if (join && (p.social.party(p) || !free(p)))
      return p.notice('You must be free, alive and outside a party to join.');
    if (join && p.social.invitation(p)) return p.notice('Answer your pending party invitation first.');
    let shown = 0;
    for (const [id, listing] of board) {
      const leader = p.social.online.get(id)!;
      const rules = activities.get(listing.activity)!.rules;
      if (action === 'join' ? leader.c.name.toLowerCase() !== key : key && key !== listing.activity)
        continue;
      const size = leader.social.party(leader)!.members.size;
      if (
        !free(leader) ||
        size >= rules.size[1] ||
        listing.admitted.has(p.c.id) ||
        !eligible(p, rules) ||
        !compatible(leader, rules, p)
      )
        continue;
      if (!join) {
        p.notice(
          `${listing.activity} · ${leader.c.name} · ${size}/${rules.size[1]} · ${place(p, rules)}`,
        );
        if (++shown === 8) break;
        continue;
      }
      p.social.inviteToParty(leader, p);
      p.social.acceptParty(p, listing.party);
      if (p.social.party(p)?.id !== listing.party) return p.notice('This party is no longer available.');
      listing.admitted.add(p.c.id);
      for (const member of p.social.members(p))
        member.notice(`${p.c.name} joined for ${listing.activity}. Gather at ${place(p, rules)}.`);
      return;
    }
    if (action === 'list')
      return p.notice(
        shown ? `Use ${cmd} join <leader> to join.` : 'No compatible open parties on this channel.',
      );
    if (action === 'join') return p.notice('No compatible open spot for that leader.');
  }
  if (action === 'host' || action === 'match') {
    const activity = activities.get(key);
    if (!activity) return partyBoard(p, 'guide');
    if (activity.rules === guildQuest) return guide(p, key, activity);
    const group = p.social.party(p);
    if (group && group.leader !== p.c.id) return p.notice('Only the leader can recruit.');
    if (!free(p) || !eligible(p, activity.rules) || !compatible(p, activity.rules))
      return p.notice('Check your level, team and channel before recruiting.');
    if (!group) p.social.startParty(p);
    const party = p.social.party(p)!;
    board.set(p.c.id, {
      party: party.id,
      activity: key,
      expires: p.channel.now() + 600000,
      admitted: new Set(party.members),
    });
    p.notice(
      `Recruiting for ${key} for 10 minutes. Eligible players can join directly. Use ${cmd} close to stop.`,
    );
    return guide(p, key, activity);
  }
  p.notice(`${cmd} guide [activity] · list [activity] · status · close`);
  p.notice(`${cmd} join <leader> · host <activity> opens your party · match <activity> joins or hosts`);
  p.notice(
    'In your level range · ' +
      [...activities]
        .filter(([, a]) => eligible(p, a.rules))
        .map(([k]) => k)
        .join(', '),
  );
}
