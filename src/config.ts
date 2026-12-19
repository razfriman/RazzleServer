import { readFileSync } from 'node:fs';
import { z } from 'zod';

const port = z.int().min(1).max(65535);
export const rate = z.number().min(0).max(1000).default(1);
export const ticker = z.string().max(200).default('');
export const settings = z
  .strictObject({
    Bind: z.ipv4().default('127.0.0.1'),
    Advertise: z.ipv4().optional(),
    LoginPort: port.default(8484),
    ChannelPort: port.default(7575),
    ShopPort: port.default(8787),
    CacheFolder: z.string().default('Data/DataCache'),
    ClientArchive: z.string().default('Data/WZ/Data.wz'),
    Database: z.string().min(1).default('Data/DB/razzle.sqlite'),
    DefaultMapId: z.int().nonnegative().default(180000000),
    PingTimeout: z.int().min(10).max(600).default(30),
    EnableAutoRegister: z.boolean().default(true),
    MetricsIntervalSeconds: z.int().min(0).max(3600).default(0),
    RequireJobTrials: z.boolean().default(false),
    EnableMultiLeveling: z.boolean().default(true),
    CommandIndicator: z.string().length(1).default('!'),
    MaxConnections: z.int().positive().default(1000),
    Worlds: z
      .array(
        z.strictObject({
          Id: z.int().min(0).max(254),
          Name: z.string().regex(/^[ -~]{1,24}$/),
          Channels: z.int().min(1).max(50),
          TickerMessage: ticker,
          EnableCharacterCreation: z.boolean().default(true),
          ExperienceRate: rate,
          MesoRate: rate,
          DropRate: rate,
        }),
      )
      .min(1),
  })
  .superRefine((s, ctx) => {
    const ids = new Set(s.Worlds.map((w) => w.Id));
    const last = s.ChannelPort + s.Worlds.reduce((n, w) => n + w.Channels, 0) - 1;
    if (ids.size !== s.Worlds.length) ctx.addIssue({ code: 'custom', message: 'Duplicate world id' });
    if (
      last > 65535 ||
      s.LoginPort === s.ShopPort ||
      [s.LoginPort, s.ShopPort].some((p) => p >= s.ChannelPort && p <= last)
    )
      ctx.addIssue({ code: 'custom', message: 'Conflicting or out of range listener ports' });
  });
export type Config = z.infer<typeof settings>;
export type World = Config['Worlds'][number];
export const configFile = () => process.env.RAZZLE_CONFIG ?? 'Data/appsettings.json';
export function loadConfig(path = configFile()) {
  const input = JSON.parse(readFileSync(path, 'utf8')).RazzleServerConfig;
  return settings.parse({
    ...input,
    Bind: process.env.RAZZLE_BIND ?? input.Bind,
    Advertise: process.env.RAZZLE_ADVERTISE ?? input.Advertise,
    ClientArchive: process.env.RAZZLE_WZ ?? input.ClientArchive,
  });
}
