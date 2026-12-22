import { readFileSync } from 'node:fs';
import { z } from 'zod';

const port = z.int().min(1).max(65535);
export const rate = z.number().min(0).max(1000).default(1);
export const ticker = z.string().max(200).default('');
export const nxPrice = z.int().min(1).max(1000000).default(100);
export const settings = z
  .strictObject({
    // The web server players connect to. Keep 127.0.0.1 unless the game is
    // meant to be reachable from other machines.
    Bind: z.ipv4().default('127.0.0.1'),
    WebPort: port.default(3000),
    // Host names a reverse proxy forwards to this server, such as play.example.com.
    PublicHosts: z.array(z.string().regex(/^[a-z0-9.-]{1,253}$/i)).default([]),
    // Proxies whose word is taken for a visitor's address, as addresses or ranges.
    // The default is this machine.
    TrustedProxies: z
      .array(z.string().regex(/^[0-9a-f.:]+(\/\d{1,3})?$/i))
      .default(['127.0.0.0/8', '::1/128']),
    // How many connections one visitor may hold at a time.
    MaxConnectionsPerVisitor: z.int().positive().default(12),
    CacheFolder: z.string().default('Data/DataCache'),
    ClientArchive: z.string().default('Data/WZ'),
    // Our own art and sound to draw in place of the client's, mirroring archive paths.
    ReplacementFolder: z.string().default('assets/replacements'),
    // Settings files kept from before the new layout still name the old default
    // file, which can't be read any more. It is left alone, and a new one begun.
    Database: z
      .string()
      .min(1)
      .default('Data/DB/world.sqlite')
      .transform((file) => (file === 'Data/DB/razzle.sqlite' ? 'Data/DB/world.sqlite' : file)),
    DefaultMapId: z.int().nonnegative().default(180000000),
    EnableAutoRegister: z.boolean().default(true),
    MetricsIntervalSeconds: z.int().min(0).max(3600).default(0),
    RequireJobTrials: z.boolean().default(false),
    EnableMultiLeveling: z.boolean().default(true),
    CommandIndicator: z.string().length(1).default('!'),
    // How long a player whose connection drops stays in the game, waiting for it to come back; 0 ends it at once.
    ReconnectSeconds: z.int().min(0).max(300).default(30),
    MaxConnections: z.int().positive().default(1000),
    // The web admin portal at /admin, for administrator accounts only.
    EnableAdminPortal: z.boolean().default(true),
    /** Local-only debugging: every browser page reports its state and takes scripted actions under /debug. Never on a public server. */
    EnableProbe: z.boolean().default(false),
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
          // How fast killed monsters come back: 2 halves the wait, 0 stops respawns.
          SpawnRate: rate,
          // What one NX of Cash Shop points costs in mesos.
          NxPrice: nxPrice,
        }),
      )
      .min(1),
  })
  .superRefine((s, ctx) => {
    const ids = new Set(s.Worlds.map((w) => w.Id));
    if (ids.size !== s.Worlds.length) ctx.addIssue({ code: 'custom', message: 'Duplicate world id' });
  });
export type Config = z.infer<typeof settings>;
export type World = Config['Worlds'][number];
export const configFile = () => process.env.RAZZLE_CONFIG ?? 'Data/appsettings.json';
export function loadConfig(path = configFile()) {
  const input = JSON.parse(readFileSync(path, 'utf8')).RazzleServerConfig;
  return settings.parse({
    ...input,
    Bind: process.env.RAZZLE_BIND ?? input.Bind,
    WebPort: process.env.RAZZLE_WEB_PORT ? Number(process.env.RAZZLE_WEB_PORT) : input.WebPort,
    PublicHosts: process.env.RAZZLE_PUBLIC_HOSTS
      ? process.env.RAZZLE_PUBLIC_HOSTS.split(',').map((host) => host.trim())
      : input.PublicHosts,
    ClientArchive: process.env.RAZZLE_WZ ?? input.ClientArchive,
    EnableProbe: process.env.RAZZLE_PROBE ? process.env.RAZZLE_PROBE === '1' : input.EnableProbe,
  });
}
