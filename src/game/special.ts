import type { Item } from './character.ts';
import { remove } from './inventory.ts';
import type { Player } from './player.ts';
import type { RockResult, Signal } from './signals.ts';
import { specialKind, worldMegaphones } from '../client/cashitems.ts';

const restricted = (p: Player, map: number) => !!((p.data.maps.get(map)?.FieldLimit ?? 0) & 0x40);
const rock = (p: Player, result: RockResult) => p.send({ type: 'rock', result });
/** Save this map on the Teleport Rock. */
export function saveMap(p: Player) {
  const { rocks, map } = p.c;
  if (rocks.length >= 5 || rocks.includes(map) || restricted(p, map)) return rock(p, 'unsaved');
  rocks.push(map);
  p.dirty = true;
  rock(p, 'changed');
}
export function forgetMap(p: Player, map: number) {
  const index = p.c.rocks.indexOf(map);
  if (index === -1) return rock(p, 'unreachable');
  p.c.rocks.splice(index, 1);
  p.dirty = true;
  rock(p, 'changed');
}

type Ability = 'str' | 'dex' | 'int' | 'luk';
/** What a cash item needs to be told: where to, who, which stats or what to say. */
export interface SpecialUse {
  map?: number;
  name?: string;
  add?: Ability;
  subtract?: Ability;
  text?: string;
  whisper?: boolean;
}
/** Use up one of a cash item that takes a message, a destination or a choice. */
export function special(p: Player, item: Item, use: SpecialUse) {
  const { c, field } = p;
  const kind = specialKind(item.id);
  if (!kind) return p.stats();
  const { text = '' } = use;
  const ref = p.data.items.get(item.id);
  if (kind === 'rock') {
    if (use.map !== undefined && !c.rocks.includes(use.map)) return rock(p, 'unreachable');
    const map = use.map ?? p.channel.online.get((use.name ?? '').toLowerCase())?.c.map;
    if (map === undefined) return rock(p, 'offline');
    if (p.inTransit || p.instance || (map >= 103000800 && map <= 103000805) || c.map === map)
      return rock(p, 'forbidden');
    if (restricted(p, c.map) || restricted(p, map) || !p.warp(map)) return rock(p, 'unreachable');
  } else if (kind === 'reset') {
    const { add, subtract } = use;
    if (!add || !subtract || add === subtract || c[subtract] <= 4 || c[add] >= 999) return p.stats();
    c[add]++;
    c[subtract]--;
  } else if (kind === 'instant' && ref?.Meso) {
    if (!p.money(ref.Meso)) return p.stats();
  } else if (kind === 'instant') {
    field.musicUntil = p.channel.now() + 30000;
    field.broadcast({ type: 'jukebox', item: item.id, name: c.name });
  } else if (kind === 'weather') {
    // The end time first, so everyone told about the weather knows how long it lasts.
    field.weatherUntil = p.channel.now() + 30000;
    field.broadcast({ type: 'weather', item: item.id, text });
  } else {
    const world = worldMegaphones.includes(item.id);
    const signal: Signal = {
      type: 'megaphone',
      text: c.name + ' : ' + text,
      ...(world && { world: { channel: p.channel.index + 1, whisper: !!use.whisper } }),
    };
    if (world) p.announce(signal);
    else if (kind === 'channel') for (const q of p.channel.online.values()) q.send(signal);
    else field.broadcast(signal);
  }
  remove(c, item, 1);
  p.dirty = true;
  p.stats();
}
