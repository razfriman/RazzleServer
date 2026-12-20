// Administrator tools for browser sessions: search the game data, spawn
// monsters, give items and mesos, warp, set job, level, stats and skills, and
// switch on session behaviours such as auto-loot. Every request checks that
// the player is an administrator.
import type { Player } from '../game/player.ts';
import { canLearn, jobList } from '../game/jobs.ts';
import { damageMob } from '../game/combat.ts';
import { zakumParts } from '../game/reactorscripts.ts';
import { Out } from '../protocol/opcodes.ts';
import { Writer } from '../protocol/packet.ts';
import { permanent, type Stat } from '../protocol/character.ts';
import { bagSize } from '../game/character.ts';
import { find } from '../game/inventory.ts';
import { bestAmmo, bestGear, bodySlot, perfect } from '../game/gear.ts';
import { PartyQuest } from '../game/partyquest.ts';
import { setQuestState } from '../game/questbook.ts';
import { randomBytes } from 'node:crypto';
import type { AdminFlags, Command, Event } from './messages.ts';

type AdminCommand = Extract<Command, { type: 'admin' }>;
type Kind = NonNullable<AdminCommand['kind']>;

export class AdminTools {
  readonly flags: AdminFlags = { autoLoot: false, godMode: false, oneHit: false };
  private readonly p: Player;
  private readonly send: (event: Event) => void;
  private readonly notice: (text: string) => void;
  constructor(p: Player, send: (event: Event) => void, notice: (text: string) => void) {
    this.p = p;
    this.send = send;
    this.notice = notice;
  }
  get on() {
    return this.p.admin;
  }
  handle(msg: AdminCommand) {
    const p = this.p,
      { c, data } = p;
    if (!p.admin) return this.notice('Only administrators can do that.');
    const value = msg.value ?? 0;
    if (msg.op !== 'search') this.record(msg);
    switch (msg.op) {
      case 'search':
        return this.send({
          type: 'search',
          kind: msg.kind ?? 'mob',
          query: msg.query ?? '',
          results: this.search(msg.kind ?? 'mob', msg.query ?? ''),
        });
      case 'spawn': {
        const id = msg.id ?? 0,
          count = Math.max(1, Math.min(30, value || 1));
        if (!data.mobs.has(id)) return this.notice('No such monster.');
        let made = 0;
        for (let i = 0; i < count; i++) {
          const at = { x: p.body.position.x + (i - (count - 1) / 2) * 24, y: p.body.position.y };
          // Zakum's body comes with its eight arms, as from the altar, which go first to sit behind it.
          const parts = id === 8800000 ? zakumParts : [id];
          if (!parts.map((part) => p.field.summon(part, at, p.body.foothold)).at(-1)) continue;
          made++;
        }
        return this.notice(
          made ? `Spawned ${made} × ${data.names.Mobs[id] ?? id}.` : 'This map is full of monsters.',
        );
      }
      case 'item': {
        const id = msg.id ?? 0,
          count = Math.max(1, Math.min(1000, value || 1));
        if (!data.items.has(id)) return this.notice('No such item.');
        // Cash Shop items come one at a time, each with its own serial, as from the locker.
        if (data.items.get(id)?.IsCash) {
          let made = 0;
          for (let i = 0; i < Math.min(count, 10); i++) {
            const serial = (randomBytes(8).readBigUInt64LE() >> 1n).toString();
            if (p.give(id, 1, { id, slot: 0, quantity: 0, serial })) made++;
          }
          return this.notice(
            made ? `Gave ${made} × ${data.names.Items[id] ?? id}.` : 'No room in that inventory tab.',
          );
        }
        return this.notice(
          p.give(id, count)
            ? `Gave ${count} × ${data.names.Items[id] ?? id}.`
            : 'No room in that inventory tab.',
        );
      }
      case 'meso':
        if (!p.money(value)) this.notice('That would put mesos out of range.');
        return;
      case 'warp':
        // Inside a party quest, a map of the quest is its private copy, to try a stage out.
        if (p.instance instanceof PartyQuest && p.instance.enter(p, msg.id ?? -1)) return;
        if (!data.maps.has(msg.id ?? -1) || !p.warp(msg.id!)) this.notice('Cannot warp there.');
        return;
      case 'teleport':
        // A point on the map the administrator stands in, its private copy included.
        if (msg.x === undefined || msg.y === undefined) return this.notice('Give a point: x and y.');
        p.warp(p.c.map, { x: msg.x, y: msg.y }, false, p.field);
        return;
      case 'quest': {
        // 0 not started, 1 under way, 2 done.
        const q = data.quests.get(msg.id ?? -1);
        if (!q) return this.notice('No such quest.');
        const state = Math.max(0, Math.min(2, value));
        setQuestState(p, q.id, state);
        p.dirty = true;
        return this.notice(`${q.name}: ${['not started', 'under way', 'done'][state]}.`);
      }
      case 'job': {
        const job = jobList().find((j) => j.id === msg.id);
        if (!job) return this.notice('No such job.');
        c.job = job.id;
        p.stats('job');
        return this.notice('You are now a ' + job.name + '.');
      }
      case 'level': {
        const level = Math.max(1, Math.min(200, value));
        c.level = level;
        c.exp = 0;
        return p.stats('level', 'exp');
      }
      case 'stat': {
        const key = msg.key;
        if (!key || key === 'autoLoot' || key === 'godMode' || key === 'oneHit') return;
        const [lo, hi] =
          key === 'maxHp' || key === 'maxMp'
            ? [1, 30000]
            : key === 'fame'
              ? [-30000, 30000]
              : [0, 32767];
        c[key] = Math.max(lo, Math.min(hi, value));
        const fields: Stat[] = [key];
        if (key === 'maxHp' && c.hp > c.maxHp) fields.push('hp');
        if (key === 'maxMp' && c.mp > c.maxMp) fields.push('mp');
        c.hp = Math.min(c.hp, c.maxHp);
        c.mp = Math.min(c.mp, c.maxMp);
        return p.stats(...fields);
      }
      case 'skill': {
        const id = msg.id ?? 0,
          levels = data.skills.get(id);
        if (!levels) return this.notice('No such skill.');
        const max = Object.keys(levels).length;
        return this.setSkill(id, Math.max(0, Math.min(max, value)), max);
      }
      case 'maxSkills': {
        const n = this.masterSkills();
        return this.notice(n ? `Mastered ${n} skills.` : 'Your skills are already mastered.');
      }
      case 'gear':
        // 1 keeps to what the character's level allows; otherwise the best in the game.
        return this.notice(this.gear(value === 1 ? c.level : 200));
      case 'maxOut': {
        // Level 200 with a level-200 main stat and the most HP and MP, every skill of the job
        // mastered, the best gear in the game, and full health.
        c.level = 200;
        c.exp = 0;
        const main = (['str', 'str', 'int', 'dex', 'luk'] as const)[Math.floor(c.job / 100)] ?? 'str';
        c[main] = Math.max(c[main], 999);
        c.maxHp = c.maxMp = 30000;
        p.stats('level', 'exp', main, 'maxHp', 'maxMp');
        const n = this.masterSkills();
        const worn = this.gear(200);
        c.hp = c.maxHp;
        c.mp = c.maxMp;
        p.stats('hp', 'mp');
        return this.notice(`Level 200, ${n} skills mastered. ${worn}`);
      }
      case 'heal':
        c.hp = c.maxHp;
        c.mp = c.maxMp;
        return p.stats('hp', 'mp');
      case 'clearMobs': {
        const mobs = [...p.field.mobs.values()];
        for (const m of mobs) damageMob(p, m, m.hp);
        return this.notice(`Defeated ${mobs.length} monsters.`);
      }
      case 'provoke': {
        // Monsters near the administrator turn on them, as if hit, without being hurt.
        const now = p.channel.now();
        let n = 0;
        for (const m of p.field.mobs.values())
          if (!m.friendly && Math.abs(m.position.x - p.body.position.x) < 600) {
            m.hitBy = p.c.id;
            m.hitAt = now;
            n++;
          }
        return this.notice(`Provoked ${n} monsters.`);
      }
      case 'flag': {
        const key = msg.key;
        if (key !== 'autoLoot' && key !== 'godMode' && key !== 'oneHit') return;
        this.flags[key] = !!msg.on;
        if (key === 'godMode') p.invulnerable = !!msg.on;
        return;
      }
    }
  }
  /** Raise every skill the job can learn to its master level; how many changed. */
  private masterSkills() {
    const { c, data } = this.p;
    let n = 0;
    for (const [id, levels] of data.skills)
      if (canLearn(c, id)) {
        const max = Object.keys(levels).length;
        if ((c.skills[id] ?? 0) < max) {
          this.setSkill(id, max, max);
          n++;
        }
      }
    return n;
  }
  /**
   * Put on the best piece for every body slot the job can fill, up to a level,
   * each with the best roll the game allows. What was worn goes to the bag.
   */
  private gear(level: number) {
    const p = this.p,
      { c, data } = p;
    const free = () => {
      for (let slot = 1; slot <= bagSize; slot++) if (!find(c, 1, slot)) return slot;
      return 0;
    };
    const names: string[] = [];
    let full = false;
    const ids = bestGear(data, c.job, level);
    // A two-handed weapon leaves no room for a shield, and an overall none for trousers.
    const weapon = ids.map((id) => data.items.get(id)!).find((r) => r.IsWeapon);
    const clear = [...ids.map((id) => bodySlot(data.items.get(id)!)!)];
    if (weapon?.IsTwoHanded) clear.push(-10);
    if (ids.some((id) => Math.floor(id / 10000) === 105)) clear.push(-6);
    for (const slot of new Set(clear)) {
      const old = find(c, 1, slot);
      if (!old) continue;
      const to = free();
      if (!to) {
        full = true;
        continue;
      }
      old.slot = to;
    }
    for (const id of ids) {
      const slot = bodySlot(data.items.get(id)!)!;
      if (find(c, 1, slot)) continue;
      c.items.push({ ...perfect(data, id), slot });
      names.push(data.names.Items[id] ?? String(id));
    }
    const ammo = bestAmmo(data, c.job, level);
    if (ammo) p.give(ammo, data.items.get(ammo)?.MaxPerStack ?? 1);
    p.dirty = true;
    // Viewers draw the new look from the worn items; a stat update refreshes the bag.
    p.stats();
    if (!names.length) return full ? 'Your equipment bag is full.' : 'No better gear for this job.';
    return `Equipped ${names.length} perfect pieces: ${names.join(', ')}.${full ? ' Some stayed off: your bag is full.' : ''}`;
  }
  /** Write the action to the audit log in words. */
  private record(msg: AdminCommand) {
    const { data, store, c } = this.p;
    const id = msg.id ?? 0,
      n = msg.value ?? 0;
    const name =
      msg.op === 'spawn'
        ? data.names.Mobs[id]
        : msg.op === 'item'
          ? data.names.Items[id]
          : msg.op === 'warp'
            ? data.names.Maps[id]
            : msg.op === 'skill'
              ? data.names.Skills[id]
              : msg.op === 'quest'
                ? data.quests.get(id)?.name
                : undefined;
    const detail =
      msg.op === 'flag'
        ? `${msg.key} ${msg.on ? 'on' : 'off'}`
        : msg.op === 'job'
          ? (jobList().find((j) => j.id === id)?.name ?? String(id))
          : msg.op === 'level'
            ? 'to ' + n
            : msg.op === 'meso'
              ? n.toLocaleString() + ' mesos'
              : msg.op === 'stat'
                ? `${msg.key} = ${n}`
                : msg.op === 'gear'
                  ? n === 1
                    ? 'for own level'
                    : 'best in game'
                  : [
                      name ?? (msg.id !== undefined ? String(id) : ''),
                      msg.value !== undefined ? '× ' + n : '',
                    ]
                      .filter(Boolean)
                      .join(' ');
    store.audit(c.name, msg.op, detail);
  }
  private setSkill(id: number, level: number, max: number) {
    const { c } = this.p;
    if (level) c.skills[id] = level;
    else delete c.skills[id];
    // An administrator's skill needs no mastery book.
    if (this.p.data.skillMasters.has(id)) (c.masters ??= {})[id] = Math.max(c.masters[id] ?? 0, level);
    this.p.dirty = true;
    this.p.send(
      new Writer(Out.SkillsAddPoint).u8(1).i16(1).i32(id).i32(level).i32(max).i64(permanent).u8(4),
    );
  }
  /** Up to 40 matches by id prefix or name, names that start with the query first. */
  search(kind: Kind, query: string) {
    const { data } = this.p;
    const q = query.trim().toLowerCase();
    const rows: { id: number; name: string; note?: string }[] = [];
    const add = (id: number, name: string | undefined, note?: string) => {
      if (name) rows.push({ id, name, ...(note && { note }) });
    };
    if (kind === 'job')
      for (const j of jobList()) add(j.id, j.name, j.level > 1 ? 'Lv. ' + j.level : undefined);
    else if (kind === 'mob')
      for (const [id, m] of data.mobs)
        add(id, data.names.Mobs[id], 'Lv. ' + m.Level + ' · ' + m.MaxHealth + ' HP');
    else if (kind === 'item') for (const id of data.items.keys()) add(id, data.names.Items[id]);
    else if (kind === 'map') for (const id of data.maps.keys()) add(id, data.names.Maps[id]);
    else
      for (const [id, levels] of data.skills)
        add(
          id,
          data.names.Skills[id],
          jobList().find((j) => j.id === Math.floor(id / 10000))?.name +
            ' · max ' +
            Object.keys(levels).length,
        );
    const score = (r: (typeof rows)[number]) => {
      const name = r.name.toLowerCase();
      if (!q) return 1;
      if (String(r.id) === q) return 0;
      if (String(r.id).startsWith(q)) return 1;
      if (name.startsWith(q)) return 2;
      if (name.includes(' ' + q)) return 3;
      return name.includes(q) ? 4 : -1;
    };
    return rows
      .map((r) => [score(r), r] as const)
      .filter(([s]) => s >= 0)
      .sort((a, b) => a[0] - b[0] || a[1].id - b[1].id)
      .slice(0, 40)
      .map(([, r]) => r);
  }
}
