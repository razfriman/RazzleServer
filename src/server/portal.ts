// The web admin portal: administrators sign in with their game account at
// /admin to see who is online, look up accounts and characters, change who is
// an administrator, ban, mute and kick, resolve reports, read the audit log
// and change the live server settings. Everything it changes is written to
// the same audit log as in-game administrator actions.
import { contentView, invalidate } from './content.ts';
import { worldRequest } from './world.ts';
import { inspector } from './inspector.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Runtime } from './runtime.ts';
import type { Player } from '../game/player.ts';
import { settingKeys, labels, type SettingKey } from './settings.ts';
import { Limiter } from './visitors.ts';
import { jobList } from '../game/jobs.ts';
import { span } from '../game/moderation.ts';

/** Sessions end after this long without a request. */
const IDLE = 2 * 60 * 60 * 1000;
/** Failed sign-ins allowed per visitor in this many seconds. */
const ATTEMPTS = 8;
const WINDOW = 10 * 60;
const COOKIE = 'razzle_admin';

interface Session {
  account: number;
  name: string;
  expires: number;
}

const login = z.strictObject({ name: z.string().max(16), password: z.string().min(1).max(128) });
const accountAction = z.discriminatedUnion('action', [
  z.strictObject({ action: z.enum(['admin', 'unadmin', 'unban', 'unmute', 'kick']) }),
  z.strictObject({
    action: z.literal('ban'),
    minutes: z.int().min(0).max(5_256_000),
    reason: z.string().max(120).default(''),
  }),
  z.strictObject({ action: z.literal('mute'), minutes: z.int().min(1).max(525_600) }),
  z.strictObject({ action: z.literal('password'), password: z.string().min(6).max(128) }),
]);
const settingChange = z.strictObject({
  world: z.int(),
  key: z.enum(settingKeys),
  value: z.union([z.number(), z.string(), z.boolean()]),
});
const broadcast = z.strictObject({ world: z.int(), text: z.string().trim().min(1).max(180) });
const assetDecision = z.strictObject({
  target: z.enum(['asset', 'group']),
  id: z.string().min(1).max(300),
  use: z.enum(['new', 'old']).nullable().optional(),
  note: z.string().max(500).optional(),
});
/** Raw bytes rather than JSON: previews and the work-list download. */
class Bytes {
  readonly type: string;
  readonly body: Buffer;
  readonly name?: string;
  constructor(type: string, body: Buffer, name?: string) {
    this.type = type;
    this.body = body;
    this.name = name;
  }
}

class Problem extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export class Portal {
  private readonly sessions = new Map<string, Session>();
  private readonly failures = new Limiter(ATTEMPTS, ATTEMPTS / WINDOW);
  private readonly runtime: Runtime;
  private readonly jobs = new Map(jobList().map((j) => [j.id, j.name]));
  private readonly started = Date.now();
  constructor(runtime: Runtime) {
    this.runtime = runtime;
  }

  /** Answer an /admin/api request; returns false for paths the portal does not own. */
  handle(req: IncomingMessage, res: ServerResponse, url: URL) {
    if (!url.pathname.startsWith('/admin/api/')) return false;
    this.serve(req, url).then(
      (body) =>
        body instanceof Bytes
          ? res
              .writeHead(200, {
                'Content-Type': body.type,
                'Cache-Control': 'private, no-cache',
                'X-Content-Type-Options': 'nosniff',
                // An SVG replacement is shown as an image, never run as a page.
                'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
                ...(body.name && { 'Content-Disposition': `attachment; filename="${body.name}"` }),
              })
              .end(body.body)
          : reply(res, 200, body),
      (e: unknown) => {
        if (e instanceof Problem) return reply(res, e.status, { error: e.message });
        console.error('Admin portal request failed', url.pathname, e);
        reply(res, 500, { error: 'Something went wrong on the server.' });
      },
    );
    return true;
  }

