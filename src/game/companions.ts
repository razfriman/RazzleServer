import type { Player } from './player.ts';
import type { ItemInfo, Skill } from './data.ts';
import type { Line } from '../browser/messages.ts';
import type { Body } from '../protocol/character.ts';
import { type Point, Writer, Reader } from '../protocol/packet.ts';
import { movement } from '../protocol/movement.ts';
import { In, Out } from '../protocol/opcodes.ts';
import { damageMob } from './combat.ts';
import { near } from './field.ts';
import { inventory, takeDrop } from './economy.ts';
import { find, petSkills } from './inventory.ts';
import type { Drop } from './field.ts';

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
/** Closeness a pet needs for each level from 1 to 30. */
export const closeness = [
  0, 1, 3, 6, 14, 31, 60, 108, 181, 287, 434, 632, 891, 1224, 1642, 2161, 2793, 3557, 4467, 5542, 6801,
  8263, 9950, 11882, 14084, 16578, 19391, 22547, 26074, 30000,
];
export const petLevel = (n: number) => Math.max(1, closeness.filter((need) => need <= n).length);
/** Actions a browser sees, as indexes into these lists. */
export const petActs = ['stand0', 'move', 'jump', 'hang', 'rest0'] as const;
export const summonActs = ['stand', 'fly', 'attack1', 'summoned'] as const;

