// The probe: a local-only window into every browser client, for building and
// testing without reading pixels. With EnableProbe on (or RAZZLE_PROBE=1),
// each page opens a /probe socket next to its game connection. Through it the
// server can ask a page for its whole game state as drawn, its recent events,
// to run scripted actions (keys, clicks, chat, raw commands) or for a
// screenshot. The server can also start headless clients of its own, signed
// in to admin accounts of their own, in Chrome through playwright-core.
//
// Everything is reached over HTTP under /debug, from this machine only:
//   GET    /debug                  every client, in brief
//   POST   /debug/spawn            start headless clients: { count, name, admin, map, headful, width, height, scale }
//   GET    /debug/server/:name     the server's own view of a character and its map
//   GET    /debug/:id              one client's whole state; ?only=field,ui for some of it
//   GET    /debug/:id/events       what the server sent it: ?since=n&types=stats,notice&limit=50
//   POST   /debug/:id              run actions: one, a list, or { actions: [...] }
//   POST   /debug/all              run the same actions on every client at once
//   GET    /debug/:id/screenshot   a PNG of the page (the field canvas alone for pages not started here)
//   GET    /debug/:id/watch        its state as server-sent events, ?hz=2
//   DELETE /debug/:id              close a client started here
import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import type { Duplex } from 'node:stream';
import WebSocket, { WebSocketServer } from 'ws';
import type { Runtime } from '../server/runtime.ts';
import { PartyQuest } from '../game/partyquest.ts';

/** What the list shows for each client, pushed by the page about once a second. */
export interface ProbeSummary {
  screen: string;
  name?: string;
  level?: number;
  map?: number;
  place?: string;
  hp?: number;
  maxHp?: number;
}
type Page = import('playwright-core').Page;
type Browser = import('playwright-core').Browser;
interface Client {
  id: string;
  socket: WebSocket;
  headless: boolean;
  since: number;
  summary: ProbeSummary;
  page?: Page;
}
interface Waiting {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}
export interface SpawnOptions {
  count?: number;
  /** A character name, or a prefix numbered when count is over one. */
  name?: string;
  admin?: boolean;
  /** 0 for male, 1 for female, or 'mixed' to alternate, starting with male. New characters only. */
  gender?: 0 | 1 | 'mixed';
  map?: number;
  headful?: boolean;
  width?: number;
  height?: number;
  /** Device pixels for each CSS pixel, as 2 on a Retina screen. */
  scale?: number;
}

const loopback = (address = '') =>
  address === '::1' || address.startsWith('127.') || address.startsWith('::ffff:127.');

