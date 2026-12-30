import { Publications } from './publications.ts';
import { WorldEdits } from './worldEdits.ts';
import { TICKS } from '../client/physics.ts';
import { Metrics } from './metrics.ts';
import type { Config } from '../config.ts';
import { loadData, type Data } from '../game/data.ts';
import { Social } from '../game/social.ts';
import { Channel } from '../game/field.ts';
import { loadLoot } from '../game/loot.ts';
import { Store, type Account } from './store.ts';
import { ClientAssets } from '../wz/assets.ts';
import { LiveSettings } from './settings.ts';
import { ArtLibrary } from './art.ts';
import { Visitors } from './visitors.ts';

// The game world: data, saves, channels and their clock. Players reach it
// through the browser server in src/browser/host.ts.
export class Runtime {
  readonly edits: WorldEdits;
  readonly publications: Publications;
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
  private readonly owners = new Map<number, symbol>();
  readonly visitors: Visitors;
  private steps = 0;
  constructor(config: Config, data = loadData(config.CacheFolder)) {
    this.config = config;
    this.data = data = { ...data };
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
    this.store.failed = this.failed;
    try {
      this.client = ClientAssets.open(config.ClientArchive);
    } catch (e) {
      console.warn('Ignoring client archive', config.ClientArchive, (e as Error).message);
    }
    if (this.client)
      this.art = new ArtLibrary(this.client.archive, config.ReplacementFolder, data, this.store);
    for (const channel of this.channels) {
      channel.look = (mob) => this.client?.mobGait(mob);
      channel.reactors = (map) =>
        this.client?.reactors(map) ?? data.mechanics?.maps[map]?.reactors ?? [];
      channel.reactorKind = (id) => this.client?.reactorKind(id) ?? data.mechanics?.templates[id];
    }
    this.edits = new WorldEdits(this);
    this.publications = new Publications(this);
  }
  channel(world: number, index: number) {
    return this.channels.find((ch) => ch.world.Id === world && ch.index === index);
  }
  /** Something in the world went wrong; the part it happened in was skipped and the rest carries on. */
  readonly failed = (where: string, error: unknown) => {
    this.metrics.failures++;
    console.error(where, error);
  };
  claim(account: Account, owner: symbol) {
    if (this.owners.has(account.id)) return false;
    this.owners.set(account.id, owner);
    return true;
  }
  release(account: Account, owner: symbol) {
    if (this.owners.get(account.id) === owner) this.owners.delete(account.id);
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
  start() {
    this.metrics.start(this, this.config.MetricsIntervalSeconds);
    this.store.start();
    return this;
  }
  /**
   * One step of the world's clock, TICKS times a second. The once-a-second work
   * is part of the same clock, with each channel taking a different step so that
   * it doesn't all fall in one.
   */
  step(now: number) {
    this.steps++;
    if (this.steps % TICKS === 0) {
      this.edits.tick(now);
      this.publications.tick(now);
    }
    this.channels.forEach((channel, i) => {
      if ((this.steps + i * 7) % TICKS === 0) channel.guard('Channel failed', () => channel.tick(now));
      channel.step(now);
    });
  }
  private savedAt = 0;
  /** Once a second, save what changed: after a step's frames are out, so that nobody waits for it. */
  save() {
    if (this.steps - this.savedAt < TICKS) return;
    this.savedAt = this.steps;
    this.store.commit();
  }
  close() {
    this.metrics.stop();
    this.art?.close();
    this.store.close();
    this.client?.close();
  }
}
