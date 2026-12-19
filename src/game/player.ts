import type { Outgoing } from '../protocol/transport.ts';
import type { Config } from '../config.ts';
import type { Store } from '../server/store.ts';
import { Reader, Writer } from '../protocol/packet.ts';
import { In, Out } from '../protocol/opcodes.ts';
import { enter, permanent, statBits, update, type Body, type Stat } from '../protocol/character.ts';
import { movement } from '../protocol/movement.ts';
import { Dialogue, type Context } from '../scripts/dialogue.ts';
import { resolveScript } from '../scripts/npcs.ts';
import { maxMeso, type Character, type Storage } from './character.ts';
import { point, type Offer } from './data.ts';
import { near, type Channel, type Field } from './field.ts';
import { grant } from './inventory.ts';
import { inventory, openShop, openVault, storage, trade } from './economy.ts';
import type { Merchant } from './merchant.ts';
import { interact, type Trade } from './trade.ts';
import { bookmark, special } from './special.ts';
import { canLearn, advance } from './jobs.ts';
import { Buffs } from './buffs.ts';
import { attack, takeDamage } from './combat.ts';

interface Dependencies {
  config: Config;
  channel: Channel;
  store: Store;
  character: Character;
  admin: boolean;
  send: (packet: Outgoing) => void;
  announce?: (packet: Writer) => void;
  lookup: (name: string) => Player | undefined;
}
export class Player {
  readonly buffs = new Buffs(this);
  readonly c: Character;
  readonly config: Config;
  readonly channel: Channel;
  readonly vault: Storage;
  readonly send: Dependencies['send'];
  readonly announce: (packet: Writer) => void;
  readonly admin: boolean;
  private readonly store: Store;
  private readonly lookup: Dependencies['lookup'];
  private readonly cooldown = new Map<string, number>();
  private dialogue?: Dialogue;
  private sequence = 0;
  field: Field;
  body: Body = { position: { x: 0, y: 0 }, stance: 2, foothold: 0 };
  dirty = false;
  vaultDirty = false;
  merchant?: Merchant;
  trade?: Trade;
  get busy() {
    return !!(this.merchant || this.trade || this.dialogue || this.shop || this.storageFee);
  }
  commitTrade(a: Character, b: Character) {
    this.store.saveTrade(a, b);
  }
  shop?: Offer[];
  storageFee?: number;

