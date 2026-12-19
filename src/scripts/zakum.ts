// The way to Zakum, in three missions set by Adobis at the Door to Zakum:
// search the Dead Mine for Fire Ore, climb the Breath of Lava, then trade the
// proofs and thirty gold teeth for Eyes of Fire. Dropping an Eye of Fire on
// the altar raises Zakum (see game/reactors.ts). Our own script, after the v40 maps.
import { choose, confirm, say, type Script } from './dialogue.ts';
import { discard, exchange, held, mark } from './exchange.ts';
import { award } from '../game/combat.ts';
import type { Player } from '../game/player.ts';

export const Zakum = {
  door: 211042300,
  mine: 280010000,
  lava: 280020000,
  altar: 280030000,
  tragedy: 280090000,
  level: 50,
} as const;
export const Items = {
  paper: 4001015,
  key: 4001016,
  eye: 4001017,
  ore: 4001018,
  piece: 4031061,
  breath: 4031062,
  tooth: 4000082,
  scroll: 2030007,
} as const;
/** Mission items that stay behind in the Dead Mine. */
const mineItems = [Items.paper, Items.key, Items.ore];
/** Eyes of Fire forged from one set of proofs. */
export const EYES = 5;
export const TEETH = 30;

const name = (p: Player, id: number) => p.data.names.Items[id] ?? 'item';
/** Party members on the player's map, or the player alone. */
const crew = (p: Player) => {
  const near = p.social.nearby(p);
  return near.length ? near : [p];
};

function adobis(p: Player): Script {
  return function* () {
    if (p.c.level < Zakum.level) {
      yield say(`Only the strong may face Zakum. Come back when you reach level ${Zakum.level}.`);
      return;
    }
    const options = [
      'Mission 1: the Unknown Dead Mine',
      'Mission 2: the Breath of Lava',
      'Mission 3: forge the Eyes of Fire',
    ];
    if (p.c.flags.zakumAltar) options.push("Enter Zakum's Altar");
    const pick: number = yield choose(
      'I am Adobis. Zakum sleeps beneath this mountain, and only those who finish my three missions may stand before its altar. Which mission will you take?',
      options,
    );
    if (pick === 0) {
      const party = p.social.party(p);
      if (party && party.leader !== p.c.id) {
        yield say('Your party leader must speak to me to lead everyone into the mine.');
        return;
      }
      const group = crew(p).filter((q) => q.c.level >= Zakum.level);
      if (
        !(yield confirm(
          `Search the Dead Mine for #b${name(p, Items.ore)}#k, hidden in a chest somewhere in its depths. Break boxes and stones for #b${name(p, Items.paper)}#ks too; Aura at the entrance rewards both. ${group.length > 1 ? `I will send all ${group.length} of you` : 'You will go alone'}. Ready?`,
        ))
      )
        return;
      for (const q of group) {
        discard(q, mineItems);
        q.warp(Zakum.mine);
      }
    } else if (pick === 1) {
      if (!held(p, Items.piece)) {
        yield say(
          `First bring Aura a #b${name(p, Items.ore)}#k from the Dead Mine. She will give you a #b${name(p, Items.piece)}#k to prove it.`,
        );
        return;
      }
      if (
        yield confirm('The Breath of Lava is a climb over burning rock. Lira waits at the top. Go now?')
      )
        p.warp(Zakum.lava);
    } else if (pick === 2) {
      const need: [number, number][] = [
        [Items.piece, 1],
        [Items.breath, 1],
        [Items.tooth, TEETH],
      ];
      const missing = need.filter(([id, n]) => held(p, id) < n);
      if (missing.length) {
        yield say(
          `To forge the Eyes of Fire I need:\r\n${need.map(([id, n]) => `#b${n} ${name(p, id)}#k (you have ${held(p, id)})`).join('\r\n')}\r\n\r\nZombies in the Dead Mines carry the gold teeth.`,
        );
        return;
      }
      if (!(yield confirm(`Hand them over for ${EYES} #b${name(p, Items.eye)}#k?`))) return;
      if (!exchange(p, need, [[Items.eye, EYES]])) {
        yield say('Make room in your etc. inventory first.');
        return;
      }
      mark(p, 'zakumAltar', 1);
      yield say(
        "Here are your Eyes of Fire. Drop one on Zakum's altar and it will wake. The altar is open to you now; talk to me when you are ready.",
      );
    } else if (yield confirm("Enter Zakum's Altar? Drop an Eye of Fire on the altar to wake it."))
      p.warp(Zakum.altar);
  };
}

