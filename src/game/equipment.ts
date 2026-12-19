import { randomUUID } from 'node:crypto';
import { Writer, type Reader } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';
import { itemData, appearance } from '../protocol/character.ts';
import { tab, type Item } from './character.ts';
import type { Bonus, Data } from './data.ts';
import { find, remove } from './inventory.ts';
import type { Player } from './player.ts';

export function rollEquipment(p: Player, id: number): Item | undefined {
  if (tab(id) !== 1) return;
  const ref = p.data.items.get(id)!;
  const bonus: Item['bonus'] = {};
  for (const k of ['WeaponAttack', 'MagicAttack', 'WeaponDefense', 'MagicDefense'] as const)
    if (ref[k]) bonus[k] = Math.floor(p.channel.random() * 3) - 1;
  return { id, uid: randomUUID(), quantity: 1, slot: 0, slots: ref.UpgradesAvailable ?? 0, bonus };
}
export function equipped(p: Player, key: Bonus) {
  let total = 0;
  for (const i of p.c.items)
    if (i.slot < 0) total += (p.data.items.get(i.id)?.[key] ?? 0) + (i.bonus?.[key] ?? 0);
  return total;
}
// The cache retains English type names but omits success and curse rates.
// Keep the server's balancing rules separate from inventory mutation.
const attributes: Record<string, Bonus> = {
  DEX: 'Dexterity',
  LUK: 'Luck',
  INT: 'Intelligence',
  STR: 'Strength',
  HP: 'Health',
  MP: 'Mana',
  Jump: 'Jump',
  Speed: 'Speed',
};
export function scrollRule(data: Data, id: number) {
  if (Math.trunc(id / 10000) !== 204 || !data.items.has(id)) return;
  const kind = Math.floor(id / 100) % 100;
  const title = data.names.Items[id] ?? data.names.Items[id - (id % 100)] ?? '';
  if (!title || kind === 80) return;
  const stat: Bonus =
    attributes[title.split(' ').at(-1)!] ??
    (/magic def/i.test(title)
      ? 'MagicDefense'
      : /magic att/i.test(title)
        ? 'MagicAttack'
        : /att/i.test(title)
          ? 'WeaponAttack'
          : 'WeaponDefense');
  const index = id % 100;
  const curseStarts = kind === 10 ? 26 : kind === 7 ? 12 : [0, 5, 8].includes(kind) ? 8 : 4;
  const cursed = index >= curseStarts;
  const grade = cursed ? 1 + ((index - curseStarts) % 2) : index % 3;
  const chance = cursed ? (grade === 1 ? 70 : 30) : [100, 60, 10][grade]!;
  const increase = (
    stat === 'Health' || stat === 'Mana'
      ? [5, 10, 30]
      : stat.endsWith('Defense')
        ? [1, 2, 5]
        : stat === 'WeaponAttack' && kind === 8
          ? [1, 2, 3]
          : [1, 2, 3]
  )[grade]!;
  return { kind: 100 + kind, stat, chance, increase, cursed };
}
export function scroll(p: Player, r: Reader) {
  const paper = find(p.c, 2, r.i16()),
    gear = find(p.c, 1, r.i16());
  const rule = paper && scrollRule(p.data, paper.id);
  if (!gear || !paper || !rule || Math.floor(gear.id / 10000) !== rule.kind || gear.serial)
    return p.stats();
  const slots = gear.slots ?? p.data.items.get(gear.id)?.UpgradesAvailable ?? 0;
  if (!slots) return p.stats();
  const success = p.channel.random() * 100 < rule.chance;
  const destroyed = !success && rule.cursed && p.channel.random() < 0.5;
  const changes = [remove(p.c, paper, 1)];
  if (destroyed) changes.push(remove(p.c, gear, 1));
  else {
    gear.uid ??= randomUUID();
    gear.slots = slots - 1;
    if (success) {
      const bonus = (gear.bonus ??= {});
      gear.successes = (gear.successes ?? 0) + 1;
      bonus[rule.stat] = (bonus[rule.stat] ?? 0) + rule.increase;
    }
    changes.push(
      itemData(new Writer(Out.InventoryOperation).u8(1).u8(1).u8(0).u8(1).i16(gear.slot), gear, p.data),
    );
  }
  p.dirty = true;
  for (const packet of changes) p.send(packet);
  if (gear.slot < 0)
    p.field.broadcast(
      appearance(new Writer(Out.RemotePlayerChangeEquips).i32(p.c.id).bool(true), p.c).zeros(3),
      p,
    );
  p.send(new Writer(Out.Message).u8(6).u8(2));
  p.notice(
    destroyed ? 'The curse destroyed the item.' : success ? 'Upgrade successful!' : 'The scroll failed.',
  );
}
const bags = new Map<number, number[]>([
  [2100000, [100100, 100101, 130101]],
  [2100001, [210100, 1110100]],
  [2100002, [1210100, 1210101]],
]);
export function sack(p: Player, r: Reader) {
  const item = find(p.c, 2, r.i16()),
    id = r.i32(),
    mobs = bags.get(id);
  if (!item || item.id !== id || !mobs || p.field.info.IsTown || p.instance || !p.ready('sack', 5000))
    return p.stats();
  if (!p.field.summon(mobs[0]!, p.body.position, p.body.foothold)) return p.stats();
  p.send(remove(p.c, item, 1));
  p.dirty = true;
  for (const mob of mobs.slice(1)) p.field.summon(mob, p.body.position, p.body.foothold);
}
