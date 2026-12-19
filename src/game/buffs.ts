import { Writer } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';
import type { ItemInfo } from './data.ts';
import type { Player } from './player.ts';

interface Effect {
  source: number;
  expires: number;
  value: number;
}
type Bonuses = Record<number, number | undefined>;
export class Buffs {
  private effects = new Map<number, Effect>();
  private player: Player;
  constructor(player: Player) {
    this.player = player;
  }
  value(bit: number) {
    return this.effects.get(bit)?.value ?? 0;
  }
  private apply(source: number, duration: number, values: Bonuses) {
    const list = Object.entries(values).filter(([, value]) => value);
    if (!list.length) return false;
    const bits = list.reduce((mask, [key]) => mask | Number(key), 0);
    const w = new Writer(Out.SkillsGiveBuff).u32(bits);
    const expires = Date.now() + duration;
    for (const [key, value] of list) {
      this.effects.set(Number(key), { source, value: value!, expires });
      w.i16(value!)
        .i32(source)
        .i16(Math.floor(duration / 100));
    }
    this.player.send(w.i16(0).zeros(8));
    const visible = bits & 0x480;
    if (visible) {
      const remote = new Writer(Out.RemotePlayerSkillBuff).i32(this.player.c.id).u32(visible);
      if (visible & 128) remote.u8(this.value(128) & 255);
      this.player.field.broadcast(remote.i16(0), this.player);
    }
    return true;
  }
  consume(info: ItemInfo) {
    return (
      !!info.CBuffTime &&
      this.apply(-info.MapleId, info.CBuffTime, {
        1: info.CWeaponAttack,
        2: info.CWeaponDefense,
        4: info.CMagicAttack,
        16: info.CAccuracy,
        32: info.CAvoidability,
        128: info.CSpeed,
      })
    );
  }
  cast(id: number, level: number) {
    const p = this.player,
      c = p.c,
      s = p.data.skills.get(id)?.[level];
    if (
      !s?.BuffTime ||
      !level ||
      c.skills[id] !== level ||
      c.mp < (s.CostMp ?? 0) ||
      !p.ready('buff', 300)
    )
      return p.stats();
    if (
      !this.apply(id, s.BuffTime * 1000, {
        1: s.WeaponAttack,
        2: s.WeaponDefense,
        4: s.MagicAttack,
        8: s.MagicDefense,
        256: s.Jump,
        16: s.Accuracy,
        32: s.Avoidability,
        128: s.Speed,
        512: id === 2001002 ? s.ParameterA : 0,
        1024: id === 4001003 ? level : 0,
      })
    )
      return p.stats();
    c.mp -= s.CostMp ?? 0;
    p.stats('mp');
  }
  private remove(predicate: (effect: Effect) => boolean) {
    let mask = 0;
    for (const [bit, effect] of this.effects) {
      if (predicate(effect)) {
        mask |= bit;
        this.effects.delete(bit);
      }
    }
    if (!mask) return;
    this.player.send(new Writer(Out.SkillsGiveDebuff).u32(mask));
    if (mask & 0x480)
      this.player.field.broadcast(
        new Writer(Out.RemotePlayerSkillDebuff).i32(this.player.c.id).u32(mask & 0x480),
        this.player,
      );
  }
  clear() {
    this.remove(() => true);
  }
  cancel(source: number) {
    this.remove((e) => e.source === source);
  }
  tick(now: number) {
    if (this.effects.size) this.remove((e) => e.expires <= now);
  }
}
