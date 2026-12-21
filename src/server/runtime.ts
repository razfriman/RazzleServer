import { Metrics } from './metrics.ts';
import type { Config } from '../config.ts';
import { loadData, type Data } from '../game/data.ts';
import { Social } from '../game/social.ts';
import { Channel } from '../game/field.ts';
import { loadLoot } from '../game/loot.ts';
import { Store } from './store.ts';
import { ClientAssets } from '../wz/assets.ts';
import { LiveSettings } from './settings.ts';
import { ArtLibrary } from './art.ts';
import { Visitors } from './visitors.ts';

// The game world: data, saves, channels and their clock. Players reach it
// through the browser server in src/browser/host.ts.
export class Runtime {
  readonly metrics = new Metrics();
  readonly config: Config;
  readonly data: Data;
  readonly store: Store;
  readonly channels: Channel[] = [];
  /** Rates, ticker and rules administrators change in game. */
  readonly settings: LiveSettings;
  /** Art, sound and climbable terrain from the original client archive, when present. */
  readonly client?: ClientAssets;
  /** Replacements for the client's art and sound, and what players have seen. */
  readonly art?: ArtLibrary;
  /** Which connection holds each signed-in account, so an account plays once at a time. */
  private readonly owners = new Map<number, { owner: symbol; evict: () => void; session?: object }>();
  readonly visitors: Visitors;
  private timer?: NodeJS.Timeout;
  constructor(config: Config, data = loadData(config.CacheFolder)) {
    this.config = config;
    this.data = data;
    this.settings = new LiveSettings(config, this.channels);
    this.visitors = new Visitors(config.TrustedProxies);
    if (!data.maps.get(config.DefaultMapId)?.Portals.length) throw Error('Invalid DefaultMapId');
    const loot = loadLoot(config.CacheFolder, data, process.env.RAZZLE_DROP_SQL);
    for (const world of config.Worlds) {
      const social = new Social();
      for (let i = 0; i < world.Channels; i++) {
        const channel = new Channel(world, i, data, loot, social);
        channel.settings = this.settings;
        channel.failed = this.failed;
        this.channels.push(channel);
      }
    }
    this.store = new Store(config.Database);
    try {
      this.client = ClientAssets.open(config.ClientArchive);
    } catch (e) {
      console.warn('Ignoring client archive', config.ClientArchive, (e as Error).message);
    }
    if (this.client)
      this.art = new ArtLibrary(this.client.archive, config.ReplacementFolder, data, this.store);
    for (const channel of this.channels) {
      channel.reactors = (map) => this.client?.reactors(map) ?? [];
      channel.reactorKind = (id) => this.client?.reactorKind(id);
    }
  }
  channel(world: number, index: number) {
    return this.channels.find((ch) => ch.world.Id === world && ch.index === index);
  }
  /** Something in the world went wrong; the part it happened in was skipped and the rest carries on. */
  readonly failed = (where: string, error: unknown) => {
    this.metrics.failures++;
    console.error(where, error);
  };
  /**
   * Take an account for one connection. Whoever proves they own it gets it: a
   * connection that already had it saves its player and ends first.
   */
  claim(account: number, owner: symbol, evict: () => void, session?: object) {
    this.owners.get(account)?.evict();
    this.owners.set(account, { owner, evict, session });
  }
  /** Whoever holds an account now. */
  holder(account: number) {
    return this.owners.get(account)?.session;
  }
  release(account: number, owner: symbol) {
    if (this.owners.get(account)?.owner === owner) this.owners.delete(account);
  }
  snapshot() {
    const mem = process.memoryUsage();
    return {
      ...this.metrics.snapshot(),
      accounts: this.owners.size,
      rssBytes: mem.rss,
      heapBytes: mem.heapUsed,
      bufferBytes: mem.arrayBuffers,
      channels: this.channels.map((ch) => ({
        world: ch.world.Id,
        index: ch.index,
        players: ch.online.size,
        fields: ch.fields.size,
        instances: ch.instances.size,
        monsters: [...ch.fields.values()].reduce((n, f) => n + f.mobs.size, 0),
      })),
    };
  }
  /** Start the world clock: channel events, respawns, ships and instances. */
  start() {
    this.metrics.start(this, this.config.MetricsIntervalSeconds);
    this.timer = setInterval(() => {
      const now = Date.now();
      for (const channel of this.channels) channel.guard('Channel failed', () => channel.tick(now));
    }, 1000);
    return this;
  }
  close() {
    clearInterval(this.timer);
    this.metrics.stop();
    this.art?.close();
    this.store.close();
    this.client?.close();
  }
}
