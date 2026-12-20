import { createServer } from 'node:http';
import { readdirSync, readFileSync } from 'node:fs';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, WebSocket } from 'ws';
import type { Runtime } from '../server/runtime.ts';
import type { Account } from '../server/store.ts';
import { Reader, Writer } from '../protocol/packet.ts';
import { createCharacter } from '../game/character.ts';
import { Player } from '../game/player.ts';
import { Adventure, appearance, lookKey } from './adventure.ts';
import { command, creationKeys, type Command, type Event } from './messages.ts';
import type { ClientAssets } from '../wz/assets.ts';
import { itemDetail } from './items.ts';
import { Portal } from '../server/portal.ts';
import { ProbeHub } from './probe.ts';
import { artModes, type ArtLibrary, type ArtMode } from '../server/art.ts';

class BrowserSession {
  private readonly runtime: Runtime;
  private readonly socket: WebSocket;
  private readonly token = Symbol('browser session');
  private account?: Account;
  private player?: Player;
  private game?: Adventure;
  private budget = 100;
  private attempts = 0;
  private alive = true;
  private pending?: Promise<void>;
  constructor(runtime: Runtime, socket: WebSocket) {
    this.runtime = runtime;
    this.socket = socket;
    socket.on('message', (data, binary) => {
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
        this.route(input.data);
      } catch (e) {
        if (e instanceof SyntaxError) metrics.protocolErrors++;
        else {
          metrics.failures++;
          console.error('Browser message failed', e);
        }
        socket.close(1007);
      }
    });
    socket.on('error', () => socket.terminate());
    socket.on('pong', () => {
      this.alive = true;
    });
    const world = this.world;
    this.send({
      type: 'hello',
      world: world.Name,
      channels: world.Channels,
      register: runtime.config.EnableAutoRegister,
    });
  }
  private get world() {
    return this.runtime.config.Worlds[0]!;
  }
  private send = (msg: Event, encoded?: string) => {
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
    if (typeof account === 'number')
      return this.error(
        account === 7 ? 'Server busy. Try again shortly.' : 'Check your account name and password.',
      );
    if (!this.runtime.claim(account, this.token)) return this.error('Account already in use.');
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
          quantity: 1,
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
    if (this.game) return this.game.input(msg);
    const { store, data, config, channels } = this.runtime;
    const account = this.account;
    if (msg.type === 'create' && this.world.EnableCharacterCreation) {
      const w = new Writer().string(msg.name);
      for (const [i, key] of creationKeys.entries()) {
        const options = data.creation[`${account.gender ? 'Female' : 'Male'}${key}`];
        const pick = msg.choice?.[i] ?? (key === 'Hairs' || key === 'Tops' ? msg.style : 0);
        const id = options[pick];
        if (id === undefined) return this.error('That look is unavailable.');
        w.i32(id);
      }
      const [str, dex, int, luk] = msg.stats ?? [7, 6, 6, 6];
      if (![str, dex, int, luk].every((n) => n >= 4 && n <= 13))
        return this.error('Those stats are unavailable.');
      const c = createCharacter(
        new Reader(w.u8(str).u8(dex).u8(int).u8(luk).build()),
        data,
        account.id,
        account.gender,
        this.world.Id,
        config.DefaultMapId,
      );
      if (!c || !store.create(c)) return this.error('That name is unavailable or the roster is full.');
      return this.list();
    }
    if (msg.type !== 'enter') return;
    const channel = this.runtime.channel(this.world.Id, msg.channel);
    const character = store.list(account.id, this.world.Id).find((c) => c.id === msg.id);
    if (!channel || !character) return this.error('Character or channel unavailable.');
    const worldChannels = channels.filter((ch) => ch.world === this.world);
    const player = new Player({
      store,
      config,
      channel,
      character,
      admin: !!account.admin,
      muted: account.muted,
      kick: (text) => {
        this.send({ type: 'kicked', text });
        this.socket.close(1008, 'Disconnected by an administrator');
      },
      send: (packet) => this.game?.receive(packet),
      announce: (packet) => {
        for (const ch of worldChannels) for (const other of ch.online.values()) other.send(packet);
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
    player.join();
    this.game.snapshot();
  }
  /** Move this player and, if it controls the field, its monsters. */
  tick(frame: number, now: number) {
    if (frame % 30 === 0) this.budget = 100;
    if (frame % 450 === 0) {
      if (!this.alive) return this.socket.terminate();
      this.alive = false;
      this.socket.ping();
    }
    this.game?.step(now);
  }
  /** Send what this player sees, once everyone has moved this tick. */
  snapshot(frame: number) {
    this.game?.snapshot(frame);
  }
  private leave() {
    const p = this.player;
    this.game = undefined;
    this.player = undefined;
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
function clientAsset(client: ClientAssets | undefined, url: string, art?: ArtLibrary) {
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
    if (ours) return ours;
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
    if (ours) return ours;
    const body = client.png(m[1]!);
    return body && { type: 'image/png', body };
  }
}

// Serve a fixed manifest. No access to configuration, reference archives or saves.
export async function startBrowser(runtime: Runtime, port = runtime.config.WebPort) {
  const assets = new Map<string, { type: string; path: string; body?: Buffer }>();
  function add(route: string, path: string, type: string) {
    assets.set(route, { type, path });
  }
  add('/', 'web/index.html', 'text/html; charset=utf-8');
  const portal = runtime.config.EnableAdminPortal ? new Portal(runtime) : undefined;
  if (portal) {
    add('/admin', 'web/admin.html', 'text/html; charset=utf-8');
    add('/admin.css', 'web/admin.css', 'text/css');
    add('/admin.js', 'dist/client/admin.js', 'text/javascript');
  }
  add('/style.css', 'web/style.css', 'text/css');
  add('/woods.png', 'web/woods.png', 'image/png');
  add(
    '/nunito.woff2',
    'node_modules/@fontsource-variable/nunito/files/nunito-latin-wght-normal.woff2',
    'font/woff2',
  );
  add('/valley.png', 'web/valley.png', 'image/png');
  add('/logo.png', 'docs/brand/razzle-logo.png', 'image/png');
  add('/icon.png', 'docs/brand/razzle-icon.png', 'image/png');
  // Every module of the browser build; the portal's own script only with the portal.
  let modules: string[] = [];
  try {
    modules = readdirSync('dist/client').filter((f) => f.endsWith('.js') && f !== 'admin.js');
  } catch {
    // Without a build the page loads nothing but the HTML; pnpm build makes one.
  }
  for (const file of modules) add('/' + file, 'dist/client/' + file, 'text/javascript');
  // The probe lets a page evaluate test predicates, so only then may scripts use eval.
  const probe = runtime.config.EnableProbe ? new ProbeHub(runtime, () => address.port) : undefined;
  const security = {
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy':
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'" +
      (probe ? "; script-src 'self' 'unsafe-eval'" : ''),
  };
  const http = createServer((req, res) => {
    const url = req.url ?? '';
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
      let found: { type: string; body: Buffer } | undefined;
      try {
        found = clientAsset(runtime.client, url, runtime.art);
      } catch (e) {
        console.error('Client asset failed', url, e);
        return res.writeHead(500).end();
      }
      if (!found) return res.writeHead(404).end();
      res.writeHead(200, {
        'Content-Type': found.type,
        // Derived JSON follows server changes. Canvas and sound bytes are stable;
        // replacements can be redrawn, so those are checked again often.
        'Cache-Control':
          found.type === 'application/json'
            ? 'no-cache'
            : url.includes('?art=')
              ? 'private, max-age=60'
              : 'private, max-age=3600',
        ...security,
      });
      return res.end(found.body);
    }
    const item = req.method === 'GET' && /^\/item\/(\d{1,9})\.json$/.exec(url);
    if (item) {
      const detail = itemDetail(runtime.data, runtime.client, Number(item[1]));
      if (!detail) return res.writeHead(404).end();
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache',
        ...security,
      });
      return res.end(JSON.stringify(detail));
    }
    const skill = req.method === 'GET' && /^\/skill\/(\d{1,9})\.json$/.exec(url);
    if (skill) {
      const id = Number(skill[1]);
      const levels = runtime.data.skills.get(id);
      if (!levels) return res.writeHead(404).end();
      const text = runtime.client?.skillText(id);
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'private, max-age=3600',
        ...security,
      });
      return res.end(
        JSON.stringify({
          id,
          name: runtime.data.names.Skills[id] ?? 'Skill ' + id,
          max: Object.keys(levels).length,
          ...(text?.desc && { desc: text.desc }),
          levels: text?.levels ?? {},
        }),
      );
    }
    // A query string (such as ?probe=name) does not change which file is served.
    const asset = assets.get(url.split('?')[0]!);
    if (req.method !== 'GET' || !asset) return res.writeHead(404).end();
    try {
      asset.body ??= readFileSync(asset.path);
    } catch {
      res.writeHead(503).end('Missing browser assets. Run pnpm build.');
      return;
    }
    res.writeHead(200, { 'Content-Type': asset.type, ...security });
    res.end(asset.body);
  });
  const ws = new WebSocketServer({ noServer: true, maxPayload: 2048, perMessageDeflate: false });
  const sessions = new Map<WebSocket, BrowserSession>();
  const closing = new Set<Promise<void>>();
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
    if (
      req.url !== '/play' ||
      !allowedHost(host) ||
      (origin !== 'http://' + host && origin !== 'https://' + host) ||
      sessions.size >= runtime.config.MaxConnections
    ) {
      runtime.metrics.rejected++;
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    runtime.metrics.accepted++;
    ws.handleUpgrade(req, socket, head, (client) => {
      const session = new BrowserSession(runtime, client);
      sessions.set(client, session);
      client.once('close', () => {
        sessions.delete(client);
        const task = session
          .close()
          .catch((e) => console.error('Browser disconnect failed', e))
          .finally(() => closing.delete(task));
        closing.add(task);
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
  let frame = 0;
  const timer = setInterval(() => {
    frame++;
    const now = Date.now();
    // Everyone moves first, then each field's frame is built once and sent.
    for (const step of [
      (session: BrowserSession) => session.tick(frame, now),
      (session: BrowserSession) => session.snapshot(frame),
    ])
      for (const [client, session] of sessions) {
        if (client.readyState !== WebSocket.OPEN) continue;
        try {
          step(session);
        } catch (e) {
          console.error('Browser tick failed', e);
          client.terminate();
        }
      }
  }, 1000 / 30);
  return {
    port: address.port,
    probe,
    async close() {
      clearInterval(timer);
      await probe?.shutdown();
      const stopped = new Promise<void>((resolve) => http.close(() => resolve()));
      const finished = new Promise<void>((resolve) => ws.close(() => resolve()));
      for (const client of sessions.keys()) client.terminate();
      await Promise.all([finished, stopped]);
      await Promise.all(closing);
    },
  };
}