function aura(p: Player): Script {
  return function* () {
    const party = p.social.party(p);
    const pick: number = yield choose(
      `You made it through the mine's entrance. Bring me the #b${name(p, Items.ore)}#k, and #b30 ${name(p, Items.paper)}s#k if you found them.`,
      [`Hand in the ${name(p, Items.ore)}`, 'Give up and leave the mine'],
    );
    if (pick === 1) {
      if (yield confirm('Leave the mine? Everything you found here stays behind.')) {
        discard(p, mineItems);
        p.warp(Zakum.tragedy);
      }
      return;
    }
    if (party && party.leader !== p.c.id) {
      yield say('Your party leader should hand in what you found.');
      return;
    }
    if (!held(p, Items.ore)) {
      yield say(`You have no ${name(p, Items.ore)}. Search the far areas of the mine.`);
      return;
    }
    const papers = held(p, Items.paper) >= 30;
    if (!exchange(p, [[Items.ore, 1], ...(papers ? [[Items.paper, 30] as [number, number]] : [])]))
      return;
    const group = crew(p);
    for (const q of group) {
      if (
        !exchange(q, [], [[Items.piece, 1], ...(papers ? [[Items.scroll, 5] as [number, number]] : [])])
      )
        q.notice('Your inventory was full, so Aura could not give you a Piece of Fire Ore.');
      award(q, papers ? 20000 : 12000);
      discard(q, mineItems);
      if (q !== p) q.warp(Zakum.door);
    }
    yield say(
      `Well done. Each of you has a #b${name(p, Items.piece)}#k${papers ? ' and five return scrolls for your trouble with the documents' : ''}. Tell Adobis you are ready for the Breath of Lava.`,
    );
    p.warp(Zakum.door);
  };
}

function lira(p: Player): Script {
  return function* () {
    if (!held(p, Items.breath) && held(p, Items.piece)) {
      if (!exchange(p, [], [[Items.breath, 1]])) {
        yield say('Make room in your etc. inventory and I will give you the Breath of Lava.');
        return;
      }
      yield say(`You climbed the Breath of Lava! Take this #b${name(p, Items.breath)}#k to Adobis.`);
    } else if (!held(p, Items.piece))
      yield say(`Only those who carry a ${name(p, Items.piece)} may take the Breath of Lava.`);
    if (yield confirm('Shall I send you back to the Door to Zakum?')) p.warp(Zakum.door);
  };
}

function ali(p: Player): Script {
  return function* () {
    yield say('This is the Room of Tragedy, where failed missions end. I will see you out.');
    discard(p, mineItems);
    p.warp(Zakum.door);
  };
}

function amon(p: Player): Script {
  return function* () {
    if (p.c.map !== Zakum.altar) {
      if (yield confirm('Give up the climb and return to the Door to Zakum?')) p.warp(Zakum.door);
      return;
    }
    const awake = [...p.field.mobs.values()].some(
      (m) => m.spawn.MapleId >= 8800000 && m.spawn.MapleId <= 8800010,
    );
    if (awake) {
      if (
        yield confirm(
          'Zakum is awake! Break all eight arms before its body can be hurt. Flee to the Door to Zakum?',
        )
      )
        p.warp(Zakum.door);
      return;
    }
    const pick: number = yield choose(
      `This is Zakum's altar. Drop an #b${name(p, Items.eye)}#k on it and Zakum will rise. Only the brave should stay.`,
      ['How do I get an Eye of Fire?', 'Take me back to the Door to Zakum.'],
    );
    if (pick === 0)
      yield say(
        'Adobis at the Door to Zakum forges them for those who finish his three missions in the Dead Mine.',
      );
    else p.warp(Zakum.door);
  };
}

/** Scripts for the Zakum NPCs by their script key. */
export function zakum(p: Player, key: string): Script | undefined {
  switch (key) {
    case 'Zakum00':
      return adobis(p);
    case 'Zakum01':
      return aura(p);
    case 'Zakum02':
      return lira(p);
    case 'Zakum04':
      return ali(p);
    case 'Zakum06':
      return amon(p);
  }
}
