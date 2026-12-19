// Administrator tools for browser sessions: search the game data, spawn
// monsters, give items and mesos, warp, set job, level, stats and skills, and
// switch on session behaviours such as auto-loot. Every request checks that
// the player is an administrator.
import type { Player } from '../game/player.ts';
import { canLearn, jobList } from '../game/jobs.ts';
import { damageMob } from '../game/combat.ts';
import { Out } from '../protocol/opcodes.ts';
import { Writer } from '../protocol/packet.ts';
import { permanent, type Stat } from '../protocol/character.ts';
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
          if (p.field.summon(id, at, p.body.foothold)) made++;
        }
        return this.notice(
          made ? `Spawned ${made} × ${data.names.Mobs[id] ?? id}.` : 'This map is full of monsters.',
        );
      }
      case 'item': {
        const id = msg.id ?? 0,
          count = Math.max(1, Math.min(1000, value || 1));
        if (!data.items.has(id)) return this.notice('No such item.');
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
        if (!data.maps.has(msg.id ?? -1) || !p.warp(msg.id!)) this.notice('Cannot warp there.');
        return;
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
        let n = 0;
        for (const [id, levels] of data.skills)
          if (canLearn(c, id)) {
            const max = Object.keys(levels).length;
            if ((c.skills[id] ?? 0) < max) {
              this.setSkill(id, max, max);
              n++;
            }
          }
        return this.notice(n ? `Mastered ${n} skills.` : 'Your skills are already mastered.');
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
      case 'flag': {
        const key = msg.key;
        if (key !== 'autoLoot' && key !== 'godMode' && key !== 'oneHit') return;
        this.flags[key] = !!msg.on;
        return;
      }
    }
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