  private async serve(req: IncomingMessage, url: URL): Promise<unknown> {
    const route = req.method + ' ' + url.pathname.slice('/admin/api'.length);
    const post = req.method === 'POST';
    // Only this site's own pages may send changes: browsers attach Origin to
    // every cross-site POST, and the session cookie is SameSite=Strict too.
    if (post) {
      const host = req.headers.host ?? '';
      const origin = req.headers.origin;
      if (origin && origin !== 'http://' + host && origin !== 'https://' + host)
        throw new Problem(403, 'Requests must come from the portal itself.');
      if (!/^application\/json\b/.test(req.headers['content-type'] ?? ''))
        throw new Problem(415, 'Send JSON.');
    }
    const body = post ? await readJson(req) : undefined;
    if (route === 'POST /login') return this.login(req, body);
    const session = this.session(req);
    if (!session) throw new Problem(401, 'Sign in to continue.');
    const store = this.runtime.store;
    const actor = session.name + ' (portal)';
    if (url.pathname.startsWith('/admin/api/inspect/'))
      return inspector(this.runtime, route, url, body, actor, Problem);
    let match: RegExpExecArray | null;
    switch (route) {
      case 'POST /logout':
        this.sessions.delete(token(req) ?? '');
        return { ok: true, cookie: `${COOKIE}=; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=0` };
      case 'GET /me':
        return { name: session.name, account: session.account };
      case 'GET /content':
        return contentView(this.runtime, url);
      case 'POST /content': {
        const result = this.runtime.publications.publish(body, actor, (status, message) => {
          throw new Problem(status, message);
        });
        invalidate(this.runtime);
        return result;
      }
      case 'GET /world':
      case 'POST /world':
        return worldRequest(this.runtime, url, post, body, actor, (status, message) => {
          throw new Problem(status, message);
        });
      case 'GET /overview':
        return this.overview();
      case 'GET /players':
        return { players: this.players().map((p) => this.playerRow(p)) };
      case 'GET /accounts':
        return this.accountPage(url);
      case 'GET /reports':
        return { reports: store.reports(100) };
      case 'GET /audit':
        return {
          entries: store.auditPage({
            limit: 100,
            before: Number(url.searchParams.get('before')) || 0,
            search: (url.searchParams.get('q') ?? '').slice(0, 60),
          }),
        };
      case 'GET /settings':
        return {
          worlds: this.runtime.config.Worlds.map((w) => this.runtime.settings.view(w)),
          labels,
        };
      case 'POST /settings': {
        const change = parse(settingChange, body);
        const world = this.runtime.config.Worlds.find((w) => w.Id === change.world);
        if (!world) throw new Problem(404, 'No such world.');
        const result = this.runtime.settings.set(world, change.key as SettingKey, change.value);
        if (!result.ok) throw new Problem(400, result.text);
        store.audit(actor, 'setting', `${world.Name}: ${result.text}`);
        return { ...result, settings: this.runtime.settings.view(world) };
      }
      case 'POST /broadcast': {
        const { world, text } = parse(broadcast, body);
        const target = this.runtime.config.Worlds.find((w) => w.Id === world);
        if (!target) throw new Problem(404, 'No such world.');
        const players = this.players().filter((p) => p.c.world === world);
        for (const p of players) p.send({ type: 'broadcast', text });
        store.audit(actor, 'broadcast', `${target.Name}: ${text}`);
        return {
          ok: true,
          text: `Sent to ${players.length} player${players.length === 1 ? '' : 's'} in ${target.Name}.`,
        };
      }
    }
    if (route.startsWith('GET /assets') || route.startsWith('POST /assets'))
      return this.assets(route, url, body, actor);
    if ((match = /^GET \/accounts\/(\d{1,9})$/.exec(route))) return this.accountDetail(Number(match[1]));
    if ((match = /^POST \/accounts\/(\d{1,9})$/.exec(route)))
      return this.accountChange(session, actor, Number(match[1]), parse(accountAction, body));
    if ((match = /^POST \/reports\/(\d{1,9})\/resolve$/.exec(route))) {
      if (!store.resolve(Number(match[1]))) throw new Problem(404, 'No such report.');
      store.audit(actor, 'resolve', 'report #' + match[1]);
      return { ok: true, text: 'Report resolved.' };
    }
    throw new Problem(404, 'Not found.');
  }

