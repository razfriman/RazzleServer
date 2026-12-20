// Ludibrium's Papulatus and Leafre's Horntail, each fought by one party (or one
// player) at a time in rooms of their own.
//
// Papulatus: a Ludibrium Medal opens the gate deep inside the Clocktower, and
// a Piece of Cracked Dimension dropped on the crack calls the Time Sphere,
// which turns into the Papulatus Clock and then Papulatus (v55's reactor and
// death summons do that part).
//
// Horntail: Keroben lets only the transformed, or members of the Dragon Squad,
// into the Cave of Life. The Encrypted Slate admits a Certificate of the Dragon
// Squad's bearer to the Entrance to Horntail's Cave, where the Mark of the Squad
// sends the team in: Horntail's left head guards the first cave, his right head
// the second, and in his cave a crystal struck enough times wakes him. Rules
// follow the game of the v55 client's day; the code and wording are our own.
import { choose, confirm, say, type Script } from '../scripts/dialogue.ts';
import { held } from '../scripts/exchange.ts';
import { PartyQuest, type QuestSpec } from './partyquest.ts';
import { Effect } from './buffs.ts';
import { horntail } from './combat.ts';
import { Writer } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';
import type { Field } from './field.ts';
import type { Portal } from './data.ts';
import type { Player } from './player.ts';

// ---- Papulatus ----
export const Clocktower = {
  /** Deep Inside the Clocktower, before the gate. */
  deep: 220080000,
  /** Origin of Clocktower, Papulatus's room. */
  origin: 220080001,
  medal: 4031172,
  papulatus: 8500002,
} as const;

export const papulatusRoom: QuestSpec = {
  key: 'papulatus',
  title: 'the Origin of Clocktower',
  team: { kind: 'open' },
  recruit: Clocktower.deep,
  levels: [1, 200],
  size: [1, 6],
  maps: [Clocktower.origin],
  entry: () => Clocktower.origin,
  exit: Clocktower.deep,
  minutes: 45,
  exclusive: [],
  prizes: [],
  entered(pq) {
    if (!pq.state.told) {
      pq.state.told = 1;
      pq.notice(
        'Drop a Piece of Cracked Dimension on the crack in the wall to call out what hides behind it.',
      );
    }
  },
  reactor(pq, _p, field) {
    music(field, 'Bgm09/TimeAttack');
    pq.notice('The crack in the dimension is sealed by the Piece of Cracked Dimension.');
  },
  kill(pq, _p, mob) {
    if (mob !== Clocktower.papulatus) return;
    pq.notice(
      'Papulatus is defeated, and the Clocktower falls quiet. The Machine Apparatus can take you out.',
    );
  },
};

/** The gate to the Origin of Clocktower: a Ludibrium Medal's bearer leads the party in. */
export function clocktowerGate(p: Player) {
  if (!held(p, Clocktower.medal) && !p.admin) {
    p.notice('The gate will open only for one who holds a Ludibrium Medal.');
    return false;
  }
  const why = PartyQuest.start(p, papulatusRoom);
  if (why) p.notice(why);
  return !why;
}

/** The Tombstone before the gate. */
function tombstone(): Script {
  return function* () {
    yield say(
      'Beyond this gate lies the room where the Clocktower draws its power. Only one party may enter at a time, and only one who carries a #bLudibrium Medal#k can open the way.',
    );
  };
}
/** The Machine Apparatus in Papulatus's room: lets the party out. */
function apparatus(p: Player): Script {
  return function* () {
    if (!(yield confirm('Beep... beep... I can send you somewhere safer. Leave this room?'))) return;
    if (p.instance instanceof PartyQuest && p.instance.spec === papulatusRoom) p.instance.quit(p);
    else p.warp(Clocktower.deep);
  };
}

// ---- Horntail ----
export const CaveOfLife = {
  /** Leafre's Cave Entrance, where Keroben stands guard. */
  keroben: 240040700,
  /** Peak of the Big Nest, where Keroben throws out the unwelcome. */
  nest: 240040600,
  /** Cave of Life - Cave Entrance, with the Encrypted Slate. */
  entrance: 240050000,
  /** Entrance to Horntail's Cave, with the Mark of the Squad. */
  squad: 240050400,
  /** Cave : The Road in Between, where the fight's survivors come out. */
  between: 240050600,
  trial1: 240060000,
  trial2: 240060100,
  lair: 240060200,
  elixir: 2210003,
  certificate: 4001086,
  leftHead: 8810000,
  rightHead: 8810001,
} as const;

/** Under the Dragon Elixir's spell, which Keroben takes for one of his own. */
const transformed = (p: Player) => p.buffs.source(Effect.morph) === -CaveOfLife.elixir;
const welcome = (p: Player) => p.admin || transformed(p) || held(p, CaveOfLife.certificate) > 0;

