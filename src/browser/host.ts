import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { readdirSync, readFileSync } from 'node:fs';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { WebSocketServer, WebSocket, type RawData } from 'ws';
import type { Runtime } from '../server/runtime.ts';
import type { Account } from '../server/store.ts';
import { createCharacter, type Character } from '../game/character.ts';
import type { Channel } from '../game/field.ts';
import { Player } from '../game/player.ts';
import { Adventure, appearance, lookKey } from './adventure.ts';
import { command, creationKeys, type Command, type Event } from './messages.ts';
import type { ClientAssets } from '../wz/assets.ts';
import { itemDetail } from './items.ts';
import { Portal } from '../server/portal.ts';
import { Limiter, type Visitor } from '../server/visitors.ts';
import { ProbeHub } from './probe.ts';
import { Responder, Shelf, type Answer } from './responses.ts';
import { TICKS } from '../client/physics.ts';
import { artModes, type ArtLibrary, type ArtMode } from '../server/art.ts';

/** What sessions need of the host: finding and ending one another. */
interface Hub {
  readonly build: string;
  /** Hand the game this ticket is for to the socket that shows it, if it is still going. */
  resume(ticket: string, session: BrowserSession): boolean;
  /** End whatever session has the account: whoever proves they own it gets it. */
  evict(account: number): boolean;
  /** Whether this visitor may try this account name again. */
  mayTry(visitor: Visitor, name: string): boolean;
  /** Note a failed try, or a new account, which costs the server as much. */
  tried(visitor: Visitor, name?: string): void;
}
class BrowserSession {
  private readonly runtime: Runtime;
  private readonly hub: Hub;
  private readonly visitor: Visitor;
  /** The connection the player is on now; a resumed game moves to a new one. */
  socket: WebSocket;
  private readonly token = Symbol('browser session');
  account?: Account;
  private player?: Player;
  private game?: Adventure;
  /** Picks this game up again after its connection drops. */
  ticket?: string;
  /** Set while the connection is lost: when to stop waiting for it (epoch ms). */
  until = 0;
  private budget = 100;
  private attempts = 0;
  private failures = 0;
  private alive = true;
  private pending?: Promise<void>;
  constructor(runtime: Runtime, socket: WebSocket, hub: Hub, visitor: Visitor) {
    this.runtime = runtime;
    this.socket = socket;
    this.hub = hub;
    this.visitor = visitor;
    const world = this.world;
    this.send({
      type: 'hello',
      world: world.Name,
      channels: world.Channels,
      register: runtime.config.EnableAutoRegister,
      build: hub.build,
    });
  }
  message(data: RawData, binary: boolean) {
    const { socket } = this;
    if (socket.readyState !== WebSocket.OPEN) return;
    const { metrics } = this.runtime;
    metrics.inbound++;
    metrics.inboundBytes += (data as Buffer).length ?? 0;
    try {
      if (binary || --this.budget < 0) {
        metrics.protocolErrors++;
        return socket.close(1008);
      }
      const input = command.safeParse(JSON.parse(data.toString()));
      if (!input.success) return this.error('Check your input and try again.');
      this.act(input.data);
    } catch (e) {
      if (!(e instanceof SyntaxError)) return this.failed('Browser message failed', e);
      metrics.protocolErrors++;
      socket.close(1007);
    }
  }
  /** Carry out a command, whole or not at all. */
  private act(msg: Command) {
    const { player } = this;
    // Moving changes nothing worth keeping a copy for.
    if (!player || msg.type === 'walk' || msg.type === 'climb') return this.route(msg);
    const undo = player.checkpoint();
    try {
      this.route(msg);
    } catch (e) {
      this.failed(`Command ${msg.type} failed`, e);
      if (this.player !== player) return;
      player.closeInteraction();
      undo();
      this.game?.changed();
      this.error('That did not work, so nothing was changed.');
    }
  }
  /** Note a failure. One is survivable; a connection that keeps failing is closed. */
  failed(where: string, error: unknown) {
    this.runtime.failed(where, error);
    if (++this.failures < 5) return;
    this.socket.close(1011, 'Too many failures');
    if (this.until) this.until = 1;
  }
  /** Tell this page that its account is now played from another. */
  replaced() {
    this.send({ type: 'kicked', text: 'You signed in from somewhere else.' });
    this.socket.close(1008, 'Signed in elsewhere');
  }
  pong() {
    this.alive = true;
  }
  /** The connection is gone: wait a while for it to come back, if there is a game to come back to. */
  pause() {
    const seconds = this.runtime.config.ReconnectSeconds;
    if (!this.game || !seconds) return false;
    this.until = Date.now() + seconds * 1000;
    this.game.pause();
    return true;
  }
  /** Carry on over a new connection. */
  resume(socket: WebSocket) {
    this.socket = socket;
    this.until = 0;
    this.budget = 100;
    this.alive = true;
    this.issue();
    this.game!.resume();
  }
  private issue() {
    this.ticket = randomBytes(24).toString('base64url');
    this.send({
      type: 'ticket',
      ticket: this.ticket,
      seconds: this.runtime.config.ReconnectSeconds,
    });
  }
  private get world() {
    return this.runtime.config.Worlds[0]!;
  }
  private send = (msg: Event, encoded?: string | Uint8Array) => {
    if (this.socket.readyState !== WebSocket.OPEN) return;
    const { metrics } = this.runtime;
    if (this.socket.bufferedAmount > 1024 * 1024) {
      metrics.slowReaders++;
      return this.socket.terminate();
    }
    const text = encoded ?? JSON.stringify(msg);
    metrics.outbound++;
    metrics.outboundBytes += text.length;
    this.socket.send(text);
  };
  private error(text: string) {
    this.send({ type: 'error', text });
  }
  private async login(input: Extract<Command, { type: 'login' }>) {
    if (++this.attempts > 8) return this.socket.close(1008, 'Too many login attempts');
    const { name, password, register } = input;
    if (!this.hub.mayTry(this.visitor, name))
      return this.error('Too many failed sign-ins. Try again in a few minutes.');
    const account = await this.runtime.store.login(
      name,
      password,
      register && this.runtime.config.EnableAutoRegister,
    );
    if (this.socket.readyState !== WebSocket.OPEN) return;
    if (account === 3) {
      const ban = this.runtime.store.banned(name);
      const until =
        !ban || ban.until === Infinity
          ? ''
          : ' until ' + new Date(ban.until).toUTCString().slice(5, 22) + ' UTC';
      return this.error('This account is banned' + until + (ban?.reason ? ': ' + ban.reason : '.'));
    }
    if (account === 4) this.hub.tried(this.visitor, name);
    else if (typeof account !== 'number' && account.fresh) this.hub.tried(this.visitor);
    if (typeof account === 'number')
      return this.error(
        account === 7 ? 'Server busy. Try again shortly.' : 'Check your account name and password.',
      );
    if (
      !this.runtime.claim(account, this.token) &&
      // A game going elsewhere, or waiting for a lost connection, gives way to its owner signing in anew.
      !(this.hub.evict(account.id) && this.runtime.claim(account, this.token))
    )
      return this.error('Account already in use.');
    this.account = account;
    this.list();
  }
  private list() {
    const characters = this.runtime.store.list(this.account!.id, this.world.Id).map((c) => ({
      id: c.id,
      name: c.name,
      level: c.level,
      style: appearance(c),
      look: lookKey(c),
      job: c.job,
      fame: c.fame,
      stats: [c.str, c.dex, c.int, c.luk] as [number, number, number, number],
    }));
    const options = (key: string) =>
      this.runtime.data.creation[
        `${this.account!.gender ? 'Female' : 'Male'}${key}` as keyof typeof this.runtime.data.creation
      ] as number[];
    // The same choices the create command makes: style picks the hair and top.
    const styles = [0, 1, 2].map((style) =>
      lookKey({
        skin: options('Skins')[0]!,
        face: options('Faces')[0]!,
        hair: options('Hairs')[style]! + options('HairColors')[0]!,
        items: ['Tops', 'Bottoms', 'Shoes', 'Weapons'].map((key, i) => ({
          id: options(key)[key === 'Tops' ? style : 0]!,
          slot: [-5, -6, -7, -11][i]!,
        })),
      }),
    );
    this.send({
      type: 'roster',
      characters,
      create: this.world.EnableCharacterCreation && characters.length < 3,
      styles,
      options: Object.fromEntries(creationKeys.map((key) => [key, options(key)])) as Record<
        (typeof creationKeys)[number],
        number[]
      >,
    });
  }
  private route(msg: Command) {
    if (!this.account) {
      if (msg.type === 'resume' && !this.pending) {
        if (!this.hub.resume(msg.ticket, this)) this.send({ type: 'expired' });
        return;
      }
      if (msg.type === 'login' && !this.pending) {
        this.pending = this.login(msg)
          .catch(() => this.error('Sign in failed.'))
          .finally(() => {
            this.pending = undefined;
          });
      }
      return;
    }
    if (msg.type === 'roster') {
      this.leave();
      return this.list();
    }
    if (msg.type === 'channel' && this.player) return this.change(this.player, msg.channel);
    if (this.game) return this.game.input(msg);
    const { store, data, config } = this.runtime;
    const account = this.account;
    if (msg.type === 'create' && this.world.EnableCharacterCreation) {
      const look = {} as Record<(typeof creationKeys)[number], number>;
      for (const [i, key] of creationKeys.entries()) {
        const options = data.creation[`${account.gender ? 'Female' : 'Male'}${key}`];
        const pick = msg.choice?.[i] ?? (key === 'Hairs' || key === 'Tops' ? msg.style : 0);
        const id = options[pick];
        if (id === undefined) return this.error('That look is unavailable.');
        look[key] = id;
      }
      const [str, dex, int, luk] = msg.stats ?? [7, 6, 6, 6];
      if (![str, dex, int, luk].every((n) => n >= 4 && n <= 13))
        return this.error('Those stats are unavailable.');
      const c = createCharacter(
        { name: msg.name, look, str, dex, int, luk },
        data,
        account.id,
        account.gender,
        this.world.Id,
        config.DefaultMapId,
      );
      if (!c || !store.create(c)) return this.error('That name is unavailable or the roster is full.');
      return this.list();
    }
    if (msg.type === 'delete') return this.erase(msg.id, msg.name);
    if (msg.type !== 'enter') return;
    const channel = this.runtime.channel(this.world.Id, msg.channel);
    const character = store.list(account.id, this.world.Id).find((c) => c.id === msg.id);
    if (!channel || !character) return this.error('Character or channel unavailable.');
    this.start(channel, character, { admin: !!account.admin, muted: account.muted });
  }
  /** Delete a character, once its name is typed out and nothing of others hangs on it. */
  private erase(id: number, name: string) {
    const { store } = this.runtime,
      { Id } = this.world;
    const c = store.list(this.account!.id, Id).find((c) => c.id === id);
    if (!c) return this.error('That character is gone already.');
    if (c.name.toLowerCase() !== name.trim().toLowerCase())
      return this.error("Type the character's name to delete it.");
    if (store.trading(id))
      return this.error(`Collect or take back what ${c.name} has at the Trading Post first.`);
    const left = this.runtime.channel(Id, 0)!.social.guilds.release(store, Id, id);
    if (!left.ok) return this.error(left.text);
    store.delete(this.account!.id, Id, id);
    this.list();
  }
  /** Carry on with the same character on another channel. */
  private change(player: Player, index: number) {
    const to = this.runtime.channel(this.world.Id, index);
    if (!to || to === player.channel) return;
    const refusal = player.stuckHere();
    if (refusal) return this.send({ type: 'notice', text: refusal });
    const baggage = player.baggage();
    player.leave(true);
    this.start(to, player.c, { admin: player.admin, muted: player.mutedUntil }, baggage);
  }
  /** Put a character into a channel and show it to the page. */
  private start(
    channel: Channel,
    character: Character,
    { admin, muted }: { admin: boolean; muted?: number },
    baggage?: ReturnType<Player['baggage']>,
  ) {
    const { store, config, channels } = this.runtime;
    const worldChannels = channels.filter((ch) => ch.world === this.world);
    const player = new Player({
      store,
      config,
      channel,
      character,
      admin,
      muted,
      kick: (text) => {
        this.send({ type: 'kicked', text });
        this.socket.close(1008, 'Disconnected by an administrator');
        // With no connection to close, stop waiting for one.
        if (this.until) this.until = 1;
      },
      send: (signal) => this.game?.receive(signal),
      announce: (signal) => {
        for (const ch of worldChannels) for (const other of ch.online.values()) other.send(signal);
      },
      lookup: (name) => {
        for (const ch of worldChannels) {
          const target = ch.online.get(name.toLowerCase());
          if (target) return target;
        }
      },
    });
    this.player = player;
    this.game = new Adventure(player, this.send, this.runtime.client);
    this.issue();
    player.join(baggage);
    this.game.snapshot();
  }
  /** Move this player. */
  tick(frame: number, now: number) {
    if (frame % TICKS === 0) this.budget = 100;
    if (frame % (60 * TICKS) === 0) this.failures = 0;
    if (frame % (15 * TICKS) === 0 && !this.until) {
      if (!this.alive) return this.socket.terminate();
      this.alive = false;
      this.socket.ping();
    }
    this.game?.step(now);
  }
  /** Send what this player sees, once everyone has moved this tick. */
  snapshot(frame: number, now: number) {
    if (!this.until) this.game?.snapshot(frame, now);
  }
  private leave() {
    const p = this.player;
    this.game = undefined;
    this.player = undefined;
    this.ticket = undefined;
    p?.leave();
  }
  async close() {
    try {
      this.leave();
    } finally {
      if (this.account) this.runtime.release(this.account, this.token);
    }
    await this.pending;
  }
}

