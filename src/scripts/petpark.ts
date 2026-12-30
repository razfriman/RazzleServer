import { point } from '../game/data.ts';
import { near } from '../game/field.ts';
import { remove } from '../game/inventory.ts';
import type { Player } from '../game/player.ts';
import { held } from '../game/questbook.ts';
import { confirm, say, type Script } from './dialogue.ts';

const courses = [
  { map: 100000202, start: 1012006, finish: 1012007, letter: 4031035, reward: 5, seconds: 15 },
  { map: 220000006, start: 2040032, finish: 2040033, letter: 4031128, reward: 4, seconds: 10 },
];
const note = 4031921;
const instructorTest = 4646;

/** The question marks are a one-time quest objective. The trainers at
 * each end also offer a repeatable uphill letter delivery with a pet. */
export function petPark(p: Player, id: number): Script | undefined {
  const search = id === 9102100 || id === 9102101;
  const course = courses.find(
    (c) => c.start === id || c.finish === id || (search && c.map === 100000202),
  );
  if (!course) return;
  const nearby = () =>
    p.c.hp > 0 &&
    p.c.map === course.map &&
    [...p.field.npcs.values()].some(
      (n) => n.MapleId === id && near(p.body.position, point(n.Position), 160),
    );
  const leader = () => p.c.items.find((i) => i.uid === p.companions.petUid && i.slot > 0);
  return function* () {
    if (!nearby()) return void (yield say('Come a little closer.'));
    const pet = leader();
    if (!pet?.pet) return void (yield say('Call your pet out before training.'));
    if (search) {
      if (p.c.quests[instructorTest] === undefined)
        return void (yield say('Ask Trainer Bartos about the Pet Instructor Test.'));
      if (held(p.c, note))
        return void (yield say('You already found the note. Return to Trainer Bartos.'));
      if (id === 9102101)
        return void (yield say('Nothing here. Look higher up the course, near Trainer Frod.'));
      if (!p.give(note, 1)) return void (yield say('Free a slot in your Etc inventory first.'));
      return void (yield say('Your pet found the hidden note! Bring it back to Trainer Bartos.'));
    }
    const gain = Math.min(30000 - pet.pet.closeness, course.reward);
    if (gain <= 0) return void (yield say('Your lead pet has already reached maximum closeness.'));
    const letter = () => p.c.items.find((i) => i.id === course.letter && i.slot > 0);
    if (id === course.start) {
      const already = letter();
      if (already && p.companions.course?.letter === already.uid)
        return void (yield say(
          'Take my letter to #p' + course.finish + '# at the top with the same lead pet.',
        ));
      if (
        !(yield confirm(
          `Deliver my letter to #p${course.finish}# at the top with ${pet.pet.name} to earn up to ${course.reward} closeness? Stay on this map and keep the same pet in front.`,
        ))
      )
        return;
      if (!nearby() || leader()?.uid !== pet.uid)
        return void (yield say('Return with the same lead pet to start.'));
      // A disconnected player can reuse the old letter. Possession by itself
      // never proves that a run has started.
      if (!letter() && !p.give(course.letter, 1))
        return void (yield say('Free a slot in your Etc inventory first.'));
      p.companions.startCourse(letter()!.uid);
      return void (yield say('Off you go! Find #p' + course.finish + '# at the top.'));
    }
    const item = letter(),
      run = p.companions.course;
    if (!item || run?.letter !== item.uid || run.map !== course.map)
      return void (yield say(
        'Start with #p' +
          course.start +
          '# at the bottom and bring the letter here with the same lead pet.',
      ));
    const elapsed = p.channel.now() - run.started;
    if (elapsed < course.seconds * 1000)
      return void (yield say(
        'Let your pet catch up. Try again in ' +
          Math.ceil(course.seconds - elapsed / 1000) +
          ' seconds.',
      ));
    remove(p.c, item, 1);
    p.companions.finishCourse(gain);
    yield say('Delivery complete! ' + pet.pet.name + ' gained ' + gain + ' closeness.');
  };
}