  /** The asset tracker: what the client holds, what we have redrawn, and what is in use. */
  private async assets(route: string, url: URL, body: unknown, actor: string) {
    const library = this.runtime.art;
    if (!library)
      throw new Problem(404, 'No client archive is installed, so there are no assets to track.');
    const q = (k: string) => url.searchParams.get(k) ?? undefined;
    const filters = { category: q('category'), filter: q('filter'), q: q('q')?.slice(0, 80) };
    let m: RegExpExecArray | null;
    if (route === 'GET /assets') return library.summary();
    if (route === 'GET /assets/groups')
      return library.findGroups({
        ...filters,
        sort: q('sort'),
        offset: Number(q('offset')) || 0,
        limit: Number(q('limit')) || 40,
      });
    if (route === 'GET /assets/group') {
      const group = await library.group(q('id') ?? '');
      if (!group) throw new Problem(404, 'No such asset group.');
      return group;
    }
    if (route === 'POST /assets/rescan') {
      const files = library.rescan();
      this.runtime.store.audit(actor, 'assets', `rescanned replacements: ${files} files`);
      return { ok: true, text: `Found ${files} replacement file${files === 1 ? '' : 's'}.` };
    }
    if (route === 'POST /assets/decide') {
      const d = parse(assetDecision, body);
      const saved = library.decide(d.target, d.id, d.use ?? null, d.note, actor);
      const what = d.use === 'new' ? 'use ours' : d.use === 'old' ? 'keep original' : 'inherit';
      this.runtime.store.audit(
        actor,
        'assets',
        `${d.id}: ${what}${d.note ? ' (' + d.note.slice(0, 60) + ')' : ''}`,
      );
      return {
        ok: true,
        text: saved
          ? 'Saved.'
          : 'Applied, but the manifest could not be written, so it lasts until restart.',
      };
    }
    if (route === 'GET /assets/export') {
      const list = await library.export({ ...filters, group: q('group') });
      const body = Buffer.from(JSON.stringify({ exported: new Date().toISOString(), ...list }, null, 2));
      return new Bytes('application/json', body, 'razzle-assets.json');
    }
    if ((m = /^GET \/assets\/file\/(original|replacement)\/(.+\.img\/.+)$/.exec(route))) {
      let path: string;
      try {
        path = decodeURIComponent(m[2]!);
      } catch {
        throw new Problem(400, 'Bad path.');
      }
      if (m[1] === 'original') {
        const found = library.original(path);
        if (!found) throw new Problem(404, 'No such asset.');
        return new Bytes(found.type, found.body);
      }
      const r = library.replacement(path);
      const file = r && library.file(r);
      if (!r || !file) throw new Problem(404, 'No replacement for this asset.');
      return new Bytes(r.type, file);
    }
    throw new Problem(404, 'Not found.');
  }

  private async login(req: IncomingMessage, body: unknown) {
    const { key } = this.runtime.visitors.of(req);
    const now = Date.now();
    if (!this.failures.allows(key))
      throw new Problem(429, 'Too many failed sign-ins. Try again in a few minutes.');
    const { name, password } = parse(login, body);
    const account = await this.runtime.store.login(name, password, false);
    if (typeof account === 'number' || !account.admin) {
      this.failures.spend(key);
      throw new Problem(
        401,
        account === 3
          ? 'This account is banned.'
          : typeof account === 'number'
            ? 'Wrong account name or password.'
            : 'Only administrators can use the admin portal.',
      );
    }
    this.failures.forget(key);
    for (const [key, session] of this.sessions) if (session.expires < now) this.sessions.delete(key);
    const id = randomBytes(32).toString('base64url');
    this.sessions.set(id, { account: account.id, name: account.name, expires: now + IDLE });
    this.runtime.store.audit(account.name + ' (portal)', 'sign in', 'from ' + key);
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return {
      cookie: `${COOKIE}=${id}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=${IDLE / 1000}${secure}`,
      name: account.name,
    };
  }

