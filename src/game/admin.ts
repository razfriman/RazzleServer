import type { Reader } from '../protocol/packet.ts';
import { Writer } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';
import type { Player } from './player.ts';
import { award } from './combat.ts';
export function broadcast(p: Player, r: Reader) {
  if (!p.admin) return;
  const scope = r.u8(),
    type = r.u8(),
    text = r.string(180);
  if (!text || type > 2) return;
  const w = new Writer(Out.Notice).u8(type).string(text);
  if (scope === 0) p.announce(w);
  else if (scope === 1) for (const q of p.channel.online.values()) q.send(w);
  else if (scope === 2) p.field.broadcast(w);
}
export function command(p: Player, r: Reader) {
  if (!p.admin) return;
  const code = r.u8();
  if (code === 2) {
    const exp = r.i32();
    if (exp > 0 && exp <= 10000000) award(p, exp);
  } else if (code === 3) {
    const q = p.channel.online.get(r.string(12).toLowerCase());
    if (q && !q.instance && !p.instance && !p.inTransit) p.warp(q.c.map);
  }
}
export function audit(p: Player, r: Reader) {
  if (p.admin && p.ready('adminLog', 1000))
    console.info(JSON.stringify({ event: 'admin-client-log', actor: p.c.id, bytes: r.remaining }));
}
