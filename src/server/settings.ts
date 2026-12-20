// Settings an administrator can change while the server runs. Rates and the
// ticker belong to a world; registration and levelling rules to the server.
// Changes apply at once, because channels read them from the shared config
// objects, and are written back to the settings file when there is one.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { nxPrice, rate, ticker, type Config, type World } from '../config.ts';
import type { Channel } from '../game/field.ts';
import { Writer } from '../protocol/packet.ts';
import { Out } from '../protocol/opcodes.ts';

export const worldKeys = [
  'ExperienceRate',
  'MesoRate',
  'DropRate',
  'SpawnRate',
  'NxPrice',
  'TickerMessage',
  'EnableCharacterCreation',
] as const;
export const serverKeys = ['EnableAutoRegister', 'EnableMultiLeveling', 'RequireJobTrials'] as const;
export const settingKeys = [...worldKeys, ...serverKeys] as const;
export type SettingKey = (typeof settingKeys)[number];
export type SettingValue = number | string | boolean;

const schemas: Record<SettingKey, z.ZodType<SettingValue>> = {
  ExperienceRate: rate,
  MesoRate: rate,
  DropRate: rate,
  SpawnRate: rate,
  NxPrice: nxPrice,
  TickerMessage: ticker.transform((s) => s.trim()),
  EnableCharacterCreation: z.boolean(),
  EnableAutoRegister: z.boolean(),
  EnableMultiLeveling: z.boolean(),
  RequireJobTrials: z.boolean(),
};
/** Short names for chat commands. */
export const aliases: Record<string, SettingKey> = {
  exp: 'ExperienceRate',
  meso: 'MesoRate',
  drop: 'DropRate',
  spawn: 'SpawnRate',
  nx: 'NxPrice',
  ticker: 'TickerMessage',
  creation: 'EnableCharacterCreation',
  register: 'EnableAutoRegister',
  multilevel: 'EnableMultiLeveling',
  trials: 'RequireJobTrials',
};
export const labels: Record<SettingKey, string> = {
  ExperienceRate: 'EXP rate',
  MesoRate: 'Meso rate',
  DropRate: 'Drop rate',
  SpawnRate: 'Spawn rate',
  NxPrice: 'Mesos per NX',
  TickerMessage: 'Ticker message',
  EnableCharacterCreation: 'Character creation',
  EnableAutoRegister: 'Auto-registration',
  EnableMultiLeveling: 'Multi-levelling',
  RequireJobTrials: 'Job trials',
};
const isWorldKey = (key: SettingKey): key is (typeof worldKeys)[number] =>
  (worldKeys as readonly string[]).includes(key);

export interface SettingsView {
  world: number;
  name: string;
  /** Whether changes are saved to a settings file, not just kept until restart. */
  saved: boolean;
  values: Record<SettingKey, SettingValue>;
}

export class LiveSettings {
  /** The settings file to keep in step; changes stay in memory without one. */
  file?: string;
  private readonly config: Config;
  private readonly channels: Channel[];
  constructor(config: Config, channels: Channel[]) {
    this.config = config;
    this.channels = channels;
  }
  view(world: World): SettingsView {
    const values = {} as Record<SettingKey, SettingValue>;
    for (const key of worldKeys) values[key] = world[key];
    for (const key of serverKeys) values[key] = this.config[key];
    return { world: world.Id, name: world.Name, saved: !!this.file, values };
  }
  /** Parse a chat argument for a setting: numbers, on/off and free text. */
  static parse(key: SettingKey, text: string): SettingValue {
    if (key === 'TickerMessage') return text;
    if (schemas[key] === rate) return Number(text.replace(/x$/i, ''));
    return /^(on|true|yes|1)$/i.test(text) ? true : /^(off|false|no|0)$/i.test(text) ? false : text;
  }
  /**
   * Apply a change. The result's text describes it, or the error; told says
   * everyone in the world already heard it, and warning that it was not saved.
   */
  set(
    world: World,
    key: SettingKey,
    raw: unknown,
  ): { ok: boolean; text: string; told?: boolean; warning?: string } {
    const parsed = schemas[key].safeParse(raw);
    if (!parsed.success)
      return {
        ok: false,
        text:
          schemas[key] === rate
            ? labels[key] + ' must be a number from 0 to 1000.'
            : key === 'TickerMessage'
              ? 'The ticker message can be up to 200 characters.'
              : labels[key] + ' must be on or off.',
      };
    const value = parsed.data;
    if (isWorldKey(key)) (world as Record<string, SettingValue>)[key] = value;
    else (this.config as Record<string, unknown>)[key] = value;
    const stored = this.save(world, key, value);
    const shown =
      typeof value === 'boolean'
        ? value
          ? 'on'
          : 'off'
        : typeof value === 'number'
          ? value + '×'
          : value || '(none)';
    const text =
      key === 'TickerMessage'
        ? value
          ? `Ticker set for ${world.Name}.`
          : `Ticker cleared for ${world.Name}.`
        : `${labels[key]} is now ${shown}${isWorldKey(key) ? ' in ' + world.Name : ''}.`;
    const told = this.announce(world, key, text);
    return {
      ok: true,
      text,
      told,
      warning: stored ? undefined : 'Kept until restart only: the settings file could not be written.',
    };
  }
  /** Tell the world about a change everyone notices; returns whether it did. */
  private players(world?: World) {
    return this.channels
      .filter((ch) => !world || ch.world === world)
      .flatMap((ch) => [...ch.online.values()]);
  }
  private announce(world: World, key: SettingKey, text: string) {
    if (key === 'TickerMessage')
      for (const p of this.players(world))
        p.send(new Writer(Out.Notice).u8(4).bool(true).string(world.TickerMessage));
    if (!/Rate$/.test(key)) return false;
    for (const p of this.players(world)) p.notice(text);
    return true;
  }
  /** Write one value into the settings file, keeping everything else as it was. */
  private save(world: World, key: SettingKey, value: SettingValue) {
    if (!this.file) return true;
    try {
      const root = JSON.parse(readFileSync(this.file, 'utf8')) as {
        RazzleServerConfig: Record<string, unknown>;
      };
      const cfg = root.RazzleServerConfig;
      if (isWorldKey(key)) {
        const worlds = cfg.Worlds as Record<string, unknown>[];
        const entry = worlds.find((w) => w.Id === world.Id);
        if (!entry) return false;
        entry[key] = value;
      } else cfg[key] = value;
      const temp = this.file + '.tmp';
      writeFileSync(temp, JSON.stringify(root, null, 2) + '\n');
      renameSync(temp, this.file);
      return true;
    } catch {
      return false;
    }
  }
}