  /** The signed-in administrator, if the cookie names a live session whose account is still an admin. */
  private session(req: IncomingMessage) {
    const id = token(req);
    const session = id ? this.sessions.get(id) : undefined;
    const now = Date.now();
    if (!session || session.expires < now) {
      if (id) this.sessions.delete(id);
      return;
    }
    // A demoted or banned administrator loses the portal at once.
    const account = this.runtime.store.account(session.account);
    if (!account?.admin || account.banned > now) {
      this.sessions.delete(id!);
      return;
    }
    session.expires = now + IDLE;
    return session;
  }

  private players() {
    return this.runtime.channels.flatMap((ch) => [...ch.online.values()]);
  }
  private online(account: number) {
    return this.players().filter((p) => p.c.account === account);
  }
  private world(id: number) {
    return this.runtime.config.Worlds.find((w) => w.Id === id)?.Name ?? 'World ' + id;
  }
  private mapName(map: number) {
    return this.runtime.data.names.Maps[map] ?? 'Map ' + map;
  }
  private playerRow(p: Player) {
    const now = Date.now();
    return {
      id: p.c.id,
      account: p.c.account,
      name: p.c.name,
      level: p.c.level,
      job: this.jobs.get(p.c.job) ?? 'Job ' + p.c.job,
      map: this.mapName(p.c.map),
      world: this.world(p.c.world),
      channel: p.channel.index + 1,
      admin: p.admin,
      muted: p.mutedUntil > now ? p.mutedUntil : 0,
    };
  }

  private overview() {
    const { runtime } = this;
    const snapshot = runtime.snapshot();
    return {
      ...runtime.store.counts(),
      online: snapshot.channels.reduce((total, ch) => total + ch.players, 0),
      uptime: Date.now() - this.started,
      memory: snapshot.rssBytes,
      worlds: runtime.config.Worlds.map((w) => {
        const channels = snapshot.channels.filter((ch) => ch.world === w.Id);
        return {
          id: w.Id,
          name: w.Name,
          rates: { exp: w.ExperienceRate, meso: w.MesoRate, drop: w.DropRate, spawn: w.SpawnRate },
          ticker: w.TickerMessage,
          channels: channels.map((ch) => ({
            index: ch.index + 1,
            players: ch.players,
            maps: ch.fields,
            monsters: ch.monsters,
          })),
        };
      }),
      recent: runtime.store.auditPage({ limit: 8 }),
    };
  }

  private accountPage(url: URL) {
    const page = this.runtime.store.accounts({
      search: (url.searchParams.get('q') ?? '').trim().slice(0, 32),
      offset: Number(url.searchParams.get('offset')) || 0,
      limit: 50,
    });
    const online = new Set(this.players().map((p) => p.c.account));
    return { total: page.total, rows: page.rows.map((a) => ({ ...a, online: online.has(a.id) })) };
  }

  private accountDetail(id: number) {
    const account = this.runtime.store.account(id);
    if (!account) throw new Problem(404, 'No such account.');
    const playing = new Map(this.online(id).map((p) => [p.c.id, p]));
    return {
      account: { ...account, online: playing.size > 0 },
      characters: this.runtime.store.characters(id).map((c) => {
        const live = playing.get(c.id);
        const now = live?.c ?? c;
        return {
          id: c.id,
          name: c.name,
          world: this.world(c.world),
          level: now.level,
          job: this.jobs.get(now.job) ?? 'Job ' + now.job,
          map: this.mapName(now.map),
          meso: now.meso,
          fame: now.fame,
          online: live ? live.channel.index + 1 : 0,
        };
      }),
    };
  }