// Answer /wz/ requests from the client archive. Paths are validated and only
// canvases, sounds and derived JSON are served, never raw archive bytes.
async function clientAsset(
  client: ClientAssets | undefined,
  url: string,
  art?: ArtLibrary,
): Promise<(Answer & { ours?: true }) | undefined> {
  const json = (value: unknown) =>
    value === undefined
      ? undefined
      : { type: 'application/json', body: Buffer.from(JSON.stringify(value)) };
  if (url === '/wz/status') return json({ available: !!client });
  if (!client) return;
  // ?art=new or ?art=mark picks our replacements over the client's own art.
  const query = url.indexOf('?');
  const mode = (new URLSearchParams(query < 0 ? '' : url.slice(query)).get('art') ??
    'original') as ArtMode;
  if (!artModes.includes(mode)) return;
  let path: string;
  try {
    path = decodeURIComponent(url.slice(4, query < 0 ? undefined : query));
  } catch {
    return;
  }
  if (!/^[\w .\-/]+$/.test(path) || path.includes('..')) return;
  let m: RegExpMatchArray | null;
  if (path === 'login.json') return json(client.login());
  if ((m = path.match(/^map\/(\d{1,9})\.json$/))) return json(client.map(Number(m[1])));
  if ((m = path.match(/^(mob|npc)\/(\d{1,7})\.json$/)))
    return json(client.life(m[1] as 'mob' | 'npc', Number(m[2])));
  if ((m = path.match(/^face\/(\d{5})\.json$/))) return json(client.faces(Number(m[1])));
  if ((m = path.match(/^icon\/(\d{1,8})\.json$/))) return json(client.icon(Number(m[1])));
  if ((m = path.match(/^skill\/(\d{1,8})\.json$/))) {
    const skill = client.skillArt(Number(m[1]));
    return skill && json(skill);
  }
  if ((m = path.match(/^look\/(\d{1,2})\.(\d{5})\.(\d{5})((?:\.\d{7}){0,16})\.json$/)))
    return json(
      client.look(
        Number(m[1]),
        Number(m[2]),
        Number(m[3]),
        m[4]!.split('.').filter(Boolean).map(Number),
      ),
    );
  if (
    (m = path.match(
      /^sound\/((?:Bgm\w*|Game|UI|Weapon|Mob|Skill|Item|Field|Object|Pet|Summon|Reactor|MiniGame)\/[\w /]+)\.mp3$/,
    ))
  ) {
    const [file, ...rest] = m[1]!.split('/');
    const wz = `Sound/${file}.img/${rest.join('/')}`;
    art?.seen(wz);
    const ours = art?.sound(wz, mode);
    if (ours) return { ...ours, ours: true };
    const body = client.sound(m[1]!);
    return body && { type: body.toString('latin1', 0, 4) === 'RIFF' ? 'audio/wav' : 'audio/mpeg', body };
  }
  if ((m = path.match(/^frames\/(.+\.img\/.+)\.json$/))) {
    const frames = client.frames(m[1]!);
    return frames.length ? json(frames) : undefined;
  }
  if ((m = path.match(/^png\/(.+\.img\/.+)$/))) {
    art?.seen(m[1]!);
    const ours = art?.image(m[1]!, mode);
    if (ours) return { ...ours, ours: true };
    const body = await client.png(m[1]!);
    return body && { type: 'image/png', body };
  }
}

