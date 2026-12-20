// Kenta's breeding room, for the Monster Riding quest (6002): five minutes
// alone guarding the Watchhog from the Grays who want Kenta's research. The
// hog drops a Pheromone every so often while it lives, and the crates hold
// Kenta's Reports. Rules follow the game of the v55 client's day; the code
// and wording are our own.
import { confirm, say, type Script } from '../scripts/dialogue.ts';
import { discard, exchange, held } from '../scripts/exchange.ts';
import { PartyQuest, type QuestSpec } from './partyquest.ts';
import { near } from './field.ts';
import type { Player } from './player.ts';

const room = 923010000;
const outside = 923010100;
const aquariumZoo = 230000003;
const watchhog = 9300102;
export const pheromone = 4031507;
export const kentasReport = 4031508;
const monsterRiding = 6002;
/** What the quest asks for of each. */
const needed = 5;

export const breedingRoom: QuestSpec = {
  key: 'breeding',
  title: "Kenta's breeding room",
  team: { kind: 'solo' },
  recruit: aquariumZoo,
  levels: [70, 200],
  size: [1, 1],
  maps: [room],
  entry: () => room,
  exit: outside,
  minutes: 5,
  exclusive: [],
  prizes: [],
  setup(pq) {
    const field = pq.field(room);
    for (const m of field.mobs.values())
      if (m.spawn.MapleId === watchhog) {
        m.friendly = true;
        pq.state.hog = m.oid;
        pq.state.hp = m.hp;
      }
    pq.state.nextDrop = pq.channel.now() + dropPeriod(pq);
  },
  entered(pq) {
    pq.notice("Protect the Watchhog from the Grays, and gather its Pheromones and Kenta's Reports.");
  },
  tick(pq, now) {
    const field = pq.existing(room);
    const hog = field?.mobs.get(pq.state.hog ?? -1);
    if (!field || !hog) return;
    // The hog drops a Pheromone every so often while it is kept safe.
    if (now >= (pq.state.nextDrop ?? 0)) {
      pq.state.nextDrop = now + dropPeriod(pq);
      field.drop(0, 0, field.ground({ x: hog.position.x, y: hog.position.y }), pheromone, 1);
    }
    // Grays beside it wear it down, once a second each.
    if (now < (pq.state.nextBite ?? 0)) return;
    pq.state.nextBite = now + 1000;
    let bite = 0;
    for (const m of field.mobs.values())
      if (m !== hog && near(m.position, hog.position, 100))
        bite += Math.ceil((m.info.WeaponAttack ?? 20) / 2);
    if (!bite) return;
    hog.hp -= bite;
    // A warning each time it loses another tenth.
    if ((pq.state.hp ?? hog.info.MaxHealth) - hog.hp >= hog.info.MaxHealth / 10) {
      pq.state.hp = hog.hp;
      pq.notice(
        `Protect the Watchhog from the Grays! ${Math.max(0, Math.round((hog.hp / hog.info.MaxHealth) * 100))}% left.`,
      );
    }
    if (hog.hp <= 0) {
      field.kill(hog);
      pq.notice('The Watchhog fell, and the Grays got away with the research.');
      pq.end();
    }
  },
};
/** Seconds between the Watchhog's Pheromones: its data's period, in tens of seconds. */
const dropPeriod = (pq: PartyQuest) => (pq.channel.data.mobs.get(watchhog)?.DropPeriod ?? 3) * 10_000;

const onQuest = (p: Player) =>
  p.c.quests[monsterRiding] !== undefined && p.c.completed[monsterRiding] === undefined;

/** Keep no more than the quest needs, and none at all once it no longer does. */
function trim(p: Player) {
  if (!onQuest(p)) return discard(p, [pheromone, kentasReport]);
  const extra = [pheromone, kentasReport]
    .map((id) => [id, Math.max(0, held(p, id) - needed)] as [number, number])
    .filter(([, n]) => n > 0);
  if (extra.length) exchange(p, extra);
}

/** Kenta in the Aquarium Zoo: sends a rider-to-be into the breeding room. */
export function kenta(p: Player): Script | undefined {
  if (p.c.map !== aquariumZoo || !onQuest(p)) return undefined;
  return function* () {
    if (held(p, pheromone) >= needed && held(p, kentasReport) >= needed) {
      yield say('You have everything I asked for! Choose the Monster Riding quest to hand it in.');
      return;
    }
    if (
      !(yield confirm(
        'Someone is after my research! Will you guard the Watchhog in my breeding room for five minutes? Bring back its Pheromones and the Reports hidden in the crates.',
      ))
    )
      return;
    const why = PartyQuest.start(p, breedingRoom);
    if (why) yield say(why);
  };
}
/** Kenta inside the breeding room: lets the player out early. */
export function kentaInside(p: Player): Script | undefined {
  if (!(p.instance instanceof PartyQuest) || p.instance.spec !== breedingRoom) return undefined;
  const pq = p.instance;
  return function* () {
    if (yield confirm('Have you had enough? I can let you out now.')) pq.quit(p);
  };
}

/** The way out of the room beside the breeding room, back to the Aquarium Zoo. */
export function leaveBreeding(p: Player) {
  trim(p);
  return p.warp(aquariumZoo, 'out00');
}
