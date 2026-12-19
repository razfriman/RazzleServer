import { Metrics } from './metrics.ts';
import { createServer, type Server, type Socket, type AddressInfo } from 'node:net';
import { once } from 'node:events';
import type { Config } from '../config.ts';
import { loadData, type Data } from '../game/data.ts';
import { Social } from '../game/social.ts';
import { Channel } from '../game/field.ts';
import type { Character } from '../game/character.ts';
import { loadLoot } from '../game/loot.ts';
import { Store, type Account } from './store.ts';
import { Session } from './session.ts';
import { ProtocolError } from '../protocol/packet.ts';
import { ClientAssets } from '../wz/assets.ts';
import { LiveSettings } from './settings.ts';

export type Endpoint = { role: 'login' | 'shop' | 'channel'; port: number; channel?: Channel };
interface Ticket {
  account: Account;
  character: Character;
  host: string;
  target: Endpoint;
  channel: Channel;
  expires: number;
}

export class Runtime {
  readonly metrics = new Metrics();
  readonly config: Config;
  readonly data: Data;
  readonly store: Store;
  readonly endpoints: Endpoint[];
  readonly channels: Channel[] = [];
  /** Rates, ticker and rules administrators change in game. */
  readonly settings: LiveSettings;
  readonly shop: Endpoint;
  /** Art, sound and climbable terrain from the original client archive, when present. */
  readonly client?: ClientAssets;
  private readonly servers: Server[] = [];
  private readonly sessions = new Set<Session>();
  private readonly tasks = new Set<Promise<void>>();
  private readonly owners = new Map<number, Session | symbol | Ticket>();
  private readonly tickets = new Map<number, Ticket>();
  private timer?: NodeJS.Timeout;
  constructor(config: Config, data = loadData(config.CacheFolder)) {
    this.config = config;
    this.data = data;
    this.settings = new LiveSettings(config, this.channels);
    if (!data.maps.get(config.DefaultMapId)?.Portals.length) throw Error('Invalid DefaultMapId');
    const loot = loadLoot(config.CacheFolder, data, process.env.RAZZLE_DROP_SQL);
    this.shop = { role: 'shop', port: config.ShopPort };
    this.endpoints = [{ role: 'login', port: config.LoginPort }, this.shop];
    for (const world of config.Worlds) {
      const social = new Social();
      for (let i = 0; i < world.Channels; i++) {
        const channel = new Channel(world, i, data, loot, social);
        channel.settings = this.settings;
        this.endpoints.push({
          role: 'channel',
          port: config.ChannelPort + this.channels.length,
          channel,
        });
        this.channels.push(channel);
      }
    }
    this.store = new Store(config.Database);
    try {
      this.client = ClientAssets.open(config.ClientArchive);
    } catch (e) {
      console.warn('Ignoring client archive', config.ClientArchive, (e as Error).message);
    }
  }
  destination(world: number, index: number) {
    return this.endpoints.find((e) => e.channel?.world.Id === world && e.channel.index === index);
  }
  claim(account: Account, s: Session | symbol) {
    if (this.owners.has(account.id)) return false;
    this.owners.set(account.id, s);
    return true;
  }
  release(account: Account, s: Session | symbol) {
    if (this.owners.get(account.id) === s) this.owners.delete(account.id);
  }
  transfer(s: Session, account: Account, character: Character, target: Endpoint, channel: Channel) {
    if (
      this.owners.get(account.id) !== s ||
      character.account !== account.id ||
      character.world !== channel.world.Id
    )
      throw new ProtocolError('Invalid account transfer');
    const ticket = { account, character, target, channel, host: s.host, expires: Date.now() + 15000 };
    this.owners.set(account.id, ticket);
    this.tickets.set(character.id, ticket);
  }
  redeem(s: Session, id: number) {
    const t = this.tickets.get(id);
    if (!t || t.host !== s.host || t.target !== s.endpoint || t.expires <= Date.now())
      throw new ProtocolError('Invalid transfer');
    this.tickets.delete(id);
    this.owners.set(t.account.id, s);
    return t;
  }
  private tick() {
    const now = Date.now();
    for (const [id, t] of this.tickets)
      if (t.expires <= now) {
        t.channel.social.expire(id);
        this.tickets.delete(id);
        this.owners.delete(t.account.id);
      }
    for (const channel of this.channels) channel.tick(now);
    for (const session of this.sessions) session.tick(now);
  }
  snapshot() {
    const mem = process.memoryUsage();
    return {
      ...this.metrics.snapshot(),
      connections: this.sessions.size,
      pendingTransfers: this.tickets.size,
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
  private accept(socket: Socket, endpoint: Endpoint) {
    if (this.sessions.size >= this.config.MaxConnections) {
      this.metrics.rejected++;
      socket.destroy();
      return;
    }
    this.metrics.accepted++;
    const session = new Session(this, socket, endpoint);
    this.sessions.add(session);
    const task = session
      .run()
      .catch((e: unknown) => {
        if (e instanceof ProtocolError) this.metrics.protocolErrors++;
        if (
          !(e instanceof ProtocolError) &&
          !['ECONNRESET', 'EPIPE', 'ERR_STREAM_PREMATURE_CLOSE'].includes(
            (e as NodeJS.ErrnoException).code ?? '',
          )
        ) {
          this.metrics.failures++;
          console.error('Session failed', e);
        }
      })
      .finally(() => {
        this.sessions.delete(session);
        this.tasks.delete(task);
      });
    this.tasks.add(task);
  }
  async start(ephemeral = false) {
    try {
      for (const endpoint of this.endpoints) {
        const listener = createServer((socket) => this.accept(socket, endpoint));
        listener.listen(ephemeral ? 0 : endpoint.port, this.config.Bind);
        await once(listener, 'listening');
        this.servers.push(listener);
        endpoint.port = (listener.address() as AddressInfo).port;
      }
      this.metrics.start(this, this.config.MetricsIntervalSeconds);
      this.timer = setInterval(() => this.tick(), 1000);
      return this;
    } catch (e) {
      await this.close();
      throw e;
    }
  }
  async close() {
    clearInterval(this.timer);
    this.metrics.stop();
    const closing = this.servers.map((s) => new Promise<void>((resolve) => s.close(() => resolve())));
    for (const s of this.sessions) s.stop();
    await Promise.all([...closing, ...this.tasks]);
    this.store.close();
    this.client?.close();
  }
}
