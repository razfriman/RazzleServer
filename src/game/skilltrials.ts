// Fourth-job challenges with protected NPCs or finite spawn waves need a fresh
// field per candidate. Reuse the instance lifecycle for death, logout and !leave.
import { near } from './field.ts';
import { PartyQuest, type QuestSpec } from './partyquest.ts';
import { held } from './questbook.ts';
import type { Player } from './player.ts';
import { confirm, say, type Script } from '../scripts/dialogue.ts';

function challenge(quest: number, recruit: number, ...maps: number[]): QuestSpec {
  return {
    key: 'skill' + quest,
    title: 'Skill challenge ' + quest,
    team: { kind: 'solo' },
    recruit,
    levels: [120, 200],
    size: [1, 1],
    maps,
    entry: () => maps[0]!,
    exit: recruit,
    minutes: 15,
    exclusive: [],
    prizes: [],
    rule([p]) {
      if (!p || p.c.quests[quest] === undefined) return 'Start the skill quest first.';
    },
  };
}
function start(p: Player, spec: QuestSpec) {
  if (!spec.maps.every((id) => p.data.maps.has(id))) return false;
  const why = PartyQuest.start(p, spec);
  if (why) p.notice(why);
  return !why;
}
const shrine = 910500200;
const guardian: QuestSpec = {
  ...challenge(6153, 105090800, shrine),
  setup(pq) {
    pq.field(shrine).respawn = false;
  },
  entered(pq, p) {
    if (!pq.cleared.size)
      p.notice('Defeat the shrine guards, then use the upper gate to claim the Singing Shield.');
  },
  kill(pq, p) {
    if (!p.field.mobs.size) pq.clear(1, p.field);
  },
  scripted(pq, p, portal) {
    if (portal.Script !== 's4berserk_move') return false;
    if (!pq.cleared.has(1) || !held(p.c, 4031475) || p.c.quests[6153] === undefined) {
      p.notice('Defeat all the shrine guards and keep the key with you.');
      return false;
    }
    if (!held(p.c, 4031471) && !p.c.flags.singingShield) {
      if (!p.give(4031471, 1)) {
        p.notice('Make room in your Etc. bag.');
        return false;
      }
      p.c.flags.singingShield = 1;
      p.notice('Take Sayram’s Shield and the key to Wiz the Librarian.');
    }
    return pq.enter(p, shrine, 'pt00');
  },
};
export function enterShrine(p: Player) {
  if (!held(p.c, 4031475) || p.c.quests[6153] === undefined) {
    p.notice("Bring the Key to the Forgotten Shrine for Sayram's Skill.");
    return false;
  }
  return start(p, guardian);
}
const blocking = challenge(6180, 240010400, 924000000, 924000001, 924000002);
const ambush = 921100300,
  safe = 921100301;
const protect: QuestSpec = {
  ...challenge(6192, 211000001, ambush, safe),
  minutes: 5,
  setup(pq) {
    const field = pq.field(ambush);
    field.respawn = false;
    for (const m of field.mobs.values())
      if (m.spawn.MapleId === 9300093) {
        m.friendly = true;
        pq.state.escort = m.oid;
      }
  },
  entered(_pq, p, map) {
    if (map === ambush) p.notice('Protect Tylus. Clear the kidnappers, then use the right gate.');
  },
  tick(pq, now) {
    if (pq.cleared.size || now < (pq.state.next ?? 0)) return;
    pq.state.next = now + 1000;
    const field = pq.field(ambush);
    const target = field.mobs.get(pq.state.escort ?? -1);
    if (target)
      for (const mob of field.mobs.values()) {
        if (!mob.friendly && near(mob.position, target.position, 160))
          target.hp -= mob.info.WeaponAttack ?? 250;
      }
    if (!target || target.hp <= 0) {
      pq.notice('The kidnappers reached Tylus. Talk to him again to retry.');
      pq.end();
    }
  },
  kill(pq, p) {
    if ([...p.field.mobs.values()].every((m) => m.friendly)) pq.clear(1, p.field);
  },
  scripted(pq, p, portal) {
    if (portal.Script !== 's4common1_clear') return false;
    if (!pq.cleared.has(1)) {
      p.notice('Defeat the remaining kidnappers.');
      return false;
    }
    return pq.enter(p, safe);
  },
};
function accept(p: Player, spec: QuestSpec, label: string): Script {
  return function* () {
    if ((yield confirm(label)) && !start(p, spec)) yield say('You cannot enter right now.');
  };
}
export function skillChallenge(p: Player, key: string): Script | undefined {
  if (key === 's4blocking_enter' && p.c.quests[6180] !== undefined)
    return accept(p, blocking, 'Enter the shield practice field for 15 minutes?');
  if (key === 'warrior3' && p.c.quests[6192] !== undefined)
    return accept(p, protect, 'Protect Tylus from the kidnappers for up to five minutes?');
  const pq = p.instance;
  if (!(pq instanceof PartyQuest)) return;
  if (key === 's4blocking' && pq.spec === blocking)
    return function* () {
      if (p.c.map === 924000000) {
        if (yield confirm('Start training against Black Kentaurus?')) pq.enter(p, 924000001);
      } else if (p.c.map === 924000001) {
        if (yield confirm('Stop training? Your kills count towards the quest.')) pq.enter(p, 924000002);
      } else pq.end();
    };
  if (key === 's4common1_out' && pq.spec === protect)
    return function* () {
      if (pq.cleared.has(1) && p.c.quests[6192] !== undefined && !held(p.c, 4031495)) {
        if (!p.give(4031495, 1))
          return void (yield say('Make space in your Etc. bag, then speak to me again.'));
      }
      pq.end();
    };
}
// A process restart cannot restore the transient instance.
export function challengeHome(map: number) {
  return [guardian, blocking, protect].find((s) => s.maps.includes(map))?.exit;
}
