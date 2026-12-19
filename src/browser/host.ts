import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, WebSocket } from 'ws';
import type { Runtime } from '../server/runtime.ts';
import type { Account } from '../server/store.ts';
import { Reader, Writer } from '../protocol/packet.ts';
import { createCharacter } from '../game/character.ts';
import { Player } from '../game/player.ts';
import { Adventure, appearance } from './adventure.ts';
import { command, type Command, type Event } from './messages.ts';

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
      try {
        if (binary || --this.budget < 0) return socket.close(1008);
        const input = command.safeParse(JSON.parse(data.toString()));
        if (!input.success) return this.error('Check your input and try again.');
        this.route(input.data);
      } catch {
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
    if (this.socket.bufferedAmount > 1024 * 1024) return this.socket.terminate();
    this.socket.send(encoded ?? JSON.stringify(msg));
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
    if (typeof account === 'number')
      return this.error(
        account === 7 ? 'Server busy. Try again shortly.' : 'Check your account name and password.',
      );
    if (!this.runtime.claim(account, this.token)) return this.error('Account already in use.');
    this.account = account;
    this.list();
  }
  private list() {
    const characters = this.runtime.store
      .list(this.account!.id, this.world.Id)
      .map((c) => ({ id: c.id, name: c.name, level: c.level, style: appearance(c) }));
    this.send({
      type: 'roster',
      characters,
      create: this.world.EnableCharacterCreation && characters.length < 3,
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
      for (const key of [
        'Faces',
        'Hairs',
        'HairColors',
        'Skins',
        'Tops',
        'Bottoms',
        'Shoes',
        'Weapons',
      ] as const) {
        const options = data.creation[`${account.gender ? 'Female' : 'Male'}${key}`];
        w.i32(options[key === 'Hairs' || key === 'Tops' ? msg.style : 0]!);
      }
      const c = createCharacter(
        new Reader(w.u8(7).u8(6).u8(6).u8(6).build()),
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
    const channel = this.runtime.destination(this.world.Id, msg.channel)?.channel;
    const character = store.list(account.id, this.world.Id).find((c) => c.id === msg.id);
    if (!channel || !character) return this.error('Character or channel unavailable.');
    const worldChannels = channels.filter((ch) => ch.world === this.world);
    const player = new Player({
      store,
      config,
      channel,
      character,
      admin: !!account.admin,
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
    this.game = new Adventure(player, this.send);
    player.join();
    this.game.snapshot();
  }
  tick(frame: number, now: number) {
    if (frame % 30 === 0) this.budget = 100;
    if (frame % 450 === 0) {
      if (!this.alive) return this.socket.terminate();
      this.alive = false;
      this.socket.ping();
    }
    this.game?.step(now);
    if (frame % 2 === 0) this.game?.snapshot();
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

// Serve a fixed manifest. No access to configuration, reference archives or saves.
export async function startBrowser(runtime: Runtime, port = 3000) {
  const assets = new Map<string, { type: string; path: string; body?: Buffer }>();
  function add(route: string, path: string, type: string) {
    assets.set(route, { type, path });
  }
  add('/', 'web/index.html', 'text/html; charset=utf-8');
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
  for (const name of ['main', 'scene', 'sprites', 'sound'])
    add('/' + name + '.js', 'dist/client/' + name + '.js', 'text/javascript');
  const http = createServer((req, res) => {
    const asset = assets.get(req.url ?? '');
    if (req.method !== 'GET' || !asset) return res.writeHead(404).end();
    try {
      asset.body ??= readFileSync(asset.path);
    } catch {
      res.writeHead(503).end('Missing browser assets. Run pnpm build.');
      return;
    }
    res.writeHead(200, {
      'Content-Type': asset.type,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
    });
    res.end(asset.body);
  });
  const ws = new WebSocketServer({ noServer: true, maxPayload: 2048, perMessageDeflate: false });
  const sessions = new Map<WebSocket, BrowserSession>();
  const closing = new Set<Promise<void>>();
  http.on('upgrade', (req, socket, head) => {
    const host = req.headers.host;
    const targets = [`127.0.0.1:${address.port}`, `localhost:${address.port}`];
    if (
      req.url !== '/play' ||
      !host ||
      !targets.includes(host) ||
      req.headers.origin !== 'http://' + host ||
      sessions.size >= runtime.config.MaxConnections
    ) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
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
  http.listen(port, '127.0.0.1');
  await once(http, 'listening');
  const address = http.address() as AddressInfo;
  let frame = 0;
  const timer = setInterval(() => {
    frame++;
    const now = Date.now();
    for (const [client, session] of sessions) {
      if (client.readyState !== WebSocket.OPEN) continue;
      try {
        session.tick(frame, now);
      } catch (e) {
        console.error('Browser tick failed', e);
        client.terminate();
      }
    }
  }, 1000 / 30);
  return {
    port: address.port,
    async close() {
      clearInterval(timer);
      const stopped = new Promise<void>((resolve) => http.close(() => resolve()));
      const finished = new Promise<void>((resolve) => ws.close(() => resolve()));
      for (const client of sessions.keys()) client.terminate();
      await Promise.all([finished, stopped]);
      await Promise.all(closing);
    },
  };
}