  private async accountChange(
    session: Session,
    actor: string,
    id: number,
    change: z.infer<typeof accountAction>,
  ) {
    const { store } = this.runtime;
    const account = store.account(id);
    if (!account) throw new Problem(404, 'No such account.');
    const self = id === session.account;
    const who = account.name;
    const playing = this.online(id);
    let text: string;
    switch (change.action) {
      case 'admin':
        store.setAdmin(id, true);
        for (const p of playing) {
          p.admin = true;
          p.stats();
          p.notice('You are now an administrator.');
        }
        store.audit(actor, 'promote', who);
        text = `${who} is now an administrator.`;
        break;
      case 'unadmin':
        if (self) throw new Problem(400, 'You cannot remove your own administrator role.');
        store.setAdmin(id, false);
        for (const p of playing) {
          p.admin = false;
          p.stats();
          p.notice('You are no longer an administrator.');
        }
        store.audit(actor, 'demote', who);
        text = `${who} is no longer an administrator.`;
        break;
      case 'ban': {
        if (self) throw new Problem(400, "You can't ban yourself.");
        const { minutes, reason } = change;
        store.ban(id, minutes ? Date.now() + minutes * 60000 : Infinity, reason);
        for (const p of playing) p.kick('This account is banned' + (reason ? ': ' + reason : '.'));
        store.audit(actor, 'ban', `${who} ${span(minutes)}${reason ? ': ' + reason : ''}`);
        text = `Banned ${who} ${span(minutes)}.`;
        break;
      }
      case 'unban':
        store.ban(id, 0);
        store.audit(actor, 'unban', who);
        text = `Lifted the ban on ${who}.`;
        break;
      case 'mute': {
        const until = Date.now() + change.minutes * 60000;
        store.mute(id, until);
        for (const p of playing) {
          p.mutedUntil = until;
          p.notice(`An administrator muted you ${span(change.minutes)}.`);
        }
        store.audit(actor, 'mute', `${who} ${span(change.minutes)}`);
        text = `Muted ${who} ${span(change.minutes)}.`;
        break;
      }
      case 'unmute':
        store.mute(id, 0);
        for (const p of playing) {
          p.mutedUntil = 0;
          p.notice('You can chat again.');
        }
        store.audit(actor, 'unmute', who);
        text = `Unmuted ${who}.`;
        break;
      case 'kick':
        if (!playing.length) throw new Problem(400, `${who} is not online.`);
        for (const p of playing) p.kick('An administrator disconnected you.');
        store.audit(actor, 'kick', who);
        text = `Disconnected ${who}.`;
        break;
      case 'password':
        await store.setPassword(id, change.password);
        // Signing out other portal sessions for this account keeps a leaked password from lingering.
        for (const [key, s] of this.sessions) if (s.account === id && !self) this.sessions.delete(key);
        store.audit(actor, 'password', who);
        text = `Set a new password for ${who}.`;
        break;
    }
    return { ok: true, text, ...this.accountDetail(id) };
  }
}

function token(req: IncomingMessage) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [key, value] = part.trim().split('=');
    if (key === COOKIE && value) return value;
  }
}
function parse<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (!result.success) throw new Problem(400, 'That request is not valid.');
  return result.data;
}
async function readJson(req: IncomingMessage) {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > 8192) throw new Problem(413, 'Request too large.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') as unknown;
  } catch {
    throw new Problem(400, 'Send JSON.');
  }
}
function reply(res: ServerResponse, status: number, body: unknown) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
  if (body && typeof body === 'object' && 'cookie' in body) {
    const { cookie, ...rest } = body as { cookie: string };
    headers['Set-Cookie'] = cookie;
    body = rest;
  }
  res.writeHead(status, headers).end(JSON.stringify(body));
}
