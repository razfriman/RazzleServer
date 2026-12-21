// The client's art and sound, under /wz/: pictures one by one or in packs, and
// the JSON that says how to put them together. Paths are validated, and only
// canvases, sounds and derived JSON are served, never raw archive bytes.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { packed } from '../client/packs.ts';
import { artModes, type ArtLibrary, type ArtMode } from '../server/art.ts';
import type { Runtime } from '../server/runtime.ts';
import type { ClientAssets } from '../wz/assets.ts';
import { Shelf, type Answer } from './responses.ts';

/** An answer, and whether any of it is a drawing of our own, which may be redrawn at any time. */
type Art = Answer & { ours?: true };
const json = (value: unknown): Art | undefined =>
  value === undefined
    ? undefined
    : { type: 'application/json', body: Buffer.from(JSON.stringify(value)) };
/** How browsers may keep an answer asked for by the version it belongs to. */
const forGood = 'private, max-age=31536000, immutable';

export class ArtServer {
  private readonly client: ClientAssets | undefined;
  private readonly library: ArtLibrary | undefined;
  /** Names the client's files and the code that reads them. */
  private readonly base: string;
  /** Derived JSON and packs as last sent: making one takes longer than sending it. */
  private readonly documents = new Shelf<Art>(32 << 20);
  private readonly packs = new Shelf<Art>(64 << 20);
  private readonly packing = new Map<string, Promise<Art | undefined>>();
  constructor({ client, art }: Runtime) {
    this.client = client;
    this.library = art;
    const hash = createHash('sha1').update(client?.archive.stamp ?? '');
    for (const folder of ['../wz/', '../client/']) {
      const code = new URL(folder, import.meta.url);
      for (const file of readdirSync(code).sort())
        if (/\.[jt]s$/.test(file) && (folder === '../wz/' || /^(packs|faces)\./.test(file)))
          hash.update(readFileSync(new URL(file, code)));
    }
    this.base = hash.digest('base64url');
  }
  /** Names everything served here as it is now. A page asks by it, and keeps what it gets for good. */
  get version() {
    return createHash('sha1')
      .update(this.base + (this.library?.revision ?? ''))
      .digest('base64url')
      .slice(0, 10);
  }
  async answer(url: string): Promise<(Art & { cache: string }) | undefined> {
    const [route, query = ''] = url.split('?');
    if (route === '/wz/status')
      return { ...json({ available: !!this.client, version: this.version })!, cache: 'no-cache' };
    if (!this.client) return;
    // art=new or art=mark picks our replacements over the client's own art.
    const wants = new URLSearchParams(query);
    const mode = (wants.get('art') ?? 'original') as ArtMode;
    if (!artModes.includes(mode)) return;
    let path: string;
    try {
      path = decodeURIComponent(route!.slice(4));
    } catch {
      return;
    }
    if (!/^[\w .\-/]+$/.test(path) || path.includes('..')) return;
    const found: Art | undefined =
      this.documents.get(path) ?? (await this.find(this.client, path, mode));
    if (!found) return;
    const plain = found.type === 'application/json';
    if (plain) this.documents.set(path, found);
    return {
      ...found,
      cache: found.ours
        ? 'private, max-age=60'
        : wants.get('v') === this.version
          ? forGood
          : plain
            ? 'no-cache'
            : `private, max-age=${mode === 'original' ? 86400 : 60}, stale-while-revalidate=604800`,
    };
  }
  /** Every picture of a pack, in one body. */
  private pack(client: ClientAssets, id: string, mode: ArtMode) {
    const key = [mode, mode === 'original' ? '' : this.version, id].join();
    const held = this.packs.get(key) ?? this.packing.get(key);
    if (held) return held;
    const work = (async () => {
      const { inside: sources, alone } = client.pack(id);
      if (!sources.length && !alone.length) return;
      // The large ones come first, empty, so the page asks for those it needs at once.
      const bodies = alone.map((src) => packed({ src, type: 'image/png', body: new Uint8Array() }));
      const redrawn = new Set<string>();
      // A few at a time: reading a picture out of the client is the game thread's work.
      for (let i = 0; i < sources.length; i += 4)
        bodies.push(
          ...(await Promise.all(
            sources.slice(i, i + 4).map(async (src) => {
              const drawn = this.library?.image(src, mode);
              if (drawn) redrawn.add(src);
              const { type, body } = drawn ?? { type: 'image/png', body: await client.encode(src) };
              return packed({ src, type, body });
            }),
          )),
        );
      const made: Art = {
        type: 'application/octet-stream',
        body: Buffer.concat(bodies),
        ...(redrawn.size ? { ours: true as const } : {}),
      };
      if (!redrawn.size) this.packs.set(key, made);
      return made;
    })().finally(() => this.packing.delete(key));
    this.packing.set(key, work);
    return work;
  }
  private async find(client: ClientAssets, path: string, mode: ArtMode): Promise<Art | undefined> {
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
      this.library?.seen(wz);
      const ours = this.library?.sound(wz, mode);
      if (ours) return { ...ours, ours: true };
      const body = client.sound(m[1]!);
      return (
        body && { type: body.toString('latin1', 0, 4) === 'RIFF' ? 'audio/wav' : 'audio/mpeg', body }
      );
    }
    if ((m = path.match(/^frames\/(.+\.img\/.+)\.json$/))) {
      const frames = client.frames(m[1]!);
      return frames.length ? json(frames) : undefined;
    }
    if ((m = path.match(/^pack\/(.+\.img(?:\/.+)?)$/))) {
      const pack = await this.pack(client, m[1]!, mode);
      if (pack) for (const src of client.pack(m[1]!).inside) this.library?.seen(src);
      return pack;
    }
    if ((m = path.match(/^png\/(.+\.img\/.+)$/))) {
      this.library?.seen(m[1]!);
      const ours = this.library?.image(m[1]!, mode);
      if (ours) return { ...ours, ours: true };
      const body = await client.png(m[1]!);
      return body && { type: 'image/png', body };
    }
  }
}