export const horntailBattle: QuestSpec = {
  key: 'horntail',
  title: "Horntail's cave",
  team: { kind: 'open' },
  recruit: CaveOfLife.squad,
  levels: [80, 200],
  size: [1, 6],
  maps: [CaveOfLife.trial1, CaveOfLife.trial2, CaveOfLife.lair],
  entry: () => CaveOfLife.trial1,
  exit: CaveOfLife.between,
  minutes: 120,
  exclusive: [],
  prizes: [],
  setup(pq) {
    // Each head lies in wait in its cave.
    head(pq, pq.field(CaveOfLife.trial1), CaveOfLife.leftHead, 960, 120);
    head(pq, pq.field(CaveOfLife.trial2), CaveOfLife.rightHead, -420, 120);
  },
  entered(pq, p, map) {
    if (map === CaveOfLife.trial1 && !pq.state.told) {
      pq.state.told = 1;
      pq.notice("Horntail's left head guards this cave. Its fall breaks the seal on the way ahead.");
    } else if (map === CaveOfLife.lair && !pq.state.lair) {
      pq.state.lair = 1;
      p.notice('Strike the crystal to wake Horntail.');
    }
  },
  scripted(pq, p, portal) {
    return seal(pq, p, portal);
  },
  route(pq, p, portal) {
    // The heads' own portals call no one; the heads are already there.
    if (portal.Script === 'hontale_boss1' || portal.Script === 'hontale_boss2') return false;
    if (portal.Script === 'hontale_BR') return seal(pq, p, portal);
    return undefined;
  },
  reactor(pq, _p, field) {
    if (field.id !== CaveOfLife.lair) return;
    music(field, 'Bgm14/HonTale');
    pq.notice('From the depths of his cave, here comes Horntail!');
  },
  kill(pq, _p, mob) {
    if (mob === CaveOfLife.leftHead || mob === CaveOfLife.rightHead) {
      pq.state.heads = (pq.state.heads ?? 0) + 1;
      pq.notice("The head falls, and Horntail's seal on the way ahead is broken.");
    } else if (mob === horntail) {
      pq.state.won = 1;
      pq.notice('Horntail is defeated! The Crystal of Roots can take you out of the cave.');
    }
  },
};

function head(pq: PartyQuest, field: Field, id: number, x: number, y: number) {
  const at = field.ground({ x, y });
  pq.place(field, id, at.x, at.y);
}

/** The way out of each trial cave opens once that cave's head has fallen. */
function seal(pq: PartyQuest, p: Player, portal: Portal) {
  if (portal.Script !== 'hontale_BR') return false;
  const need = p.c.map === CaveOfLife.trial1 ? 1 : p.c.map === CaveOfLife.trial2 ? 2 : Infinity;
  if ((pq.state.heads ?? 0) < need) {
    p.notice("Horntail's seal is blocking this door.");
    return false;
  }
  return pq.enter(p, p.c.map === CaveOfLife.trial1 ? CaveOfLife.trial2 : CaveOfLife.lair);
}

/** Keroben: drives off all but the transformed and the Dragon Squad's members. */
function keroben(p: Player): Script {
  return function* () {
    if (!welcome(p)) {
      yield say(
        'This is the cave of the mighty Horntail, ruler of the Leafre canyons. Outsiders are not welcome here. Begone!',
      );
      p.warp(CaveOfLife.nest);
      return;
    }
    const pick: number = yield choose('Hm, you smell like one of us. What do you want?', [
      'Let me into the Cave of Life.',
      'Sell me 10 Power Elixirs (100,000 mesos).',
    ]);
    if (pick === 0) {
      p.warp(CaveOfLife.entrance);
      return;
    }
    if (p.c.meso < 100_000) yield say("You don't have enough mesos.");
    else if (!p.give(2000005, 10)) yield say('Make room in your use inventory first.');
    else p.money(-100_000);
  };
}
/** The portals by Keroben: he throws out anyone he would not let in. */
export function kerobensWatch(p: Player) {
  if (welcome(p)) return false;
  p.notice('Keroben spots you and drives you out of the cave!');
  p.warp(CaveOfLife.nest);
  return true;
}
/** The Encrypted Slate of the Squad: the Dragon Squad's members may pass. */
function slate(p: Player): Script {
  return function* () {
    if (!held(p, CaveOfLife.certificate) && !p.admin) {
      yield say(
        'Only members of the Dragon Squad may pass here. Those who are not must prove their worth before facing Horntail.',
      );
      return;
    }
    if (yield confirm("Go to the Entrance to Horntail's Cave now?")) p.warp(CaveOfLife.squad);
  };
}
/** The Mark of the Squad: sends the team into Horntail's caves. */
function squadMark(p: Player): Script {
  return function* () {
    if (
      !(yield confirm(
        "Will you challenge Horntail? Your party's leader, or you alone without a party, may lead the way in. Only one team may fight him at a time.",
      ))
    )
      return;
    const why = PartyQuest.start(p, horntailBattle);
    if (why) yield say(why);
  };
}
/** The Crystal of Roots: the way out of the caves. */
function crystal(p: Player): Script {
  return function* () {
    if (!(yield confirm('Do you wish to leave?'))) return;
    // Both Horntail's caves and the trial grounds before them.
    const spec = p.instance instanceof PartyQuest ? p.instance.spec : undefined;
    if (spec === horntailBattle || spec?.key === 'horntailTrials') (p.instance as PartyQuest).quit(p);
    else if (p.c.map > CaveOfLife.squad) p.warp(CaveOfLife.between);
    else p.warp(CaveOfLife.keroben, 'out00');
  };
}

/** Change a field's music for everyone in it. */
function music(field: Field, name: string) {
  field.broadcast(new Writer(Out.MapEffect).u8(6).string(name));
}

/** NPC scripts for both bosses, by NPC id. */
export function bossNpc(p: Player, id: number): Script | undefined {
  switch (id) {
    case 2041024:
      return tombstone();
    case 2041025:
      return apparatus(p);
    case 2081005:
      return keroben(p);
    case 2083000:
      return slate(p);
    case 2083002:
      return crystal(p);
    case 2083004:
      return squadMark(p);
  }
}
