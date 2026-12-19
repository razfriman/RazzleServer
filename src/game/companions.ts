import type { Player } from './player.ts';
import type { Skill } from './data.ts';
import type { Body } from '../protocol/character.ts';
import { type Point, Writer, type Reader } from '../protocol/packet.ts';
import { movement } from '../protocol/movement.ts';
import { In, Out } from '../protocol/opcodes.ts';
import { damageMob } from './combat.ts';
import { near } from './field.ts';
import { inventory } from './economy.ts';
import { find } from './inventory.ts';

type Summon = Body & {
  id: number;
  level: number;
  expires: number;
  hp: number;
  power: number;
  puppet: boolean;
};
interface Door {
  from: number;
  to: number;
  expires: number;
  origin: Point;
  town: Point;
}
export class Companions {
  private p: Player;
  private pet?: Body & { serial: string };
  private summon?: Summon;
  private door?: Door;
  constructor(p: Player) {
    this.p = p;
  }
  spawn(id: number, level: number, skill: Skill) {
    const p = this.p;
    if (this.summon) this.cancel(this.summon.id);
    const puppet = id === 3111002 || id === 3211002;
    this.summon = {
      ...p.body,
      id,
      level,
      expires: p.channel.now() + (skill.BuffTime ?? 30) * 1000,
      puppet,
      hp: puppet ? (skill.ParameterA ?? 1) : p.c.maxHp,
      power: skill.WeaponAttack ?? skill.MagicAttack ?? 0,
    };
    this.showSummon();
  }
  private showSummon(viewer?: Player) {
    const s = this.summon;
    if (!s) return;
    const w = new Writer(Out.SummonEnter)
      .i32(this.p.c.id)
      .i32(s.id)
      .u8(s.level)
      .point(s.position)
      .u8(s.stance)
      .i16(s.foothold)
      .bool(!s.puppet)
      .bool(!!viewer);
    if (viewer) viewer.send(w);
    else this.p.field.broadcast(w);
  }
  private showPet(viewer?: Player) {
    const pet = this.pet,
      p = this.p;
    if (!pet) return;
    const item = p.c.items.find((i) => i.serial === pet.serial);
    if (!item?.pet) return;
    const w = new Writer(Out.PetEnter)
      .i32(p.c.id)
      .bool(true)
      .i32(item.id)
      .string(item.pet.name)
      .i64(BigInt(pet.serial))
      .point(pet.position)
      .u8(pet.stance)
      .i16(pet.foothold)
      .zeros(16);
    if (viewer) viewer.send(w);
    else p.field.broadcast(w);
  }
  show(viewer?: Player) {
    if (!viewer) {
      if (this.summon) Object.assign(this.summon, this.p.body);
      if (this.pet) Object.assign(this.pet, this.p.body);
    }
    this.showSummon(viewer);
    this.showPet(viewer);
  }
  toggle(r: Reader) {
    const p = this.p,
      item = find(p.c, 5, r.i16());
    if (!item?.pet || !item.serial) return p.stats();
    const same = item.serial === this.pet?.serial;
    if (this.pet) this.removePet();
    if (!same) {
      this.pet = { ...p.body, serial: item.serial };
      this.showPet();
    }
    p.stats();
  }
  private removePet() {
    this.pet = undefined;
    this.p.field.broadcast(new Writer(Out.PetEnter).i32(this.p.c.id).bool(false).zeros(16));
  }
  petAction(op: number, r: Reader) {
    const body = this.pet,
      p = this.p;
    if (!body) return;
    const item = p.c.items.find((i) => i.serial === body.serial);
    if (!item?.pet) return this.removePet();
    if (op === In.PetMove) {
      const next = { ...body },
        path = movement(r, next);
      if (!near(next.position, p.body.position, 700)) return;
      this.pet = next;
      p.field.broadcast(new Writer(Out.PetMove).i32(p.c.id).bytes(path), p);
    } else if (op === In.PetChat && p.ready('petChat', 500)) {
      r.skip(3);
      p.field.broadcast(new Writer(Out.PetChat).i32(p.c.id).i16(0).string(r.string(100)));
    } else if (op === In.PetAction && p.ready('petAction', 5000)) {
      r.u8();
      const act = r.u8();
      const success = p.channel.random() < 0.5;
      if (success) {
        item.pet.closeness = Math.min(30000, item.pet.closeness + 1);
        item.pet.level = Math.min(30, 1 + Math.floor(Math.sqrt(item.pet.closeness / 10)));
        p.dirty = true;
      }
      p.field.broadcast(
        new Writer(Out.PetAction)
          .i32(p.c.id)
          .bool(act === 1)
          .u8(act)
          .bool(success)
          .zeros(16),
      );
    } else if (op === In.PetLoot) {
      if (r.remaining < 8) return;
      const drop = p.field.drops.get(r.data.readInt32LE(r.offset + 4));
      if (drop && !drop.item && near(drop.position, body.position, 100)) inventory(p, In.DropPickup, r);
    }
  }
  summonAction(op: number, r: Reader) {
    const p = this.p,
      s = this.summon;
    if (!s || s.id !== r.i32() || s.expires <= p.channel.now()) return;
    if (op === In.SummonMove && !s.puppet) {
      const next = { ...s },
        path = movement(r, next);
      if (!near(next.position, p.body.position, 850)) return;
      this.summon = next;
      p.field.broadcast(new Writer(Out.SummonMove).i32(p.c.id).i32(s.id).bytes(path).zeros(24), p);
    } else if (op === In.SummonAttack && !s.puppet && p.ready('summon', 900)) {
      const animation = r.u8(),
        mob = p.field.mobs.get(r.i32());
      if (!mob || !near(mob.position, s.position, 500)) return;
      r.skip(13);
      const amount = Math.min(r.u32(), Math.ceil((s.power * (p.c.level + 10)) / 10));
      r.skip(4);
      p.field.broadcast(
        new Writer(Out.SummonAttack)
          .i32(p.c.id)
          .i32(s.id)
          .u8(animation)
          .u8(1)
          .i32(mob.oid)
          .u8(6)
          .i32(amount)
          .zeros(24),
        p,
      );
      damageMob(p, mob, amount);
    } else if (op === In.SummonDamage && p.ready('summonDamage', 500)) {
      r.u8();
      const amount = r.i32(),
        mob = r.i32();
      if (
        amount <= 0 ||
        ![...p.field.mobs.values()].some(
          (m) => m.spawn.MapleId === mob && near(m.position, s.position, 500),
        )
      )
        return;
      s.hp -= amount;
      p.field.broadcast(
        new Writer(Out.SummonDamage).i32(p.c.id).i32(s.id).u8(255).i32(amount).i32(mob).u8(0).zeros(24),
      );
      if (s.hp <= 0) this.cancel(s.id);
    }
  }
  openDoor(seconds: number) {
    const p = this.p,
      to = p.field.info.ReturnMapId;
    if (to === undefined || p.instance || p.inTransit || p.c.map === to || p.field.info.IsScrollDisable)
      return false;
    const target = p.channel.field(to),
      portal = target?.info.Portals.find((x) => x.Label === 'sp');
    if (!target || !portal) return false;
    const town = { x: portal.Position?.X ?? 0, y: portal.Position?.Y ?? 0 };
    this.cancel(2311002);
    this.door = {
      from: p.c.map,
      to,
      expires: p.channel.now() + seconds * 1000,
      origin: p.body.position,
      town,
    };
    for (const field of [p.field, target]) {
      const packet = new Writer(Out.DoorEnterField)
        .bool(field === target)
        .i32(p.c.id)
        .point(field === target ? town : p.body.position);
      field.doors.set(p.c.id, packet);
      field.broadcast(packet);
    }
    return true;
  }
  useDoor(p: Player) {
    const d = this.door;
    if (!d || p.channel !== this.p.channel || p.instance || p.inTransit || p.channel.now() >= d.expires)
      return;
    if (p !== this.p && !p.social.party(p)?.members.has(this.p.c.id)) return;
    const town = p.c.map === d.to;
    if ((!town && p.c.map !== d.from) || !near(p.body.position, town ? d.town : d.origin, 300)) return;
    p.warp(town ? d.from : d.to);
  }
  cancel(id: number) {
    if (this.summon?.id === id) {
      this.p.field.broadcast(new Writer(Out.SummonLeaveField).i32(this.p.c.id).i32(id).u8(1).zeros(24));
      this.summon = undefined;
    }
    if (id === 2311002 && this.door) {
      for (const map of [this.door.from, this.door.to]) {
        const field = this.p.channel.fields.get(map);
        if (field?.doors.delete(this.p.c.id))
          field.broadcast(new Writer(Out.DoorLeaveField).u8(1).i32(this.p.c.id));
      }
      this.door = undefined;
    }
  }
  tick(now: number) {
    if (this.summon && this.summon.expires <= now) this.cancel(this.summon.id);
    if (this.door && this.door.expires <= now) this.cancel(2311002);
    if (this.pet && !this.p.c.items.some((i) => i.serial === this.pet?.serial)) this.removePet();
  }
  close() {
    if (this.summon) this.cancel(this.summon.id);
    this.cancel(2311002);
    if (this.pet) this.removePet();
  }
}
