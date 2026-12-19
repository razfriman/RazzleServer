import assert from 'node:assert/strict';
import { on } from 'node:events';
import WebSocket from 'ws';
import type { Command, Event } from '../src/browser/messages.ts';

export type Of<T extends Event['type']> = Event & { type: T };

/** A WebSocket connection to the game, as the browser client opens it. */
export function connect(port: number, timeout = 14000) {
  const origin = 'http://127.0.0.1:' + port;
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/play', { origin });
  const incoming = on(ws, 'message', { signal: AbortSignal.timeout(timeout) });
  const send = (cmd: Command) => ws.send(JSON.stringify(cmd));
  /** The next event of any type. */
  async function next() {
    const n = await incoming.next();
    assert(!n.done);
    return JSON.parse(String(n.value[0])) as Event;
  }
  /** Wait for an event of this type, failing on any error the server reports. */
  async function read<T extends Event['type']>(type: T, match: (e: Of<T>) => boolean = () => true) {
    for (;;) {
      const msg = await next();
      if (msg.type === type && match(msg as Of<T>)) return msg as Of<T>;
      if (msg.type === 'error' && type !== 'error') assert.fail(msg.text);
    }
  }
  return { ws, send, read, next };
}

/** Sign in (registering if asked), make a character if there is none, and enter the game. */
export async function player(port: number, name: string, register: boolean, timeout?: number) {
  const c = connect(port, timeout);
  await c.read('hello');
  c.send({ type: 'login', name, password: 'testing', register });
  let roster = await c.read('roster');
  if (!roster.characters.length) {
    c.send({ type: 'create', name, style: 0, choice: [0, 0, 0, 0, 0, 0, 0, 0], stats: [4, 13, 4, 4] });
    roster = await c.read('roster');
  }
  const id = roster.characters[0]!.id;
  c.send({ type: 'enter', id, channel: 0 });
  const field = await c.read('field');
  return { ...c, id, field };
}
