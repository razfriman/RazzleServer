import { Writer, type Reader } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';
import { statBits } from '../protocol/character.ts';
import { find, remove } from './inventory.ts';
import type { Player } from './player.ts';
import { specialKind, worldMegaphones } from '../client/cashitems.ts';
const restricted = (p: Player, map: number) => !!((p.data.maps.get(map)?.FieldLimit ?? 0) & 0x40);
function rock(p: Player, code: number) {
  const w = new Writer(Out.TeleportRock).u8(code);
  if (code === 2 || code === 3) for (let i = 0; i < 5; i++) w.i32(p.c.rocks[i] ?? 999999999);
  p.send(w);
}
export function bookmark(p: Player, r: Reader) {
  const { rocks, map } = p.c;
  const action = r.u8();
  if (action === 0) {
    const index = rocks.indexOf(r.i32());
    if (index === -1) return rock(p, 8);
    rocks.splice(index, 1);
    rock(p, 2);
  } else if (action === 1) {
    if (rocks.length >= 5 || rocks.includes(map) || restricted(p, map)) return rock(p, 10);
    rocks.push(map);
    rock(p, 3);
  } else return;
  p.dirty = true;
}

export function special(p: Player, r: Reader) {
  const slot = r.i16(),
    id = r.i32(),
    { c, field } = p;
  const item = find(c, 5, slot);
  const kind = specialKind(id);
  if (!item || item.id !== id || !kind) return p.stats();
  if (kind === 'rock') {
    const mode = r.u8();
    let map: number | undefined;
    if (mode === 0) {
      map = r.i32();
      if (!c.rocks.includes(map)) return rock(p, 8);
    } else if (mode === 1) map = p.channel.online.get(r.string(12).toLowerCase())?.c.map;
    if (map === undefined) return rock(p, 6);
    if (p.inTransit || p.instance || (map >= 103000800 && map <= 103000805) || c.map === map)
      return rock(p, 9);
    if (restricted(p, c.map) || restricted(p, map) || !p.warp(map)) return rock(p, 8);
  } else if (kind === 'reset') {
    const keys = ['str', 'dex', 'int', 'luk'] as const;
    const add = r.i32(),
      subtract = r.i32();
    const a = keys.find((k) => statBits[k] === add),
      b = keys.find((k) => statBits[k] === subtract);
    if (!a || !b || a === b || c[b] <= 4 || c[a] >= 999) return p.stats();
    c[a]++;
    c[b]--;
    p.stats(a, b);
  } else if (kind === 'instant' && !p.data.items.get(id)?.Meso) {
    field.musicUntil = p.channel.now() + 30000;
    field.broadcast(new Writer(Out.JukeboxEffect).i32(id).string(c.name));
  } else if (kind === 'instant') {
    const amount = p.data.items.get(id)?.Meso;
    if (!amount || !p.money(amount)) return p.stats();
    p.send(new Writer(Out.Message).u8(5).i32(amount).i16(0));
  } else if (kind === 'weather') {
    // The end time first, so everyone told about the weather knows how long it lasts.
    field.weatherUntil = p.channel.now() + 30000;
    field.broadcast(new Writer(Out.WeatherEffect).bool(false).i32(id).string(r.string(150)));
  } else {
    const world = worldMegaphones.includes(id);
    const w = new Writer(Out.Notice).u8(world ? 3 : 2).string(c.name + ' : ' + r.string(150));
    if (world) p.announce(w.u8(p.channel.index).bool(!!r.u8()));
    else if (kind === 'channel') for (const q of p.channel.online.values()) q.send(w);
    else field.broadcast(w);
  }
  p.send(remove(c, item, 1));
  p.dirty = true;
}
