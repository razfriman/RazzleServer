import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Runtime } from '../src/server/runtime.ts';
import { player } from './web.ts';

test(
  'browser pets follow, loot, eat and starve; summons attack; Mystic Doors lead to town',
  { timeout: 30000 },
  async (t) => {
    const runtime = await new Runtime(
      settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
    ).start();
    const host = await startBrowser(runtime, 0);
    t.after(async () => {
      ada.ws.close();
      await host.close();
      await runtime.close();
    });
    const first = await player(host.port, 'Adalyn', true);
    first.ws.close();
    await once(first.ws, 'close');
    assert(runtime.store.configureAccount('Adalyn', 0, true));
    const ada = await player(host.port, 'Adalyn', false, 60000);
    const me = () => runtime.channels[0]!.online.get('adalyn')!;
    const at = (id: number) => me().c.items.findIndex((i) => i.id === id && i.slot > 0);
    const count = (id: number) =>
      me()
        .c.items.filter((i) => i.id === id && i.slot > 0)
        .reduce((n, i) => n + i.quantity, 0);
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const until = async (ok: () => boolean, tries = 100) => {
      for (let i = 0; i < tries && !ok(); i++) await wait(50);
      assert(ok());
    };
    const admin = async (op: 'item' | 'warp' | 'spawn', id: number, value = 1) => {
      ada.send({ type: 'admin', op, id, value });
      if (op === 'warp') await ada.read('field', (f) => f.id === id);
      else await ada.read('notice', (n) => /^(Gave|Spawned)/.test(n.text));
    };

    // Train in a field next to Henesys, where doors work.
    await admin('warp', 100010000);
    await admin('item', 5000001);
    const stats = await ada.read('stats', (s) => s.items.some((i) => i.id === 5000001));
    const puppy = stats.items.find((i) => i.id === 5000001)!;
    assert(puppy.usable);
    assert.deepEqual(puppy.pet, {
      name: 'Brown Puppy',
      level: 1,
      closeness: 0,
      fullness: 100,
      out: false,
    });

    // Called out, the puppy joins the snapshot beside its owner.
    ada.send({ type: 'item', index: at(5000001) });
    const seen = await ada.read('frame', (f) => f.companions.some((c) => c.kind === 'pet'));
    const pet = seen.companions.find((c) => c.kind === 'pet')!;
    assert.equal(pet.name, 'Brown Puppy');
    assert.equal(pet.template, 5000001);
    const owner = me().body.position;
    assert(Math.abs(pet.x - owner.x) < 120 && Math.abs(pet.y - owner.y) < 120);
    assert.equal(me().companions.petSerial, me().c.items.find((i) => i.id === 5000001)!.serial);

    // Walking away, the puppy trots after and catches up when its owner stops.
    ada.send({ type: 'walk', dir: 1 });
    await ada.read('frame', (f) => f.companions.some((c) => c.kind === 'pet' && c.act === 'move'));
    await wait(600);
    ada.send({ type: 'walk', dir: 0 });
    const caught = await ada.read('frame', (f) => {
      const pet = f.companions.find((c) => c.kind === 'pet'),
        owner = f.players.find((q) => q.id === me().c.id);
      return !!pet && !!owner && Math.abs(pet.x - owner.x) < 60 && pet.act !== 'move';
    });
    assert(caught.companions.some((c) => c.kind === 'pet'));

    // As in v55 it picks up nothing on its own: items need an Item Pouch and
    // mesos a Meso Magnet, each worn in its own pet slot.
    const field = me().field;
    const potions = count(2000000);
    const now = me().companions.views()[0]!;
    const spot = { x: now.x, y: now.y - 5 };
    assert(field.drop(me().c.id, 0, spot, 2000000, 3));
    assert(field.drop(me().c.id, 0, spot, 0, 500));
    await wait(500);
    assert.equal(count(2000000), potions);
    const wear = async (id: number, slot: number) => {
      await admin('item', id);
      await until(() => at(id) >= 0);
      ada.send({ type: 'item', index: at(id) });
      await until(() => me().c.items.some((i) => i.id === id && i.slot === slot));
    };
    await wear(1812001, -22);
    await until(() => count(2000000) === potions + 3);
    await wait(400);
    assert([...field.drops.values()].some((d) => !d.item && d.amount === 500));
    const meso = me().c.meso;
    await wear(1812000, -21);
    await until(() => me().c.meso === meso + 500);
    // What a player throws down it leaves alone.
    assert(field.drop(0, me().c.id, spot, 2000000, 2, undefined, undefined, true));
    await wait(500);
    assert.equal(count(2000000), potions + 3);

    // A hat it fits sits on it for everyone to see; one it doesn't won't go on.
    await wear(1802000, -14);
    await ada.read('frame', (f) => f.companions.some((c) => c.kind === 'pet' && c.hat === 1802000));
    // The Auto HP Potion Pouch has it hand over a potion when HP falls under half.
    await wear(1812002, -23);
    me().c.hp = 10;
    await until(() => me().c.hp > 10);
    assert.equal(count(2000000), potions + 2);

    // Each minute out it grows hungrier, and a starving pet goes back to the bag.
    const companions = me().companions;
    const item = () => me().c.items.find((i) => i.id === 5000001)!;
    companions.tick(me().channel.now() + 61_000);
    assert.equal(item().pet!.fullness, 97);
    item().pet!.fullness = 7;
    companions.tick(me().channel.now() + 122_000);
    await ada.read('notice', (n) => n.text.includes('is starving'));
    assert.equal(companions.petSerial, undefined);
    assert.equal(item().pet!.fullness, 15);

    // Pet Food fills it up, and sometimes brings it closer.
    ada.send({ type: 'item', index: at(5000001) });
    await until(() => companions.petSerial !== undefined);
    await admin('item', 2120000, 2);
    ada.send({ type: 'item', index: at(2120000) });
    await ada.read('notice', (n) => n.text === 'Brown Puppy enjoyed the food.');
    assert.equal(item().pet!.fullness, 45);
    assert.equal(count(2120000), 1);

    // Called again, it goes back to the bag.
    ada.send({ type: 'item', index: at(5000001) });
    await until(() => companions.petSerial === undefined);

    // A Silver Hawk hovers near its owner and strikes nearby monsters.
    await admin('spawn', 100100, 3);
    const hawk = me().data.skills.get(3111005)![1]!;
    companions.spawn(3111005, 1, hawk);
    const struck = await ada.read('summonHit');
    assert.equal(struck.skill, 3111005);
    assert(struck.damage > 0);
    const summon = (
      await ada.read('frame', (f) => f.companions.some((c) => c.kind === 'summon'))
    ).companions.find((c) => c.kind === 'summon')!;
    assert.equal(summon.template, 3111005);

    // A Mystic Door opens here and in town; stepping in goes to town and back.
    assert(companions.openDoor(30));
    const door = (
      await ada.read('frame', (f) => f.companions.some((c) => c.kind === 'door'))
    ).companions.find((c) => c.kind === 'door')!;
    assert.equal(door.act, 'field');
    ada.send({ type: 'action', key: 'portal' });
    await ada.read('field', (f) => f.id === 100000000);
    const town = (
      await ada.read('frame', (f) => f.companions.some((c) => c.kind === 'door'))
    ).companions.find((c) => c.kind === 'door')!;
    assert.equal(town.act, 'town');
    ada.send({ type: 'action', key: 'portal' });
    await ada.read('field', (f) => f.id === 100010000);
  },
);