export class ProbeHub {
  private readonly clients = new Map<string, Client>();
  private readonly waiting = new Map<number, Waiting>();
  private readonly arrivals = new Map<string, (c: Client) => void>();
  private readonly sockets = new WebSocketServer({
    noServer: true,
    maxPayload: 32 * 1024 * 1024,
    perMessageDeflate: false,
  });
  private browsers = new Map<boolean, Promise<Browser>>();
  private next = 1;
  private named = 0;
  private secret?: Buffer;
  private readonly runtime: Runtime;
  private readonly port: () => number;
  constructor(runtime: Runtime, port: () => number) {
    this.runtime = runtime;
    this.port = port;
  }
  /**
   * May this request use the probe? Only from this machine, to an allowed
   * host, and never through a proxy: a tunnel or reverse proxy on this
   * machine connects from a loopback address too, but adds its own headers.
   */
  allowed(req: IncomingMessage, hostAllowed: boolean) {
    const h = req.headers;
    const proxied = !!(
      h['x-forwarded-for'] ||
      h['cf-connecting-ip'] ||
      h['forwarded'] ||
      h['x-real-ip']
    );
    return hostAllowed && !proxied && loopback(req.socket.remoteAddress);
  }
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    this.sockets.handleUpgrade(req, socket, head, (ws) => this.accept(ws));
  }
  private accept(socket: WebSocket) {
    let client: Client | undefined;
    socket.on('message', (raw) => {
      let msg: {
        type?: string;
        id?: string;
        headless?: boolean;
        summary?: ProbeSummary;
        req?: number;
        ok?: boolean;
        value?: unknown;
        error?: string;
      };
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (msg.type === 'hello' && !client) {
        const asked = typeof msg.id === 'string' && /^[a-z0-9_-]{1,32}$/i.test(msg.id) ? msg.id : '';
        // A page that reloads keeps its name; a second open page asking for a taken name gets a fresh one.
        const taken = asked ? this.clients.get(asked) : undefined;
        const free = !taken || taken.socket.readyState !== WebSocket.OPEN;
        let id = asked && free ? asked : '';
        while (!id || (this.clients.has(id) && id !== asked)) id = 'b' + this.named++;
        client = {
          id,
          socket,
          headless: !!msg.headless,
          since: Date.now(),
          summary: { screen: 'loading' },
          page: this.pages.get(id),
        };
        this.clients.set(id, client);
        socket.send(JSON.stringify({ type: 'welcome', id }));
        this.arrivals.get(id)?.(client);
        return;
      }
      if (!client) return;
      if (msg.type === 'summary' && msg.summary) client.summary = msg.summary;
      if (msg.type === 'reply' && typeof msg.req === 'number') {
        const w = this.waiting.get(msg.req);
        if (!w) return;
        this.waiting.delete(msg.req);
        clearTimeout(w.timer);
        if (msg.ok) w.resolve(msg.value);
        else w.reject(new Error(msg.error ?? 'The page could not do that.'));
      }
    });
    socket.on('close', () => {
      if (client && this.clients.get(client.id) === client) this.clients.delete(client.id);
    });
  }
  /** Ask a page to do something and wait for its answer. */
  call(id: string, op: string, args: unknown = {}, timeout = 15000) {
    const client = this.clients.get(id);
    if (!client || client.socket.readyState !== WebSocket.OPEN)
      return Promise.reject(new Error('No client ' + id));
    const req = this.next++;
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(req);
        reject(new Error(`Client ${id} did not answer ${op} in time`));
      }, timeout);
      this.waiting.set(req, { resolve, reject, timer });
      client.socket.send(JSON.stringify({ type: 'call', req, op, args }));
    });
  }
  list() {
    return [...this.clients.values()].map((c) => ({
      id: c.id,
      headless: c.headless,
      spawned: !!c.page,
      since: c.since,
      ...c.summary,
    }));
  }
  /** Pages started here, by client id, kept across reloads. */
  private readonly pages = new Map<string, Page>();
  private browser(headful: boolean) {
    let b = this.browsers.get(headful);
    if (!b) {
      b = (async () => {
        let chromium: typeof import('playwright-core').chromium;
        try {
          ({ chromium } = await import('playwright-core'));
        } catch {
          throw new Error('Headless clients need playwright-core: run pnpm install.');
        }
        const executablePath = process.env.RAZZLE_CHROME;
        const browser = await chromium.launch({
          headless: !headful,
          ...(executablePath ? { executablePath } : { channel: 'chrome' }),
          args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'],
        });
        browser.on('disconnected', () => this.browsers.delete(headful));
        return browser;
      })();
      b.catch(() => this.browsers.delete(headful));
      this.browsers.set(headful, b);
    }
    return b;
  }
  /** The password for a probe account: the same each run, from a secret kept beside the database. */
  private password(account: string) {
    if (!this.secret) {
      const db = this.runtime.config.Database;
      if (db === ':memory:') this.secret = randomBytes(32);
      else {
        const file = join(dirname(db), 'probe.secret');
        try {
          this.secret = readFileSync(file);
        } catch {
          this.secret = randomBytes(32);
          mkdirSync(dirname(file), { recursive: true });
          writeFileSync(file, this.secret, { mode: 0o600 });
        }
      }
    }
    return createHmac('sha256', this.secret).update(account).digest('hex').slice(0, 32);
  }
  /** Start headless (or visible) clients, sign each in to its own account and bring it into the game. */
  async spawn(options: SpawnOptions = {}) {
    const count = Math.min(16, Math.max(1, Math.floor(options.count ?? 1)));
    const base = (options.name ?? 'Probe').replace(/[^A-Za-z0-9]/g, '').slice(0, 10) || 'Probe';
    const started: string[] = [];
    for (let i = 0; i < count; i++) {
      // A given name is used as is for one client; otherwise names are numbered.
      let character = options.name && count === 1 ? base : '';
      if (!character)
        for (let n = 1; ; n++) {
          const candidate = base + n;
          if (!this.clients.has(candidate.toLowerCase()) && !this.pages.has(candidate.toLowerCase())) {
            character = candidate;
            break;
          }
        }
      const id = character.toLowerCase();
      const account = 'pb_' + id;
      const password = this.password(account);
      const { store } = this.runtime;
      const signed = await store.login(account, password, true);
      if (typeof signed === 'number')
        throw new Error(`Probe account ${account} is unavailable (${signed})`);
      const gender = options.gender === 'mixed' ? i % 2 : (options.gender ?? 0);
      store.configureAccount(account, gender, options.admin ?? true);
      const browser = await this.browser(!!options.headful);
      const context = await browser.newContext({
        viewport: { width: options.width ?? 1280, height: options.height ?? 800 },
        deviceScaleFactor: Math.min(4, Math.max(1, options.scale ?? 1)),
      });
      const page = await context.newPage();
      this.pages.set(id, page);
      page.on('close', () => {
        this.pages.delete(id);
        void context.close().catch(() => {});
      });
      const arrived = new Promise<Client>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Client ${id} did not start`)), 20000);
        this.arrivals.set(id, (c) => {
          clearTimeout(timer);
          this.arrivals.delete(id);
          resolve(c);
        });
      });
      await page.goto(`http://127.0.0.1:${this.port()}/?probe=${encodeURIComponent(id)}`);
      const client = await arrived;
      client.page = page;
      await this.call(
        id,
        'act',
        { actions: [{ play: { account, password, character, map: options.map } }] },
        30000,
      );
      started.push(id);
    }
    return started;
  }
  async close(id: string) {
    const page = this.pages.get(id) ?? this.clients.get(id)?.page;
    if (page) await page.close();
    else this.clients.get(id)?.socket.close();
  }
  async shutdown() {
    for (const w of this.waiting.values()) {
      clearTimeout(w.timer);
      w.reject(new Error('Server closing'));
    }
    this.waiting.clear();
    for (const b of this.browsers.values()) await b.then((x) => x.close()).catch(() => {});
    this.browsers.clear();
    for (const c of this.clients.values()) c.socket.terminate();
    this.sockets.close();
  }
  /**
   * The server's own view of a character and its map: what the game holds,
   * as against what the page was told. Works for any character online,
   * whether a probe client plays it or not.
   */
  server(name: string) {
    for (const ch of this.runtime.channels) {
      const p = ch.social.named(name);
      if (!p) continue;
      const f = p.field;
      const at = (x: { x: number; y: number }) => ({ x: Math.round(x.x), y: Math.round(x.y) });
      const pq = p.instance instanceof PartyQuest ? p.instance : undefined;
      return {
        character: p.c.name,
        channel: p.channel.index + 1,
        level: p.c.level,
        gender: p.c.gender,
        admin: p.admin,
        hp: p.c.hp,
        mp: p.c.mp,
        position: at(p.body.position),
        buffs: p.buffs.list(),
        // Monster skills holding the character: seconds left, level and x.
        ailments: Object.fromEntries(
          [...p.ailments]
            .filter(([, a]) => a.until > p.channel.now())
            .map(([id, a]) => [
              id,
              { left: Math.round((a.until - p.channel.now()) / 1000), level: a.level, x: a.x },
            ]),
        ),
        cooldowns: Object.fromEntries(
          [...p.cooldowns].map(([id, until]) => [
            id,
            Math.max(0, Math.round((until - p.channel.now()) / 1000)),
          ]),
        ),
        field: {
          map: f.id,
          private: !!f.quest,
          respawn: f.respawn,
          waitingSpawns: f.waiting.size,
          players: [...f.players.values()].map((q) => ({
            name: q.c.name,
            ...at(q.body.position),
            hp: q.c.hp,
          })),
          mobs: [...f.mobs.values()].map((m) => ({
            id: m.oid,
            template: m.spawn.MapleId,
            name: p.data.names.Mobs[m.spawn.MapleId],
            hp: m.hp,
            mp: m.mp,
            ...at(m.position),
            friendly: m.friendly || undefined,
            // What it is in the middle of, its power-ups and who summoned it.
            busy: m.busy && m.busy.until > p.channel.now() ? m.busy.act : undefined,
            boosts: m.boosts?.size
              ? Object.fromEntries(
                  [...m.boosts].filter(([, b]) => b.until > p.channel.now()).map(([id, b]) => [id, b.x]),
                )
              : undefined,
            summoner: m.summoner,
          })),
          drops: [...f.drops.values()].map((d) => ({
            id: d.oid,
            item: d.item || undefined,
            meso: d.item ? undefined : d.amount,
            owner: d.owner || undefined,
            ...at(d.position),
          })),
          reactors: [...f.reactors.list.values()].map((r) => ({
            id: r.oid,
            art: r.spawn.kind.path,
            name: r.spawn.name,
            state: r.state,
            x: r.spawn.x,
            y: r.spawn.y,
          })),
          npcs: [...f.npcs].map(([oid, n]) => ({
            id: oid,
            template: n.MapleId,
            name: p.data.names.Npcs[n.MapleId],
          })),
        },
        quest: pq && {
          key: pq.spec.key,
          leader: pq.leader.c.name,
          players: pq.players.map((q) => q.c.name),
          cleared: [...pq.cleared],
          finished: pq.finished,
          seconds: pq.seconds,
          state: pq.state,
        },
      };
    }
    return undefined;
  }
  /** Answer a /debug request; false when the path is not the probe's. */
  handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://probe');
    if (url.pathname !== '/debug' && !url.pathname.startsWith('/debug/')) return false;
    const parts = url.pathname.split('/').filter(Boolean).slice(1).map(decodeURIComponent);
    void this.route(req, res, url, parts).catch((e: Error) => json(res, 400, { error: e.message }));
    return true;
  }
  private async route(req: IncomingMessage, res: ServerResponse, url: URL, parts: string[]) {
    const [id, what] = parts;
    const method = req.method ?? 'GET';
    if (!id) return method === 'GET' ? json(res, 200, { clients: this.list() }) : json(res, 405, {});
    if (id === 'status') return json(res, 200, { probe: true });
    if (id === 'server' && what) {
      const view = this.server(what);
      return view ? json(res, 200, view) : json(res, 404, { error: `No character ${what} online` });
    }
    if (id === 'spawn' && method === 'POST')
      return json(res, 200, { clients: await this.spawn((await body(req)) as SpawnOptions) });
    if (id === 'all' && method === 'POST') {
      const actions = (await body(req)) as unknown;
      const ids = [...this.clients.keys()];
      const results = await Promise.all(
        ids.map((c) =>
          this.call(c, 'act', { actions: list(actions) }, 120000).then(
            (r) => r,
            (e: Error) => ({ error: e.message }),
          ),
        ),
      );
      return json(res, 200, Object.fromEntries(ids.map((c, i) => [c, results[i]])));
    }
    const client = this.clients.get(id);
    if (!client) return json(res, 404, { error: 'No client ' + id, clients: this.list() });
    if (method === 'DELETE') {
      await this.close(id);
      return json(res, 200, { closed: id });
    }
    if (method === 'POST' && !what)
      return json(res, 200, await this.call(id, 'act', { actions: list(await body(req)) }, 120000));
    if (method !== 'GET') return json(res, 405, {});
    const csv = (key: string) =>
      url.searchParams
        .get(key)
        ?.split(',')
        .map((v) => v.trim())
        .filter(Boolean);
    if (!what) return json(res, 200, await this.call(id, 'state', { only: csv('only') }));
    if (what === 'events')
      return json(
        res,
        200,
        await this.call(id, 'events', {
          since: Number(url.searchParams.get('since') ?? 0),
          types: csv('types'),
          limit: Number(url.searchParams.get('limit') ?? 400),
        }),
      );
    if (what === 'screenshot') {
      const png = client.page
        ? await client.page.screenshot({ type: 'png' })
        : Buffer.from(
            String(await this.call(id, 'shot')).replace(/^data:image\/png;base64,/, ''),
            'base64',
          );
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      return res.end(png);
    }
    if (what === 'watch') {
      const hz = Math.min(20, Math.max(0.2, Number(url.searchParams.get('hz') ?? 2)));
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
      });
      let busy = false;
      const timer = setInterval(() => {
        if (busy) return;
        busy = true;
        this.call(id, 'state', { only: csv('only') })
          .then((s) => res.write('data: ' + JSON.stringify(s) + '\n\n'))
          .catch((e: Error) => {
            res.write('event: error\ndata: ' + JSON.stringify(e.message) + '\n\n');
            if (!this.clients.has(id)) res.end();
          })
          .finally(() => (busy = false));
      }, 1000 / hz);
      res.on('close', () => clearInterval(timer));
      return;
    }
    return json(res, 404, { error: 'Unknown probe request' });
  }
}

function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
/** One action, a list, or { actions: [...] }, as a list. */
function list(input: unknown): unknown[] {
  if (Array.isArray(input)) return input;
  if (input && typeof input === 'object' && Array.isArray((input as { actions?: unknown }).actions))
    return (input as { actions: unknown[] }).actions;
  return input ? [input] : [];
}
async function body(req: IncomingMessage) {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 1024 * 1024) throw new Error('Request too large');
    chunks.push(chunk as Buffer);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? (JSON.parse(text) as unknown) : {};
}