// Serve a fixed manifest. No access to configuration, reference archives or saves.
export async function startBrowser(runtime: Runtime, port = runtime.config.WebPort) {
  const assets = new Map<
    string,
    { type: string; path: string; cache: string; answer?: Answer; links?: string }
  >();
  // The page's own code is checked for changes on every visit; pictures and the font keep for a while.
  function add(route: string, path: string, type: string) {
    assets.set(route, {
      type,
      path,
      cache: type.startsWith('text/') ? 'no-cache' : 'public, max-age=86400',
    });
  }
  add('/', 'web/index.html', 'text/html; charset=utf-8');
  const portal = runtime.config.EnableAdminPortal ? new Portal(runtime) : undefined;
  if (portal) {
    add('/admin', 'web/admin.html', 'text/html; charset=utf-8');
    add('/admin.css', 'web/admin.css', 'text/css');
    add('/admin.js', 'dist/client/admin.js', 'text/javascript');
  }
  add('/style.css', 'web/style.css', 'text/css');
  add('/woods.webp', 'web/woods.webp', 'image/webp');
  add(
    '/nunito.woff2',
    'node_modules/@fontsource-variable/nunito/files/nunito-latin-wght-normal.woff2',
    'font/woff2',
  );
  add('/valley.webp', 'web/valley.webp', 'image/webp');
  add('/logo.webp', 'web/logo.webp', 'image/webp');
  add('/icon.webp', 'web/icon.webp', 'image/webp');
  // Every module of the browser build; the portal's own script only with the portal.
  let modules: string[] = [];
  try {
    modules = readdirSync('dist/client').filter((f) => f.endsWith('.js') && f !== 'admin.js');
  } catch {
    // Without a build the page loads nothing but the HTML; pnpm build makes one.
  }
  for (const file of modules) add('/' + file, 'dist/client/' + file, 'text/javascript');
  // Fetch every module at once, rather than each as another is found to import it.
  assets.get('/')!.links = modules.map((f) => `</${f}>; rel=modulepreload`).join(', ');
  // The page's code is read now, so everyone gets one version until a restart,
  // and named, so a page left open across an update knows to reload.
  const version = createHash('sha1');
  for (const asset of assets.values()) {
    if (!asset.type.startsWith('text/')) continue;
    try {
      const body = readFileSync(asset.path);
      asset.answer = { type: asset.type, body };
      version.update(body);
    } catch {
      // Missing until built; asking for it says so.
    }
  }
  const build = version.digest('base64url').slice(0, 12);
  // The probe lets a page evaluate test predicates, so only then may scripts use eval.
  const probe = runtime.config.EnableProbe ? new ProbeHub(runtime, () => address.port) : undefined;
  const security = {
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy':
      // Stand-in icons are drawn by the page, which hands them out as blobs.
      "default-src 'self'; img-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'" +
      (probe ? "; script-src 'self' 'unsafe-eval'" : ''),
  };
  const responder = new Responder(security);
  /** Requests for client art, by visitor: enough for several busy maps at once, then a steady flow. */
  const artwork = new Limiter(4000, 100);
  /** Derived JSON as last sent: making a map's anew takes longer than sending it. */
  const documents = new Shelf<Answer>(32 * 1024 * 1024);
  const http = createServer((req, res) => {
    const url = req.url ?? '';
    const send = (answer: Answer, cache: string, extra?: Record<string, string>) =>
      responder.send(req, res, answer, cache, extra).catch((e) => {
        console.error('Response failed', url, e);
        res.destroy();
      });
    if (url === '/debug' || url.startsWith('/debug/') || url.startsWith('/debug?')) {
      if (!probe) return res.writeHead(404).end();
      if (!probe.allowed(req, allowedHost(req.headers.host ?? ''))) return res.writeHead(403).end();
      if (probe.handle(req, res)) return;
    }
    if (portal && url.startsWith('/admin')) {
      // The portal answers only on this machine's own names (or listed proxy
      // names), like the game connection, so other sites cannot reach it.
      if (!allowedHost(req.headers.host ?? '')) return res.writeHead(403).end();
      if (url === '/admin/') return res.writeHead(308, { Location: '/admin' }).end();
      if (portal.handle(req, res, new URL(url, 'http://portal'))) return;
    }
    if (req.method === 'GET' && url.startsWith('/wz/')) {
      const visitor = runtime.visitors.of(req);
      if (!visitor.local && !artwork.take(visitor.key))
        return res.writeHead(429, { 'Retry-After': String(artwork.wait(visitor.key)) }).end();
      const serve = async () => {
        const found = documents.get(url) ?? (await clientAsset(runtime.client, url, runtime.art));
        if (!found) return void res.writeHead(404).end();
        const json = found.type === 'application/json';
        if (json && !url.includes('?')) documents.set(url, found);
        await send(
          found,
          // Derived JSON follows server changes. Replacements can be redrawn, so
          // those are checked again often. The client's own art never changes,
          // but may be replaced: it shows at once while the browser checks.
          json
            ? 'no-cache'
            : 'ours' in found
              ? 'private, max-age=60'
              : `private, max-age=${url.includes('?art=') ? 60 : 86400}, stale-while-revalidate=604800`,
        );
      };
      return void serve().catch((e) => {
        console.error('Client asset failed', url, e);
        if (!res.headersSent) res.writeHead(500);
        res.end();
      });
    }
    const json = (value: unknown) => ({
      type: 'application/json',
      body: Buffer.from(JSON.stringify(value)),
    });
    const item = req.method === 'GET' && /^\/item\/(\d{1,9})\.json$/.exec(url);
    if (item) {
      const detail = itemDetail(runtime.data, runtime.client, Number(item[1]));
      if (!detail) return res.writeHead(404).end();
      return void send(json(detail), 'no-cache');
    }
    const skill = req.method === 'GET' && /^\/skill\/(\d{1,9})\.json$/.exec(url);
    if (skill) {
      const id = Number(skill[1]);
      const levels = runtime.data.skills.get(id);
      if (!levels) return res.writeHead(404).end();
      const text = runtime.client?.skillText(id);
      return void send(
        json({
          id,
          name: runtime.data.names.Skills[id] ?? 'Skill ' + id,
          max: Object.keys(levels).length,
          ...(text?.desc && { desc: text.desc }),
          levels: text?.levels ?? {},
        }),
        'private, max-age=3600',
      );
    }
    // A query string (such as ?probe=name) does not change which file is served.
    const asset = assets.get(url.split('?')[0]!);
    if (req.method !== 'GET' || !asset) return res.writeHead(404).end();
    try {
      asset.answer ??= { type: asset.type, body: readFileSync(asset.path) };
    } catch {
      res.writeHead(503).end('Missing browser assets. Run pnpm build.');
      return;
    }
    void send(asset.answer, asset.cache, asset.links ? { Link: asset.links } : undefined);
  });
  const ws = new WebSocketServer({ noServer: true, maxPayload: 2048, perMessageDeflate: false });
  const sockets = new Map<WebSocket, BrowserSession>();
  /** What each one writes to. */
  const pipes = new Map<WebSocket, Duplex>();
  /** Every session, those waiting for a lost connection included. */
  const sessions = new Set<BrowserSession>();
  const closing = new Set<Promise<void>>();
  let stopping = false;
  function end(session: BrowserSession) {
    if (!sessions.delete(session)) return;
    const task = session
      .close()
      .catch((e) => console.error('Browser disconnect failed', e))
      .finally(() => closing.delete(task));
    closing.add(task);
  }
  // Sign-ins are limited by visitor and account name, so a password cannot be
  // guessed at by opening one connection after another, and by visitor alone,
  // so nobody works through a list of names or fills the server with accounts.
  const perName = new Limiter(10, 1 / 30),
    perVisitor = new Limiter(20, 1 / 30);
  /** Open connections of each visitor. */
  const lines = new Map<string, number>();
  const hub: Hub = {
    build,
    resume(ticket, session) {
      const old = [...sessions].find((s) => s.ticket === ticket);
      if (!old) return false;
      // The old connection may look alive for a while after its browser has gone.
      const { socket } = session,
        lost = old.socket;
      sockets.delete(lost);
      lost.terminate();
      sessions.delete(session);
      sockets.set(socket, old);
      old.resume(socket);
      return true;
    },
    evict(account) {
      const old = [...sessions].find((s) => s.account?.id === account);
      if (!old) return false;
      sockets.delete(old.socket);
      old.replaced();
      end(old);
      return true;
    },
    mayTry: ({ key, local }, name) =>
      perName.allows(key + ' ' + name.toLowerCase()) && (local || perVisitor.allows(key)),
    tried({ key, local }, name) {
      if (name) perName.spend(key + ' ' + name.toLowerCase());
      if (!local) perVisitor.spend(key);
    },
  };
  http.on('upgrade', (req, socket, head) => {
    const host = req.headers.host ?? '';
    const origin = req.headers.origin;
    if (
      probe &&
      req.url === '/probe' &&
      probe.allowed(req, allowedHost(host)) &&
      (origin === 'http://' + host || origin === 'https://' + host)
    )
      return probe.upgrade(req, socket, head);
    const visitor = runtime.visitors.of(req);
    if (
      req.url !== '/play' ||
      (!visitor.local && (lines.get(visitor.key) ?? 0) >= runtime.config.MaxConnectionsPerVisitor) ||
      !allowedHost(host) ||
      (origin !== 'http://' + host && origin !== 'https://' + host) ||
      sockets.size >= runtime.config.MaxConnections
    ) {
      runtime.metrics.rejected++;
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    runtime.metrics.accepted++;
    ws.handleUpgrade(req, socket, head, (client) => {
      const session = new BrowserSession(runtime, client, hub, visitor);
      lines.set(visitor.key, (lines.get(visitor.key) ?? 0) + 1);
      sockets.set(client, session);
      pipes.set(client, socket);
      sessions.add(session);
      // A resumed game moves between sockets, so each asks whose it is now.
      client.on('message', (data, binary) => sockets.get(client)?.message(data, binary));
      client.on('pong', () => sockets.get(client)?.pong());
      client.on('error', () => client.terminate());
      client.once('close', (code) => {
        const left = lines.get(visitor.key)! - 1;
        if (left) lines.set(visitor.key, left);
        else lines.delete(visitor.key);
        const owner = sockets.get(client);
        sockets.delete(client);
        pipes.delete(client);
        if (!owner) return;
        // 1006: the connection was lost, rather than closed by either side.
        if (code === 1006 && !stopping && owner.pause()) return;
        end(owner);
      });
    });
  });
  http.listen(port, runtime.config.Bind);
  await once(http, 'listening');
  const address = http.address() as AddressInfo;
  // Only same-origin pages may open a game connection. On a loopback address
  // the Host must also be this machine (or a listed proxy name), which keeps
  // other sites from reaching the game through DNS rebinding.
  const loopback = runtime.config.Bind.startsWith('127.');
  const local = new Set(['127.0.0.1', 'localhost', ...runtime.config.PublicHosts]);
  function allowedHost(host: string) {
    if (!host) return false;
    if (!loopback) return true;
    const at = host.lastIndexOf(':');
    const name = at > 0 ? host.slice(0, at) : host;
    return (
      runtime.config.PublicHosts.includes(name) ||
      (local.has(name) && host === `${name}:${address.port}`)
    );
  }
  let frame = 0,
    shown = 0;
  // The world moves in even steps of real time. When the process falls behind,
  // it catches up by a few steps rather than slowing everyone down.
  const step = 1000 / TICKS,
    clock = () => performance.timeOrigin + performance.now();
  let due = clock() + step;
  const each = (work: (session: BrowserSession) => void) => {
    for (const session of [...sessions])
      try {
        work(session);
      } catch (e) {
        session.failed('Browser tick failed', e);
      }
  };
  /** Run a tick's work, then send all that it wrote to each player in one go. */
  function together(work: () => void) {
    const held = [...pipes.values()];
    for (const pipe of held) pipe.cork();
    try {
      work();
    } finally {
      for (const pipe of held) pipe.uncork();
    }
  }
  function advance() {
    together(ticks);
    runtime.save();
    timer = setTimeout(advance, Math.max(0, due - clock()));
  }
  function ticks() {
    if (clock() - due > step * 6) due = clock();
    let moved = false;
    for (; clock() >= due - 1; due += step) {
      frame++;
      moved = true;
      const now = Date.now();
      runtime.step(now);
      each((session) => {
        if (session.until && session.until <= now) end(session);
        else session.tick(frame, now);
      });
    }
    // Everything moves first, then each field's frame is built once and sent.
    if (moved) {
      shown++;
      each((session) => session.snapshot(shown, due - step));
    }
  }
  let timer = setTimeout(advance, step);
  return {
    port: address.port,
    probe,
    async close() {
      stopping = true;
      clearTimeout(timer);
      await probe?.shutdown();
      const stopped = new Promise<void>((resolve) => http.close(() => resolve()));
      const finished = new Promise<void>((resolve) => ws.close(() => resolve()));
      for (const session of [...sessions]) if (session.until) end(session);
      for (const client of sockets.keys()) client.terminate();
      await Promise.all([finished, stopped]);
      await Promise.all(closing);
    },
  };
}
