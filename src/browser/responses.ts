// HTTP answers for the page's files and the client's art: compressed where it
// helps, and tagged with their content so a browser that has one already is
// told so instead of sent it again.
import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

export interface Answer {
  type: string;
  body: Buffer;
  /** The content's tag, worked out on first use. */
  tag?: string;
}
const squeeze = {
  br: (body: Buffer) =>
    promisify(brotliCompress)(body, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: 6,
        [constants.BROTLI_PARAM_SIZE_HINT]: body.length,
      },
    }),
  gzip: (body: Buffer) => promisify(gzip)(body),
};
type Coding = keyof typeof squeeze;
const text = /^(text\/|application\/json|image\/svg)/;

/** Buffers kept by key up to a total size, the least recently used dropped first. */
export class Shelf<T extends { body: Buffer }> {
  private readonly items = new Map<string, T>();
  private size = 0;
  private readonly most: number;
  constructor(most: number) {
    this.most = most;
  }
  get(key: string) {
    const item = this.items.get(key);
    if (item) {
      this.items.delete(key);
      this.items.set(key, item);
    }
    return item;
  }
  set(key: string, item: T) {
    this.size += item.body.length - (this.items.get(key)?.body.length ?? 0);
    this.items.delete(key);
    this.items.set(key, item);
    for (const [old, { body }] of this.items) {
      if (this.size <= this.most) break;
      this.items.delete(old);
      this.size -= body.length;
    }
  }
}

function coding(req: IncomingMessage): Coding | undefined {
  const accepted = String(req.headers['accept-encoding'] ?? '')
    .split(',')
    .map((s) => s.trim().split(/\s*;\s*q=/))
    .filter(([, q]) => q === undefined || Number(q) > 0)
    .map(([name]) => name);
  return (['br', 'gzip'] as const).find((c) => accepted.includes(c));
}

export class Responder {
  private readonly compressed = new Shelf<{ body: Buffer }>(32 * 1024 * 1024);
  private readonly headers: Record<string, string>;
  constructor(headers: Record<string, string>) {
    this.headers = headers;
  }
  async send(
    req: IncomingMessage,
    res: ServerResponse,
    answer: Answer,
    cache: string,
    extra: Record<string, string> = {},
  ) {
    const tag = (answer.tag ??= createHash('sha1').update(answer.body).digest('base64url').slice(0, 16));
    const packed = text.test(answer.type) && answer.body.length >= 1024;
    const headers: Record<string, string | number> = {
      'Cache-Control': cache,
      // Weak: the same content however it is compressed, here or by a proxy.
      ETag: `W/"${tag}"`,
      ...(packed && { Vary: 'Accept-Encoding' }),
      ...this.headers,
      ...extra,
    };
    if (String(req.headers['if-none-match'] ?? '').includes(`"${tag}"`)) {
      res.writeHead(304, headers).end();
      return;
    }
    let { body } = answer;
    const how = packed ? coding(req) : undefined;
    if (how) {
      const key = how + tag;
      let small = this.compressed.get(key);
      if (!small) this.compressed.set(key, (small = { body: await squeeze[how](body) }));
      body = small.body;
      headers['Content-Encoding'] = how;
    }
    if (res.destroyed) return;
    res.writeHead(200, { 'Content-Type': answer.type, 'Content-Length': body.length, ...headers });
    res.end(body);
  }
}
