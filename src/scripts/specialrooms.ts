import type { Player } from '../game/player.ts';
import { choose, confirm, say, type Script } from './dialogue.ts';
import { PartyQuest, type QuestSpec } from '../game/partyquest.ts';
import { finishQuest, held, questScripts } from '../game/questbook.ts';
import { Trials, trialGrounds } from '../game/trialgrounds.ts';
import { Zakum } from './zakum.ts';

const room = 922000010,
  tower = 221024400,
  pendulum = 4031094,
  quest = 3230;

export function specialRooms(p: Player, id: number): Script | undefined {
  if (id === 2040002)
    return function* () {
      if (p.c.quests[quest] === undefined)
        return void (yield say('Ask Delv about the missing clocktower pendulum first.'));
      if (
        !(yield confirm(
          'Enter the Doll’s House? Find the house with a different handle, strike it and take the pendulum to Mark. A mistake sends you back here.',
        ))
      )
        return;
      if (p.c.quests[quest] === undefined || !p.data.maps.has(room)) return;
      const why = PartyQuest.start(p, dollhouse);
      if (why) yield say(why);
    };
  if (id === 2040028)
    return function* () {
      if (
        !(yield confirm(
          'Look for the odd handle. Strike that house and bring me the pendulum. Leave the room now and try again later?',
        ))
      )
        return;
      if (p.instance instanceof PartyQuest && p.instance.spec === dollhouse) p.instance.end();
      else if (p.c.map === room && !p.instance) p.warp(tower);
    };
  if (id === 2083003)
    return function* () {
      const run = p.instance;
      if (!(run instanceof PartyQuest) || run.spec !== trialGrounds || p.c.map !== Trials.maze)
        return void (yield say('Register your team with the Schedule at the cave entrance.'));
      const keys = Trials.crystalKeys.filter((key) => run.players.some((q) => held(q.c, key))).length;
      if (
        !(yield confirm(
          `Your team holds ${keys} of five Crystal Keys. One player must stay here to gather the keys. Bring them to your leader before using the Schedule. Take the first gate?`,
        ))
      )
        return;
      const gate = p.field.info.Portals.find((portal) => portal.Script === 'hontale_BtoB1');
      if (gate && p.instance === run && p.c.map === Trials.maze) run.portal(p, gate);
    };
  if (id === 2030013)
    return function* () {
      const pick = yield choose(
        'The altar lies ahead. Complete all three missions at the Door to Zakum, then bring an Eye of Fire to awaken the boss.',
        ['Enter the altar', 'Return to the Door to Zakum'],
      );
      if (p.c.map !== 211042400 || p.instance) return;
      if (pick === 1) p.warp(Zakum.door, 'ps00');
      else if (p.c.level >= Zakum.level && p.c.flags.zakumAltar) p.warp(Zakum.altar);
      else yield say('Complete all three missions before entering the altar.');
    };
}

// A private room keeps a failed guess or a timer expiry local to one player.
const dollhouse: QuestSpec = {
  key: 'dollhouse',
  title: 'Dollhouse',
  team: { kind: 'solo' },
  recruit: tower,
  levels: [25, 200],
  size: [1, 1],
  maps: [room],
  entry: () => room,
  exit: tower,
  minutes: 10,
  exclusive: [pendulum],
  prizes: [],
  setup(pq) {
    const f = pq.field(room);
    if (
      [...f.reactors.list.values()].some((r) =>
        r.spawn.kind.actions.some((a) => a.kind === 'item' && a.item === pendulum),
      )
    )
      return;
    // Cache-only worlds can lack placements. Use the ordinary toy house
    // and its pendulum-bearing variant along the starting platform.
    const positions = [-210, 5, 180];
    const odd = Math.floor(pq.channel.random() * positions.length);
    positions.forEach((x, i) => {
      const real = i === odd;
      const id = real ? 2202000 : 2200000;
      f.reactors.add(
        {
          x,
          y: 358,
          layer: 0,
          flip: false,
          kind: {
            path: `Reactor/${id}.img`,
            states: [
              { hit: 1, end: false, hitFrames: true },
              { end: true, hitFrames: true },
            ],
            actions: real
              ? [{ kind: 'item', item: pendulum, count: 1, state: 1 }]
              : [{ kind: 'warp', map: tower, state: 1 }],
          },
        },
        f.oid(),
      );
    });
  },
  reactor(pq, p, _f, r) {
    const actions = r.spawn.kind.actions;
    if (actions.some((a) => a.kind === 'item' && a.item === pendulum)) {
      pq.state.found = 1;
      p.notice('Take the pendulum from the floor and bring it to Mark.');
    } else if (actions.some((a) => a.kind === 'warp' && a.map === tower)) {
      p.notice('That was an ordinary house. Talk to Olson to try again.');
      pq.end();
    }
  },
};

questScripts.set(
  'dollhouse',
  (p, q) =>
    function* () {
      const run = p.instance;
      if (!(run instanceof PartyQuest) || run.spec !== dollhouse || !run.state.found)
        return void (yield say('Find the disguised house here first.'));
      if (!(yield confirm('Hand over the pendulum and return to Olson?'))) return;
      if (p.instance === run && p.c.map === room && finishQuest(p, q)) run.end();
    },
);
