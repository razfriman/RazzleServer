// Who is asking, and how much they have asked for. Limits belong to a visitor,
// not to a socket: behind a tunnel or reverse proxy every request arrives from
// the proxy's own address, so the address it passes on is used instead, and
// only when the proxy is one the settings trust.
import type { IncomingMessage } from 'node:http';
import { BlockList, isIP } from 'node:net';

/** Allows `burst` at once, then `perSecond` after that, for each visitor. */
export class Limiter {
  private readonly spent = new Map<string, { amount: number; at: number }>();
  private readonly burst: number;
  private readonly perSecond: number;
  private readonly now: () => number;
  constructor(burst: number, perSecond: number, now: () => number = Date.now) {
    this.burst = burst;
    this.perSecond = perSecond;
    this.now = now;
  }
  private current(key: string) {
    const entry = this.spent.get(key);
    if (!entry) return 0;
    return Math.max(0, entry.amount - ((this.now() - entry.at) / 1000) * this.perSecond);
  }
  /** Whether the visitor has a whole one left. */
  allows(key: string) {
    return this.current(key) + 1 <= this.burst;
  }
  /** Spend some of the allowance, past its end if it comes to that. */
  spend(key: string, amount = 1) {
    if (this.spent.size > 10000) this.sweep();
    this.spent.set(key, { amount: this.current(key) + amount, at: this.now() });
  }
  /** Spend one if there is one to spend. */
  take(key: string) {
    if (!this.allows(key)) return false;
    this.spend(key);
    return true;
  }
  /** Start this visitor's allowance afresh. */
  forget(key: string) {
    this.spent.delete(key);
  }
  /** Seconds until something is allowed again. */
  wait(key: string) {
    return Math.max(1, Math.ceil((this.current(key) - this.burst + 1) / this.perSecond));
  }
  private sweep() {
    for (const key of this.spent.keys()) if (!this.current(key)) this.spent.delete(key);
  }
}

const plain = (address = '') => address.replace(/^::ffff:(?=\d+\.)/i, '');
/** One household usually holds a whole IPv6 /64, so it counts as one visitor. */
function group(address: string) {
  if (isIP(address) !== 6) return address;
  const [head = '', tail] = address.toLowerCase().split('%')[0]!.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const all =
    tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  return all.slice(0, 4).join(':') + '::/64';
}

export interface Visitor {
  /** Who limits count against. */
  key: string;
  /** This machine talking to itself, which has no such limits. */
  local: boolean;
}
export class Visitors {
  private readonly trusted = new BlockList();
  constructor(proxies: readonly string[]) {
    for (const entry of proxies) {
      const [address = '', bits] = entry.split('/');
      const family = isIP(address) === 6 ? 'ipv6' : 'ipv4';
      this.trusted.addSubnet(address, Number(bits ?? (family === 'ipv6' ? 128 : 32)), family);
    }
  }
  /** The visitor a request comes from. */
  of(req: IncomingMessage): Visitor {
    const peer = plain(req.socket.remoteAddress);
    const kind = isIP(peer);
    const viaProxy = !!kind && this.trusted.check(peer, kind === 6 ? 'ipv6' : 'ipv4');
    const one = (name: string) => {
      const value = req.headers[name];
      return typeof value === 'string' ? value : value?.at(-1);
    };
    // A proxy adds the address it saw to the end of the list; anything before that is hearsay.
    const passed = one('x-forwarded-for')?.split(',').at(-1) ?? one('cf-connecting-ip');
    const from = plain(passed?.trim());
    if (viaProxy && isIP(from)) return { key: group(from), local: false };
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    const here = peer === '::1' || peer.startsWith('127.');
    return { key: group(peer), local: here && !passed && ['localhost', '127.0.0.1'].includes(host) };
  }
}