  constructor(d: Dependencies) {
    this.c = d.character;
    this.channel = d.channel;
    this.config = d.config;
    this.store = d.store;
    this.announce = d.announce ?? ((w) => this.field.broadcast(w));
    this.lookup = d.lookup;
    this.send = d.send;
    this.admin = d.admin;
    this.vault = d.store.vault(this.c);
    const f = d.channel.field(this.c.map);
    if (!f) throw Error('Missing saved map');
    this.field = f;
  }
  get data() {
    return this.channel.data;
  }
  join() {
    this.channel.online.set(this.c.name.toLowerCase(), this);
    this.warp(this.c.map, this.c.portal, true);
    const ticker = this.channel.world.TickerMessage;
    if (ticker) this.send(new Writer(Out.Notice).u8(4).bool(true).string(ticker));
    this.notice(
      'Welcome to ' +
        this.channel.world.Name +
        '. Type ' +
        this.config.CommandIndicator +
        'help for commands.',
    );
  }
  leave() {
    this.closeInteraction();
    this.channel.online.delete(this.c.name.toLowerCase());
    this.field.leave(this);
    this.flush();
  }
  flush() {
    if (this.dirty) this.store.save(this.c, this.vaultDirty ? this.vault : undefined);
    this.dirty = this.vaultDirty = false;
  }
  ready(key: string, ms: number) {
    const now = Date.now();
    if (now < (this.cooldown.get(key) ?? 0)) return false;
    this.cooldown.set(key, now + ms);
    return true;
  }
  stats(...fields: Stat[]) {
    if (fields.length) this.dirty = true;
    this.send(update(this.c, ...fields));
  }
  notice(text: string) {
    this.send(new Writer(Out.Notice).u8(5).string(text));
  }
  money(n: number) {
    if (!Number.isSafeInteger(n) || this.c.meso + n < 0 || this.c.meso + n > maxMeso) return false;
    this.c.meso += n;
    this.stats('meso');
    return true;
  }
  give(id: number, n: number) {
    const changes = grant(this.c, this.data, id, n);
    if (!changes) return false;
    for (const change of changes) this.send(change);
    this.dirty = true;
    return true;
  }
  warp(map: number, destination?: number | string, initial = false) {
    const field = this.channel.field(map);
    if (!field) return false;
    const portal =
      field.info.Portals.find((x) =>
        typeof destination === 'string' ? x.Label === destination : (x.Id ?? 0) === destination,
      ) ??
      field.info.Portals.find((x) => x.Label === 'sp') ??
      field.info.Portals[0];
    if (!portal) return false;
    this.closeInteraction();
    if (!initial) this.field.leave(this);
    this.field = field;
    this.c.map = map;
    this.c.portal = portal.Id ?? 0;
    this.body = { position: point(portal.Position), stance: 2, foothold: 0 };
    this.sequence = (this.sequence + 1) & 255;
    this.send(enter(this.c, this.data, this.channel.index, this.sequence, initial));
    this.field.join(this);
    this.dirty = !initial || this.dirty;
    return true;
  }
  private changeField(r: Reader) {
    const seq = r.u8(),
      map = r.i32(),
      label = r.string(64);
    if (seq === this.sequence) {
      if (!this.c.hp && map === 0) {
        this.c.hp = Math.min(this.c.maxHp, 50);
        this.stats('hp');
        if (this.warp(this.field.info.ReturnMapId ?? 0)) return;
      } else if (this.c.hp && map === -1) {
        const portal = this.field.info.Portals.find(
          (x) => x.Label === label && near(point(x.Position), this.body.position, 300),
        );
        if (portal && this.warp(portal.DestinationMapId ?? 0, portal.DestinationLabel)) return;
      } else if (this.admin && this.c.hp && this.warp(map)) return;
    }
    this.send(new Writer(Out.TransferFieldReqIgnored).u8(1));
  }
  private innerPortal(r: Reader) {
    if (r.u8() !== this.sequence) return;
    const name = r.string(64),
      to = r.point(),
      from = r.point();
    const source = this.field.info.Portals.find(
      (x) => x.Label === name && near(point(x.Position), from, 5),
    );
    const target = this.field.info.Portals.find(
      (x) => x.Label === source?.DestinationLabel && near(point(x.Position), to, 5),
    );
    if (target && near(from, this.body.position, 250)) this.body.position = to;
  }
  closeInteraction() {
    this.merchant?.leave(this);
    this.trade?.close();
    this.shop = undefined;
    this.dialogue = undefined;
    this.storageFee = undefined;
  }
  private selectNpc(oid: number) {
    const npc = this.field.npcs.get(oid);
    if (!npc || !near(this.body.position, point(npc.Position), 500)) return this.stats();
    this.closeInteraction();
    const ref = this.data.npcs.get(npc.MapleId);
    if (ref?.ShopItems.length) return openShop(this, ref);
    if (ref?.StorageCost) return openVault(this, ref);
    const { c } = this;
    const ctx: Context = {
      prefix: this.config.CommandIndicator,
      name: c.name,
      level: c.level,
      job: c.job,
      kills: c.kills,
      npc: npc.MapleId,
      script: ref?.Script ?? '',
      map: c.map,
      flag: (key) => c.flags[key] ?? 0,
      setFlag: (key, value) => {
        c.flags[key] = value;
        this.dirty = true;
      },
      gainMeso: (n) => this.money(n),
      give: (id, n) => this.give(id, n),
      warp: (map) => this.warp(map),
      advance: (job) => advance(this, job),
    };
    this.dialogue = new Dialogue(ctx, resolveScript(ctx.npc, ctx.script));
    this.advanceDialogue();
  }
  private advanceDialogue(r?: Reader) {
    const dialog = this.dialogue;
    if (!dialog) return;
    const response = r ? dialog.reply(r) : dialog.step();
    if (response) this.send(response);
    else this.dialogue = undefined;
  }
  private chat(text: string) {
    if (!text.trim() || !this.ready('chat', 250)) return;
    const prefix = this.config.CommandIndicator;
    if (!text.startsWith(prefix)) {
      this.field.broadcast(
        new Writer(Out.RemotePlayerChat).i32(this.c.id).bool(this.admin).string(text).bool(true),
      );
      return;
    }
    const [cmd, arg, count] = text.slice(1).split(/\s+/);
    if (cmd === 'town' && this.c.hp) this.warp(this.field.info.ReturnMapId ?? 0);
    else if (cmd === 'where')
      this.notice(
        'Map ' + this.c.map + ', channel ' + (this.channel.index + 1) + ', ' + this.c.kills + ' kills.',
      );
    else if (cmd === 'item' && this.admin && !this.busy) {
      const quantity = Number(count ?? 1);
      if (quantity > 1000 || !this.give(Number(arg), quantity))
        this.notice('Invalid item, quantity, or inventory space.');
    } else if (cmd === 'map' && this.admin && this.data.maps.has(Number(arg))) this.warp(Number(arg));
    else this.notice([prefix + 'town', prefix + 'where', prefix + 'help'].join('   '));
  }
  private whisper(r: Reader) {
    const mode = r.u8(),
      name = r.string(12),
      other = this.lookup(name);
    const w = new Writer(Out.Whisper);
    if (mode === 5 && other) {
      const local = other.channel === this.channel;
      this.send(
        w
          .u8(9)
          .string(name)
          .u8(local ? 1 : 3)
          .i32(local ? other.c.map : other.channel.index)
          .zeros(8),
      );
    } else {
      if (mode === 6 && other)
        other.send(
          new Writer(Out.Whisper)
            .u8(18)
            .string(this.c.name)
            .u8(this.channel.index)
            .u8(0)
            .string(r.string(200)),
        );
      this.send(w.u8(10).string(name).bool(!!other));
    }
  }
  private ability(bit: number) {
    const key = (['str', 'dex', 'int', 'luk', 'maxHp', 'maxMp'] as const).find(
      (key) => statBits[key] === bit,
    );
    if (!key || !this.c.ap) return this.stats();
    const health = key === 'maxHp' || key === 'maxMp';
    if (this.c[key] >= (health ? 29990 : 999)) return this.stats();
    this.c[key] += health ? 10 : 1;
    this.c.ap--;
    this.stats(key, 'ap');
  }
  private skill(id: number) {
    const levels = this.data.skills.get(id),
      next = (this.c.skills[id] ?? 0) + 1;
    if (!canLearn(this.c, id) || !levels?.[next] || this.c.sp < 1) return this.stats();
    this.c.skills[id] = next;
    this.c.sp--;
    this.stats('sp');
    this.send(
      new Writer(Out.SkillsAddPoint)
        .u8(1)
        .i16(1)
        .i32(id)
        .i32(next)
        .i32(Object.keys(levels).length)
        .i64(permanent)
        .u8(4),
    );
  }
  private moveMob(r: Reader) {
    const m = this.field.mobs.get(r.i32());
    if (!m || this.field.controller !== this) return;
    const action = r.i16();
    r.u8();
    const skill = r.u8();
    r.skip(4);
    const path = movement(r, m);
    this.send(
      new Writer(Out.MobControlResponse)
        .i32(m.oid)
        .i16(action)
        .bool(false)
        .i16(Math.min(32767, m.info.Mana ?? 0))
        .i16(0),
    );
    if (this.field.players.size > 1)
      this.field.broadcast(
        new Writer(Out.MobMove).i32(m.oid).bool(false).i32(skill).u8(0).bytes(path),
        this,
      );
  }
  handle(op: number, r: Reader) {
    const { field, c } = this;
    if (op === In.ChangeField) return this.changeField(r);
    if (op === In.MobMovement) return this.moveMob(r);
    if (op === In.PlayerChat) return this.chat(r.string(200));
    if (op === In.CommandWhisperFind) return this.whisper(r);
    if (!c.hp) return this.stats();
    if (op === In.PlayerInteraction) return interact(this, r);
    if ((this.trade || this.merchant) && op !== In.PlayerMovement && op !== In.TakeDamage)
      return this.stats();
    switch (op) {
      case In.PlayerMovement: {
        if (r.u8() !== this.sequence) return;
        const path = movement(r, this.body);
        if (field.players.size > 1)
          field.broadcast(new Writer(Out.RemotePlayerMove, 5 + path.length).i32(c.id).bytes(path), this);
        break;
      }
      case In.NpcMovement: {
        const oid = r.i32();
        if (
          field.players.size > 1 &&
          field.controller === this &&
          field.npcs.has(oid) &&
          r.remaining >= 2 &&
          r.remaining <= 512
        )
          field.broadcast(new Writer(Out.NpcMove).i32(oid).bytes(r.bytes(r.remaining)), this);
        break;
      }
      case In.PlayerInformation: {
        const target = field.players.get(r.i32())?.c;
        if (target)
          this.send(
            new Writer(Out.PlayerInformation)
              .i32(target.id)
              .u8(target.level)
              .i16(target.job)
              .i16(target.fame)
              .zeros(2),
          );
        break;
      }
      case In.FaceExpression:
        field.broadcast(new Writer(Out.RemotePlayerEmote).i32(c.id).i32(r.i32()), this);
        break;
      case In.FieldPlayerSitMapChair: {
        const seat = r.i16();
        const w = new Writer(Out.RemotePlayerSitOnChair).bool(seat >= 0);
        if (seat >= 0 && seat < field.info.Seats.length) w.i16(seat);
        else if (seat !== -1) return this.stats();
        this.send(w);
        this.stats();
        break;
      }
      case In.UseInnerPortal:
        return this.innerPortal(r);
      case In.NpcSelect:
        return this.selectNpc(r.i32());
      case In.NpcChat:
        return this.advanceDialogue(r);
      case In.NpcShop:
        if (this.shop) trade(this, r, this.shop);
        break;
      case In.NpcStorage:
        if (this.storageFee) storage(this, r, this.storageFee);
        break;
      case In.TeleportRockUse:
        return bookmark(this, r);
      case In.UseCashItem:
        return special(this, r);
      case In.MultiChat: {
        const mode = r.u8(),
          count = r.u8();
        if (mode > 1 || count > 30 || !this.ready('multi', 300)) return;
        const ids = new Set(Array.from({ length: count }, () => r.i32()));
        const w = new Writer(Out.GroupMessage).u8(mode).string(c.name).string(r.string(200));
        for (const other of this.channel.online.values()) if (ids.has(other.c.id)) other.send(w);
        break;
      }
      case In.ReportPlayer: {
        const type = r.u8(),
          name = r.string(12);
        r.u8();
        const description = r.string(512);
        const target = this.lookup(name);
        const result = !target ? 1 : !this.ready('report', 60000) ? 2 : 0;
        if (target && !result) this.store.report(c.id, target.c.id, type, description);
        this.send(new Writer(Out.SueCharacterResult).u8(result));
        break;
      }
      case In.InventoryChangeSlot:
      case In.MesoDrop:
      case In.DropPickup:
      case In.UseReturnScroll:
      case In.UseItem:
        return inventory(this, op, r);
      case In.AttackMelee:
      case In.AttackMagic:
      case In.AttackRanged:
        return attack(this, r, op);
      case In.TakeDamage:
        return takeDamage(this, r);
      case In.DistributeAp:
        return this.ability(r.i32());
      case In.SkillUse:
        return this.buffs.cast(r.i32(), r.u8());
      case In.SkillStop:
        return this.buffs.cancel(r.i32());
      case In.DistributeSp:
        return this.skill(r.i32());
      case In.HealOverTime: {
        r.i32();
        const hp = r.i16(),
          mp = r.i16();
        const oldHp = c.hp,
          oldMp = c.mp;
        if (hp > 0 && this.ready('hp', 2000)) c.hp = Math.min(c.maxHp, c.hp + Math.min(hp, 10));
        if (mp > 0 && this.ready('mp', 2000)) c.mp = Math.min(c.maxMp, c.mp + Math.min(mp, 10));
        if (oldHp !== c.hp || oldMp !== c.mp) this.stats('hp', 'mp');
        break;
      }
      default:
        this.stats();
    }
  }
}