/** What a browser draws for a pet, summon or door. */
export interface CompanionView {
  kind: 0 | 1 | 2;
  x: number;
  y: number;
  act: number;
  left: boolean;
  template: number;
  name: string;
  /** A pet's hat, by item id. */
  hat?: number;
}
export class Companions {
  private p: Player;
  private pet?: Body & { serial: string };
  private summon?: Summon;
  private door?: Door;
  private petAct = 0;
  private petLeft = false;
  private idleSince = 0;
  private nextHunger = 0;
  private nextLoot = 0;
  private nextPotion = 0;
  private summonAct = 0;
  private summonLeft = false;
  private summonSince = 0;
  private nextSummonHit = 0;
  /** When the Beholder next heals (Aura) and buffs (Hex) its Dark Knight. */
  private nextAura = 0;
  private nextHex = 0;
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
    this.summonAct = 3;
    this.summonSince = p.channel.now();
    this.nextSummonHit = this.summonSince + 1200;
    this.nextAura = this.summonSince + this.beholderSkill(1320008).every;
    this.nextHex = this.summonSince + this.beholderSkill(1320009).every;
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
      if (item.pet.fullness <= 5) {
        p.notice(`${item.pet.name} is too hungry to come out. Feed it Pet Food first.`);
        return p.stats();
      }
      this.pet = { ...p.body, serial: item.serial };
      this.petAct = 0;
      this.idleSince = p.channel.now();
      this.nextHunger = p.channel.now() + 60000;
      this.showPet();
    }
    p.stats();
  }
  /** Draw the pet out walking again, as after it changes into another kind. */
  redrawPet() {
    if (!this.pet) return;
    this.p.field.broadcast(new Writer(Out.PetEnter).i32(this.p.c.id).bool(false).zeros(16));
    this.showPet();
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
        item.pet.level = petLevel(item.pet.closeness);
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
      if (drop && this.mayLoot(drop) && near(drop.position, body.position, 100))
        inventory(p, In.DropPickup, r);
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
    // The town end stands on the ground below the town's spawn point.
    const town = target.ground({ x: portal.Position?.X ?? 0, y: portal.Position?.Y ?? 0 });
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
      const at = field === target ? town : p.body.position;
      field.doorSpots.set(p.c.id, { x: at.x, y: at.y, town: field === target });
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
    // Each end leads out beside the other.
    p.warp(town ? d.from : d.to, town ? d.origin : d.town);
  }
  cancel(id: number) {
    if (this.summon?.id === id) {
      this.p.field.broadcast(new Writer(Out.SummonLeaveField).i32(this.p.c.id).i32(id).u8(1).zeros(24));
      this.summon = undefined;
    }
    if (id === 2311002 && this.door) {
      for (const map of [this.door.from, this.door.to]) {
        const field = this.p.channel.fields.get(map);
        field?.doorSpots.delete(this.p.c.id);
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
    if (this.pet && now >= this.nextHunger) this.hunger(now);
  }
  /** The skill of the summon that is out. */
  get summonId() {
    return this.summon?.id;
  }
  /** The bag item of the pet that is out. */
  get petSerial() {
    return this.pet?.serial;
  }
  private petItem() {
    const serial = this.pet?.serial;
    return serial ? this.p.c.items.find((i) => i.serial === serial) : undefined;
  }
  // Pets grow hungrier each minute out, by their own rate, and go back to
  // the bag when they are starving.
  private hunger(now: number) {
    const p = this.p,
      item = this.petItem();
    this.nextHunger = now + 60000;
    if (!item?.pet) return;
    const rate = p.data.items.get(item.id)?.PetHunger ?? 1;
    item.pet.fullness = Math.max(0, item.pet.fullness - rate);
    p.dirty = true;
    if (item.pet.fullness <= 5) {
      item.pet.fullness = 15;
      this.removePet();
      p.notice(`${item.pet.name} is starving and went back to your bag. Feed it Pet Food.`);
    } else if (item.pet.fullness <= 30 && item.pet.fullness + rate > 30)
      p.notice(`${item.pet.name} is getting hungry.`);
    p.stats();
  }
  /**
   * Feed the pet that is out. A hungry pet fills up and, half the time,
   * grows closer; a full one turns its nose up and may grow a little distant.
   */
  feed(food: ItemInfo) {
    const p = this.p,
      item = this.petItem();
    if (!item?.pet) {
      p.notice('Call a pet out first.');
      return false;
    }
    if (food.PetFoodFor && !food.PetFoodFor.includes(item.id)) {
      p.notice(`${item.pet.name} won't eat that.`);
      return false;
    }
    const pet = item.pet,
      fond = p.channel.random() < 0.5;
    if (pet.fullness < 100) {
      pet.fullness = Math.min(100, pet.fullness + (food.PetFood ?? 30));
      if (fond) this.grow(1);
      p.notice(`${pet.name} enjoyed the food.`);
    } else {
      if (fond) this.grow(-1);
      p.notice(`${pet.name} is already full.`);
    }
    p.dirty = true;
    p.stats();
    return true;
  }
  /** Change the pet's closeness, announcing a new level. */
  private grow(by: number) {
    const pet = this.petItem()?.pet;
    if (!pet) return;
    pet.closeness = Math.max(0, Math.min(30000, pet.closeness + by));
    const level = petLevel(pet.closeness);
    if (level > pet.level) this.p.notice(`${pet.name} grew to level ${level}!`);
    pet.level = level;
  }
  /**
   * Whether the pet may pick a drop up. As in v55, it takes items only with an
   * Item Pouch and mesos only with a Meso Magnet, and what players threw down
   * only with Magic Scales.
   */
  private mayLoot(d: Pick<Drop, 'item' | 'thrown'>, skills = petSkills(this.p.c, this.p.data)) {
    if (d.thrown && !skills.has('pickupOthers')) return false;
    return skills.has(d.item ? 'pickupItem' : 'pickupMeso');
  }
  /** The hat the pet out wears, when it fits that pet. */
  private hat() {
    const item = this.petItem(),
      hat = find(this.p.c, 1, -14);
    return item && hat && this.p.data.items.get(hat.id)?.PetsWorn?.includes(item.id)
      ? hat.id
      : undefined;
  }
  /**
   * The Auto HP and MP Potion Pouches: the pet gives its owner the first
   * potion in the bag that restores what has fallen under half.
   */
  private autoPotion(now: number, skills: Set<string>) {
    if (now < this.nextPotion) return;
    this.nextPotion = now + 1000;
    const p = this.p,
      { c } = p;
    for (const [skill, low, heals] of [
      ['consumeHP', c.hp < p.buffs.maxHp / 2, (r: ItemInfo) => r.CHealth || r.CHealthPercentage],
      ['consumeMP', c.mp < p.buffs.maxMp / 2, (r: ItemInfo) => r.CMana || r.CManaPercentage],
    ] as const) {
      if (!skills.has(skill) || !low || c.hp <= 0) continue;
      const potion = c.items
        .filter((i) => i.slot > 0 && Math.floor(i.id / 1000000) === 2)
        .sort((a, b) => a.slot - b.slot)
        .find((i) => {
          const r = p.data.items.get(i.id);
          return r && !r.PetFood && r.CMoveTo === undefined && heals(r);
        });
      if (potion)
        inventory(p, In.UseItem, new Reader(new Writer().i16(potion.slot).i32(potion.id).build()));
    }
  }
  /**
   * Move what follows a browser player: the pet trots after its owner along
   * the ground, a flying summon hovers behind and attacks what comes near,
   * and the pet picks up what it walks over.
   */
  follow(dt: number, lines: Line[]) {
    const p = this.p,
      now = p.channel.now();
    if (this.pet) this.walkPet(dt, lines, now);
    if (this.summon) this.flySummon(dt, now);
  }
  private walkPet(dt: number, lines: Line[], now: number) {
    const p = this.p,
      pet = this.pet!,
      o = p.body.position,
      ownerLeft = (p.body.stance & 1) === 1,
      climbing = [14, 16].includes(p.body.stance & ~1);
    const skills = petSkills(p.c, p.data);
    this.autoPotion(now, skills);
    let { x, y } = pet.position;
    // Too far behind, as after a portal or a fall, it catches up at once.
    if (Math.abs(o.x - x) > 520 || Math.abs(o.y - y) > 380) {
      x = o.x;
      y = o.y;
    }
    // With Wing Boots it runs to loot it may take near its owner.
    let goal: Drop | undefined;
    if (skills.has('sweepForDrop'))
      for (const d of p.field.drops.values())
        if (
          Math.abs(d.position.x - o.x) < 260 &&
          Math.abs(d.position.y - o.y) < 60 &&
          this.mayLoot(d, skills) &&
          (!goal || Math.abs(d.position.x - x) < Math.abs(goal.position.x - x))
        )
          goal = d;
    const tx = goal ? goal.position.x : o.x + (ownerLeft ? 52 : -52),
      dx = tx - x;
    let act = 0;
    if (climbing) {
      x = o.x + (ownerLeft ? 26 : -26);
      y = o.y - 10;
      act = 3;
    } else {
      if (Math.abs(dx) > 8) {
        const speed = Math.abs(dx) > 140 ? 260 : 165;
        x += Math.sign(dx) * Math.min(Math.abs(dx), speed * dt);
        this.petLeft = dx < 0;
        act = 1;
      } else this.petLeft = ownerLeft;
      // Stand on the ground nearest the owner's height below or level with it.
      let ground: number | undefined;
      for (const l of lines) {
        if (x < l.x || x > l.x2) continue;
        const gy = l.y + ((l.y2 - l.y) * (x - l.x)) / (l.x2 - l.x);
        if (gy < o.y - 70 || gy > o.y + 420) continue;
        if (ground === undefined || Math.abs(gy - o.y) < Math.abs(ground - o.y)) ground = gy;
      }
      if (ground === undefined) {
        y += Math.sign(o.y - y) * Math.min(Math.abs(o.y - y), 600 * dt);
        act = 2;
      } else if (ground > y + 2) {
        y = Math.min(ground, y + 600 * dt);
        act = 2;
      } else y = ground;
    }
    if (act) this.idleSince = now;
    if (act === 0 && now - this.idleSince > 8000) act = 4;
    pet.position = { x: Math.round(x), y: Math.round(y) };
    pet.stance = this.petLeft ? 1 : 0;
    this.petAct = act;
    if (now >= this.nextLoot) {
      this.nextLoot = now + 150;
      // The Binocular lets it reach three times as far.
      const reach = skills.has('longRange') ? 150 : 50;
      for (const d of p.field.drops.values())
        if (
          this.mayLoot(d, skills) &&
          Math.abs(d.position.x - pet.position.x) < reach &&
          Math.abs(d.position.y - pet.position.y) < 45 &&
          takeDrop(p, d)
        )
          break;
    }
  }
  private flySummon(dt: number, now: number) {
    const p = this.p,
      s = this.summon!,
      o = p.body.position;
    let act = now - this.summonSince < 600 ? this.summonAct : 0;
    if (!s.puppet) {
      const ownerLeft = (p.body.stance & 1) === 1;
      const tx = o.x + (ownerLeft ? 55 : -55),
        ty = o.y - 55 + Math.sin(now / 380) * 6;
      const dx = tx - s.position.x,
        dy = ty - s.position.y,
        far = Math.hypot(dx, dy);
      if (far > 700) s.position = { x: Math.round(tx), y: Math.round(ty) };
      else if (far > 4) {
        const k = Math.min(1, ((far > 160 ? 420 : 230) * dt) / far);
        s.position = { x: Math.round(s.position.x + dx * k), y: Math.round(s.position.y + dy * k) };
        if (Math.abs(dx) > 4) this.summonLeft = dx < 0;
        if (!act) act = 1;
      }
      if (s.id === 1321007) this.behold(now);
      // Attack the nearest monster in reach every so often.
      else if (now >= this.nextSummonHit) {
        let target: (typeof p.field.mobs extends Map<number, infer M> ? M : never) | undefined,
          best = 380;
        for (const m of p.field.mobs.values()) {
          const d = Math.hypot(m.position.x - s.position.x, m.position.y - s.position.y);
          if (m.hp > 0 && d < best) {
            best = d;
            target = m;
          }
        }
        this.nextSummonHit = now + (target ? 1500 : 300);
        if (target) {
          this.summonLeft = target.position.x < s.position.x;
          this.summonAct = act = 2;
          this.summonSince = now;
          const top = (s.power * (p.c.level + 10)) / 10;
          const amount = Math.max(1, Math.ceil(top * (0.85 + 0.15 * p.channel.random())));
          const at = { ...target.position };
          damageMob(p, target, amount);
          p.summonHit?.(at, amount, s.id);
        }
      }
    }
    s.stance = this.summonLeft ? 1 : 0;
    if (act !== 2 && act !== 3) this.summonAct = act;
  }
  /** One of the Beholder's skills at the Dark Knight's level, and how often it works. */
  private beholderSkill(id: number) {
    const level = this.p.c.skills[id] ?? 0;
    const skill = level ? this.p.data.skills.get(id)?.[level] : undefined;
    return { level, skill, every: (skill?.ParameterA ?? 10) * 1000 };
  }
  /**
   * The Beholder never attacks. Its Aura heals the Dark Knight every few
   * seconds and its Hex renews a defence buff, each by its own skill.
   */
  private behold(now: number) {
    const p = this.p;
    if (!p.c.hp) return;
    if (now >= this.nextAura) {
      const aura = this.beholderSkill(1320008);
      this.nextAura = now + aura.every;
      if (aura.skill?.Hp) {
        p.c.hp = Math.min(p.buffs.maxHp, p.c.hp + aura.skill.Hp);
        p.stats('hp');
        this.summonAct = 2;
        this.summonSince = now;
      }
    }
    if (now >= this.nextHex) {
      const hex = this.beholderSkill(1320009);
      this.nextHex = now + hex.every;
      if (hex.level && p.buffs.cast(1320009, hex.level)) {
        this.summonAct = 2;
        this.summonSince = now;
      }
    }
  }
  /** The pet and summon as a browser draws them. */
  views(): CompanionView[] {
    const out: CompanionView[] = [];
    const item = this.petItem();
    if (this.pet && item?.pet)
      out.push({
        kind: 0,
        ...this.pet.position,
        act: this.petAct,
        left: this.petLeft,
        template: item.id,
        name: item.pet.name,
        ...(this.hat() && { hat: this.hat() }),
      });
    const s = this.summon;
    if (s)
      out.push({
        kind: 1,
        ...s.position,
        act:
          this.p.channel.now() - this.summonSince < 600 ? this.summonAct : this.summonAct === 1 ? 1 : 0,
        left: this.summonLeft,
        template: s.id,
        name: '',
      });
    return out;
  }
  /** Use a door this player stands beside, when they may. */
  enterDoor() {
    const p = this.p;
    for (const [owner, at] of p.field.doorSpots)
      if (Math.abs(at.x - p.body.position.x) < 60 && Math.abs(at.y - p.body.position.y) < 70) {
        const caster = p.social.online.get(owner);
        if (!caster) return false;
        const map = p.c.map;
        caster.companions.useDoor(p);
        if (p.c.map === map) p.notice("This door is only for its caster's party.");
        return true;
      }
    return false;
  }
  close() {
    if (this.summon) this.cancel(this.summon.id);
    this.cancel(2311002);
    if (this.pet) this.removePet();
  }
}
