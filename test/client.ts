import { connect, type Socket } from 'node:net';
import assert from 'node:assert/strict';
import { Reader, Writer } from '../src/protocol/packet.ts';
import { Stream } from '../src/protocol/transport.ts';
import { In, Out } from '../src/protocol/opcodes.ts';

export class Client {
  socket: Socket;
  private reader: AsyncIterator<Buffer>;
  private incoming!: Stream;
  private outgoing!: Stream;
  private queue: Buffer[] = [];
  private constructor(port: number) {
    this.socket = connect(port, '127.0.0.1');
    this.socket.setTimeout(3500, () => this.socket.destroy(new Error('Timed out waiting for server')));
    this.reader = this.socket[Symbol.asyncIterator]();
  }
  private async chunk() {
    const next = await this.reader.next();
    if (next.done) throw Error('Connection closed');
    return next.value;
  }
  static async open(port: number) {
    const client = new Client(port);
    let hello: Buffer = Buffer.alloc(0);
    while (hello.length < 16) hello = Buffer.concat([hello, await client.chunk()]);
    const r = new Reader(hello);
    assert.equal(r.u16(), 14);
    assert.equal(r.u16(), 40);
    assert.equal(r.string(), '1');
    client.outgoing = new Stream(r.u32(), false);
    client.incoming = new Stream(r.u32(), true);
    assert.equal(r.u8(), 5);
    client.queue.push(...client.incoming.receive(hello.subarray(16)));
    return client;
  }
  close() {
    this.socket.destroy();
  }
  send(...packets: Writer[]) {
    this.socket.write(Buffer.concat(packets.map((w) => this.outgoing.encode(w.build()))));
  }
  async read(op: number, skip = false) {
    for (;;) {
      while (!this.queue.length) this.queue.push(...this.incoming.receive(await this.chunk()));
      const r = new Reader(this.queue.shift()!);
      const code = r.u8();
      if (code === Out.Ping) {
        this.send(new Writer(In.Pong));
        continue;
      }
      if (skip && code !== op) continue;
      assert.equal(code, op);
      return r;
    }
  }
  async login(username: string, password = 'testing') {
    this.send(new Writer(In.Login).string(username).string(password).zeros(20));
    return (await this.read(Out.CheckPasswordResult)).u8();
  }
  async register(name: string) {
    assert.equal(await this.login(name), 5);
    assert.equal(await this.login(name), 0);
    const world = await this.read(Out.WorldInformation);
    assert.equal(world.u8(), 0);
    assert.equal(world.string(), 'Tespia');
    assert.equal((await this.read(Out.WorldInformation)).u8(), 255);
    this.send(new Writer(In.WorldStatus).u8(0), new Writer(In.SelectChannel).u8(0).u8(0));
    assert.equal((await this.read(Out.WorldStatus)).i16(), 0);
    const list = await this.read(Out.CharacterList);
    assert.equal(list.u8(), 0);
    assert.equal(list.u8(), 0);
  }
  async create(name: string) {
    this.send(creation(name));
    const result = await this.read(Out.CreateCharacterResult);
    assert.equal(result.u8(), 0);
    return result.i32();
  }
  async select(id: number) {
    this.send(new Writer(In.SelectCharacter).i32(id));
    const r = await this.read(Out.ClientConnectToServerLogin);
    assert.equal(r.u16(), 0);
    assert.deepEqual([...r.bytes(4)], [127, 0, 0, 1]);
    const port = r.u16();
    assert.equal(r.i32(), id);
    return port;
  }
  async load(id: number) {
    this.send(new Writer(In.CharacterLoad).i32(id));
    const r = await this.read(Out.SetField);
    const channel = r.i32();
    assert.equal(r.u8(), 1);
    assert.equal(r.u8(), 1);
    r.bytes(16);
    assert.equal(r.u16(), 65535);
    assert.equal(r.i32(), id);
    // Independently consume the entire starter profile so layout drift after
    // the character ID also fails the TCP tests.
    const name = r.bytes(13).toString('latin1').split('\0')[0]!;
    assert.match(name, /^[A-Za-z0-9]{4,12}$/);
    assert.equal(r.u8(), 0);
    assert.equal(r.u8(), 0);
    assert.equal(r.i32(), 20000);
    assert.equal(r.i32(), 30030);
    r.bytes(8);
    assert.equal(r.u8(), 1);
    assert.equal(r.i16(), 0);
    assert.deepEqual(
      Array.from({ length: 10 }, () => r.i16()),
      [7, 6, 6, 6, 50, 50, 5, 5, 0, 0],
    );
    assert.equal(r.i32(), 0);
    assert.equal(r.i16(), 0);
    assert.equal(r.i32(), 180000000);
    assert.equal(r.u8(), 0);
    r.bytes(16);
    assert.equal(r.u8(), 20);
    assert.equal(r.i32(), 0);
    for (const [slot, item] of [
      [5, 1040002],
      [6, 1060002],
      [7, 1072001],
      [11, 1302000],
    ] as const) {
      assert.equal(r.u8(), slot);
      assert.equal(r.i32(), item);
      assert.equal(r.u8(), 0);
      r.bytes(8 + 2 + 30);
    }
    assert.equal(r.u16(), 0);
    for (let i = 0; i < 5; i++) assert.equal(r.u16(), 24);
    r.bytes(8);
    for (let i = 0; i < 5; i++) assert.equal(r.i32(), 999999999);
    assert.equal(r.remaining, 48);
    return channel;
  }
}
export function creation(name: string, str = 7) {
  return new Writer(In.CreateCharacter)
    .string(name)
    .i32(20000)
    .i32(30030)
    .i32(0)
    .i32(0)
    .i32(1040002)
    .i32(1060002)
    .i32(1072001)
    .i32(1302000)
    .u8(str)
    .u8(6)
    .u8(6)
    .u8(6);
}
