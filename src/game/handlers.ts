import { inventory, storage, trade } from './economy.ts';
import { attack, takeDamage } from './combat.ts';
import { interact } from './trade.ts';
import { cast } from './skills.ts';
import { bookmark, special } from './special.ts';
import { movement } from '../protocol/movement.ts';
import { In, Out } from '../protocol/opcodes.ts';
import { type Reader, Writer } from '../protocol/packet.ts';
import { near } from './field.ts';
import * as admin from './admin.ts';
import type { Player } from './player.ts';
import { scroll, sack } from './equipment.ts';
import { boatStatus } from './travel.ts';

type Handler = (p: Player, r: Reader) => void;
type Opcode = (typeof In)[keyof typeof In];
// Sign-in, channel and Cash Shop requests from the original client. The
// browser server signs players in itself, so these have no game route.
export const sessionOpcodes = [
  In.Login,
  In.SelectChannel,
  In.WorldStatus,
  In.SelectCharacter,
  In.CharacterLoad,
  In.CheckName,
  In.CreateCharacter,
  In.DeleteCharacter,
  In.Pong,
  In.ClientCrashReport,
  In.ClientHash,
  In.ChangeChannel,
  In.FieldConnectCashShop,
  In.ShopCharge,
  In.ShopBalance,
  In.ShopAction,
  In.ShopCoupon,
] as const;
type GameOpcode = Exclude<Opcode, (typeof sessionOpcodes)[number]>;
export const handlers: Record<GameOpcode, Handler> = {
  [In.ChangeField]: (p, r) => p.changeField(r),
  [In.MobMovement]: (p, r) => p.moveMob(r),
  [In.PlayerChat]: (p, r) => p.chat(r.string(200)),
  [In.CommandWhisperFind]: (p, r) => p.whisper(r),
  [In.PlayerInteraction]: interact,
  [In.PlayerMovement]: (p, r) => {
    const { field, c } = p;
    if (r.u8() !== p.sequence) return;
    const path = movement(r, p.body);
    if (field.players.size > 1)
      field.broadcast(new Writer(Out.RemotePlayerMove, 5 + path.length).i32(c.id).bytes(path), p);
  },
  [In.NpcMovement]: (p, r) => {
    const { field } = p;
    const oid = r.i32();
    if (
      field.players.size > 1 &&
      field.controller === p &&
      field.npcs.has(oid) &&
      r.remaining >= 2 &&
      r.remaining <= 512
    )
      field.broadcast(new Writer(Out.NpcMove).i32(oid).bytes(r.bytes(r.remaining)), p);
  },
  [In.PlayerInformation]: (p, r) => {
    const { field } = p;
    const target = field.players.get(r.i32())?.c;
    if (target)
      p.send(
        new Writer(Out.PlayerInformation)
          .i32(target.id)
          .u8(target.level)
          .i16(target.job)
          .i16(target.fame)
          .zeros(2),
      );
  },
  [In.FaceExpression]: (p, r) => {
    const { field, c } = p;
    field.broadcast(new Writer(Out.RemotePlayerEmote).i32(c.id).i32(r.i32()), p);
  },
  [In.FieldPlayerSitMapChair]: (p, r) => {
    const { field } = p;
    const seat = r.i16();
    const w = new Writer(Out.RemotePlayerSitOnChair).bool(seat >= 0);
    if (seat >= 0 && seat < field.info.Seats.length) w.i16(seat);
    else if (seat !== -1) return p.stats();
    p.send(w);
    p.stats();
  },
  [In.UseInnerPortal]: (p, r) => p.innerPortal(r),
  [In.NpcSelect]: (p, r) => p.selectNpc(r.i32()),
  [In.NpcChat]: (p, r) => p.advanceDialogue(r),
  [In.NpcShop]: (p, r) => {
    if (p.shop) trade(p, r, p.shop);
  },
  [In.NpcStorage]: (p, r) => {
    if (p.storageFee) storage(p, r, p.storageFee);
  },
  [In.TeleportRockUse]: (p, r) => bookmark(p, r),
  [In.UseCashItem]: (p, r) => special(p, r),
  [In.ReportPlayer]: (p, r) => {
    const { c } = p;
    const type = r.u8(),
      name = r.string(12);
    r.u8();
    const description = r.string(512);
    const target = p.lookup(name);
    const result = !target ? 1 : !p.ready('report', 60000) ? 2 : 0;
    if (target && !result) p.store.report(c.id, target.c.id, type, description);
    p.send(new Writer(Out.SueCharacterResult).u8(result));
  },
  [In.InventoryChangeSlot]: (p, r) => inventory(p, In.InventoryChangeSlot, r),
  [In.MesoDrop]: (p, r) => inventory(p, In.MesoDrop, r),
  [In.DropPickup]: (p, r) => inventory(p, In.DropPickup, r),
  [In.UseReturnScroll]: (p, r) => inventory(p, In.UseReturnScroll, r),
  [In.UseItem]: (p, r) => inventory(p, In.UseItem, r),
  [In.AttackMelee]: (p, r) => attack(p, r, In.AttackMelee),
  [In.AttackMagic]: (p, r) => attack(p, r, In.AttackMagic),
  [In.AttackRanged]: (p, r) => attack(p, r, In.AttackRanged),
  [In.TakeDamage]: (p, r) => takeDamage(p, r),
  [In.DistributeAp]: (p, r) => p.ability(r.i32()),
  [In.SkillUse]: (p, r) => cast(p, r.i32(), r.u8()),
  [In.SkillStop]: (p, r) => {
    const id = r.i32();
    p.companions.cancel(id);
    return p.buffs.cancel(id);
  },
  [In.DistributeSp]: (p, r) => p.skill(r.i32()),
  [In.HealOverTime]: (p, r) => {
    const { c } = p;
    r.i32();
    const hp = r.i16(),
      mp = r.i16();
    const oldHp = c.hp,
      oldMp = c.mp;
    if (hp > 0 && p.ready('hp', 2000))
      c.hp = Math.min(
        p.buffs.maxHp,
        c.hp + Math.min(hp, 10 + (p.data.skills.get(1000000)?.[c.skills[1000000] ?? 0]?.Hp ?? 0)),
      );
    if (mp > 0 && p.ready('mp', 2000)) c.mp = Math.min(p.buffs.maxMp, c.mp + Math.min(mp, 10));
    if (oldHp !== c.hp || oldMp !== c.mp) p.stats('hp', 'mp');
  },
  [In.AdminCommand]: admin.command,
  [In.AdminCommandMessage]: admin.broadcast,
  [In.AdminCommandLog]: admin.audit,
  [In.AdminEventStart]: (p) => p.field.event.start(p),
  [In.AdminEventReset]: (p) => {
    if (p.admin) p.field.event.stop(false);
  },
  [In.CoconutEvent]: (p, r) => p.field.event.hit(p, r),
  [In.ReactorHit]: (p, r) => {
    const id = r.u8();
    r.skip(4);
    p.field.event.activate(p, id, r.i16());
  },
  [In.MobDistanceFromPlayer]: (p, r) => {
    const mob = p.field.mobs.get(r.i32());
    r.i32();
    if (
      mob?.info.IsBoss &&
      p.field.controller === p &&
      p.ready('bossHealth', 3000) &&
      near(p.body.position, mob.position, 900)
    )
      p.notice('Boss HP ' + Math.ceil((mob.hp * 100) / mob.info.MaxHealth) + '%');
  },
  [In.MobPickupDrop]: (p, r) => {
    const mob = p.field.mobs.get(r.i32()),
      drop = p.field.drops.get(r.i32());
    if (p.admin && mob && drop && !drop.owner && near(mob.position, drop.position, 100))
      p.field.removeDrop(drop.oid);
  },
  [In.PetEnterField]: (p, r) => p.companions.toggle(r),
  [In.PetMove]: (p, r) => p.companions.petAction(In.PetMove, r),
  [In.PetAction]: (p, r) => p.companions.petAction(In.PetAction, r),
  [In.PetChat]: (p, r) => p.companions.petAction(In.PetChat, r),
  [In.PetLoot]: (p, r) => p.companions.petAction(In.PetLoot, r),
  [In.SummonMove]: (p, r) => p.companions.summonAction(In.SummonMove, r),
  [In.SummonDamage]: (p, r) => p.companions.summonAction(In.SummonDamage, r),
  [In.SummonAttack]: (p, r) => p.companions.summonAction(In.SummonAttack, r),
  [In.MysticDoor]: (p, r) => p.social.online.get(r.i32())?.companions.useDoor(p),
  [In.PartyCreate]: (p, r) => p.social.operate(p, r),
  [In.PartyMessage]: (p, r) => p.social.decline(p, r),
  [In.Buddy]: (p, r) => p.social.buddy(p, r),
  [In.MultiChat]: (p, r) => p.social.chat(p, r),
  [In.CuiMessenger]: (p, r) => p.social.messenger(p, r),
  [In.RemoteModifyFame]: (p, r) => p.social.fame(p, r),
  [In.InventoryUseScrollOnItem]: scroll,
  [In.UseSummonBag]: sack,
  [In.BoatStatusRequest]: boatStatus,
};
export function dispatch(p: Player, op: number, r: Reader) {
  const handler = handlers[op as GameOpcode];
  if (!handler) return false;
  handler(p, r);
  return true;
}
