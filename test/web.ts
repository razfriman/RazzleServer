import assert from 'node:assert/strict';
import { on } from 'node:events';
import WebSocket from 'ws';
import type { Command, Event, Frame } from '../src/browser/messages.ts';
import { Expander, Ledger } from '../src/client/wire.ts';

/** An event as the browser sees it: frames come expanded. */
export type Seen = Exclude<Event, { type: 'frame' | 'changes' }> | Frame;
export type Of<T extends Seen['type']> = Seen & { type: T };

/** A WebSocket connection to the game, as the browser client opens it. */
export function connect(port: number, timeout = 14000) {
  const origin = 'http://127.0.0.1:' + port;
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/play', { origin });
  const incoming = on(ws, 'message', { signal: AbortSignal.timeout(timeout) });
  const send = (cmd: Command) => ws.send(JSON.stringify(cmd));
  const wire = new Expander();
  const ledger = new Ledger();
  /** The latest ticket for coming back to this game after a lost connection. */
  let ticket = '';
  /** The next event of any type, with frames expanded as the browser does. */
  async function next(): Promise<Seen> {
    const n = await incoming.next();
    assert(!n.done);
    const [data, binary] = n.value as [Buffer, boolean];
    if (binary) return wire.expand(wire.read(data));
    const msg = ledger.read(JSON.parse(String(data)) as Event);
    if (msg.type === 'field') wire.reset();
    if (msg.type === 'ticket') ({ ticket } = msg);
    return msg as Seen;
  }
  /** Wait for an event of this type, failing on any error the server reports. */
  async function read<T extends Seen['type']>(type: T, match: (e: Of<T>) => boolean = () => true) {
    for (;;) {
      const msg = await next();
      if (msg.type === type && match(msg as Of<T>)) return msg as Of<T>;
      if (msg.type === 'error' && type !== 'error') assert.fail(msg.text);
    }
  }
  return { ws, send, read, next, ticket: () => ticket };
}

/** Sign in (registering if asked), make a character if there is none, and enter the game. */
export async function player(
  port: number,
  name: string,
  register: boolean,
  timeout?: number,
  channel = 0,
) {
  const c = connect(port, timeout);
  await c.read('hello');
  c.send({ type: 'login', name, password: 'testing', register });
  let roster = await c.read('roster');
  if (!roster.characters.length) {
    c.send({ type: 'create', name, style: 0, choice: [0, 0, 0, 0, 0, 0, 0, 0], stats: [4, 13, 4, 4] });
    roster = await c.read('roster');
  }
  const id = roster.characters[0]!.id;
  c.send({ type: 'enter', id, channel });
  const field = await c.read('field');
  return { ...c, id, field };
}
