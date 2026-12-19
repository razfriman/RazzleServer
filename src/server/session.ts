import { createHash } from 'node:crypto';
import type { Socket } from 'node:net';
import type { Endpoint, Runtime } from './runtime.ts';
import type { Account } from './store.ts';
import type { Channel } from '../game/field.ts';
import { createCharacter, validName, type Character } from '../game/character.ts';
import { Player } from '../game/player.ts';
import { Reader, Writer, ProtocolError } from '../protocol/packet.ts';
import { In, Out } from '../protocol/opcodes.ts';
import { Broadcast, handshake, type Outgoing } from '../protocol/transport.ts';
import { shopInfo, shopAction } from '../game/shop.ts';
import { summary, shopPackets } from '../protocol/character.ts';

const known = new Set<number>(Object.values(In));
export class Session {
  readonly endpoint: Endpoint;
  readonly host: string;
  private readonly socket: Socket;
  private readonly server: Runtime;
  private readonly io = handshake();
  private account?: Account;
  private selected?: Channel;
  private player?: Player;
  private shopper?: Character;
  private registration?: string;
  private migrating = false;
  private lastPong = Date.now();
  private pingAt = Date.now() + 5000;
  private deadline = Date.now() + 60000;
  private budget = 800;
  private attempts = 0;

  constructor(server: Runtime, socket: Socket, endpoint: Endpoint) {
    this.server = server;
    this.socket = socket;
    this.endpoint = endpoint;
    this.host = socket.remoteAddress!;
  }
  stop() {
    this.socket.destroy();
  }
  private uncork = () => this.socket.uncork();
  private waitForDrain() {
    this.server.metrics.deferredReads++;
    const { socket } = this;
    return new Promise<void>((resolve) => {
      const done = () => {
        socket.off('drain', done);
        socket.off('close', done);
        resolve();
      };
      socket.once('drain', done);
      socket.once('close', done);
    });
  }
  private send = (packet: Outgoing) => {
    if (this.socket.destroyed || this.socket.writableEnded) return;
    if (this.socket.writableLength + packet.length + 4 > 1024 * 1024) {
      this.server.metrics.slowReaders++;
      return this.stop();
    }
    // Coalesce writes from one synchronous burst via writev with no batching timer.
    if (!this.socket.writableCorked) {
      this.socket.cork();
      queueMicrotask(this.uncork);
    }
    this.server.metrics.outbound++;
    this.server.metrics.outboundBytes += packet.length + 4;
    this.socket.write(this.io.outgoing.encode(packet instanceof Broadcast ? packet : packet.build()));
  };
  tick(now: number) {
    this.budget = 800;
    if (this.migrating || (!this.player && !this.shopper)) {
      if (now >= this.deadline) this.stop();
      return;
    }
    if (now - this.lastPong > this.server.config.PingTimeout * 1000) return this.stop();
    if (now >= this.pingAt) {
      this.send(new Writer(Out.Ping));
      this.pingAt = now + 5000;
    }
  }
  async run() {
    try {
      this.socket.setNoDelay();
      this.socket.write(this.io.hello);
      // Async iteration preserves frame order while scrypt is in flight and
      // applies stream backpressure instead of building an unbounded work queue.
      for await (const chunk of this.socket) {
        if (this.migrating) continue;
        for (const payload of this.io.incoming.receiveOwned(chunk)) {
          if (this.migrating) break;
          if (this.socket.writableNeedDrain) await this.waitForDrain();
          if (this.socket.destroyed) return;
          this.server.metrics.inbound++;
          this.server.metrics.inboundBytes += payload.length + 4;
          if (--this.budget < 0) throw new ProtocolError('Packet rate exceeded');
          const r = new Reader(payload),
            op = r.u8();
          if (op === In.Pong) {
            this.lastPong = Date.now();
            continue;
          }
          if (op === In.ClientHash || op === In.ClientCrashReport) continue;
          if (this.endpoint.role === 'login') {
            if (op === In.Login) await this.authenticate(r);
            else this.login(op, r);
          } else if (!this.account && op === In.CharacterLoad) this.load(r.i32());
          else if (this.player) this.play(op, r);
          else if (
            this.shopper &&
            (op === In.SelectChannel || op === In.ChangeChannel || op === In.ChangeField)
          ) {
            const target = this.server.destination(this.selected!.world.Id, this.selected!.index)!;
            this.redirect(this.shopper, target);
          } else if (this.shopper) {
            for (const w of shopAction(this.server.store, this.server.data, this.shopper, op, r))
              this.send(w);
          } else throw new ProtocolError('Expected character load');
        }
      }
    } finally {
      this.stop();
      if (this.account) this.server.release(this.account, this);
      this.player?.leave();
      if (this.shopper && !this.migrating) this.selected?.social.expire(this.shopper.id);
    }
  }
  private async authenticate(r: Reader) {
    if (this.account || ++this.attempts > 8) throw new ProtocolError('Invalid login state');
    const name = r.string(32),
      password = r.string(64);
    r.skip(20);
    const attempt = createHash('sha256')
      .update(JSON.stringify([name, password]))
      .digest('hex');
    const register = this.server.config.EnableAutoRegister && attempt === this.registration;
    const result = await this.server.store.login(name, password, register);
    if (this.socket.destroyed) return;
    this.registration = result === 5 ? attempt : undefined;
    const code = typeof result === 'number' ? result : this.server.claim(result, this) ? 0 : 7;
    const w = new Writer(Out.CheckPasswordResult, 56).u8(code).zeros(5);
    if (typeof result !== 'number' && code === 0) {
      this.account = result;
      this.deadline = Date.now() + 300000;
      w.i32(result.id).u8(result.gender).bool(!!result.admin).u8(1).string(result.name);
    }
    this.send(w.zeros(24));
    if (!this.account) return;
    for (const world of this.server.config.Worlds) {
      const info = new Writer(
        Out.WorldInformation,
        4 + world.Name.length + world.Channels * (world.Name.length + 12),
      )
        .u8(world.Id)
        .string(world.Name)
        .u8(world.Channels);
      for (const channel of this.server.channels) {
        if (channel.world === world)
          info
            .string(world.Name + '-' + channel.index)
            .i32(channel.online.size)
            .u8(world.Id)
            .i16(channel.index);
      }
      this.send(info);
    }
    this.send(new Writer(Out.WorldInformation).u8(255).u8(0));
  }
  private login(op: number, r: Reader) {
    const { account, server } = this;
    if (!account) throw new ProtocolError('Authentication required');
    if (op === In.WorldStatus) {
      return this.send(new Writer(Out.WorldStatus).i16(server.destination(r.u8(), 0) ? 0 : 2));
    }
    if (op === In.SelectChannel) {
      this.selected = server.destination(r.u8(), r.u8())?.channel;
      const w = new Writer(Out.CharacterList, 384);
      if (!this.selected) return this.send(w.u8(8));
      const list = server.store.list(account.id, this.selected.world.Id);
      w.u8(0).u8(list.length);
      for (const c of list) summary(w, c);
      return this.send(w.zeros(8));
    }
    if (!this.selected) throw new ProtocolError('Select a channel first');
    const world = this.selected.world;
    switch (op) {
      case In.CheckName: {
        const name = r.string(32);
        this.send(
          new Writer(Out.CheckNameResult)
            .string(name)
            .bool(!validName(name, server.data) || server.store.taken(name, world.Id)),
        );
        break;
      }
      case In.CreateCharacter: {
        const c = createCharacter(
          r,
          server.data,
          account.id,
          account.gender,
          world.Id,
          server.config.DefaultMapId,
        );
        const w = new Writer(Out.CreateCharacterResult, 128);
        if (c && world.EnableCharacterCreation && server.store.create(c)) summary(w.bool(false), c);
        else w.bool(true);
        this.send(w);
        break;
      }
      case In.DeleteCharacter: {
        r.i32();
        const id = r.i32();
        this.send(
          new Writer(Out.DeleteCharacterResult)
            .i32(id)
            .u8(server.store.delete(account.id, world.Id, id) ? 0 : 10),
        );
        break;
      }
      case In.SelectCharacter: {
        const id = r.i32();
        const c = server.store.list(account.id, world.Id).find((c) => c.id === id);
        if (!c) throw new ProtocolError('Unknown character');
        this.redirect(c, server.destination(world.Id, this.selected.index)!);
        break;
      }
      default:
        throw new ProtocolError('Unexpected login packet');
    }
  }
  private redirect(c: Character, target: Endpoint) {
    const address = this.server.config.Advertise ?? this.socket.localAddress!;
    const ip = Buffer.from(address.split('.').map(Number));
    const login = this.endpoint.role === 'login';
    const w = login
      ? new Writer(Out.ClientConnectToServerLogin).zeros(2)
      : new Writer(Out.ClientConnectToServer).bool(true);
    w.bytes(ip).u16(target.port);
    if (login) w.i32(c.id).u8(0);
    this.player?.leave(true);
    this.player = undefined;
    this.server.transfer(this, this.account!, c, target, target.channel ?? this.selected!);
    this.migrating = true;
    this.deadline = Date.now() + 5000;
    this.send(w);
  }
  private load(id: number) {
    const { account, character, channel } = this.server.redeem(this, id);
    this.account = account;
    this.selected = channel;
    this.lastPong = Date.now();
    if (this.endpoint.role === 'shop') {
      this.shopper = character;
      for (const w of shopPackets(character, this.server.data)) this.send(w);
      for (const w of shopInfo(this.server.store, character)) this.send(w);
      return;
    }
    const { store, config, channels } = this.server;
    this.player = new Player({
      store,
      config,
      channel,
      character,
      admin: !!account.admin,
      send: this.send,
      announce: (w) => {
        const packet = new Broadcast(w);
        for (const ch of channels)
          if (ch.world === channel.world) for (const other of ch.online.values()) other.send(packet);
      },
      lookup: (name) => {
        for (const other of channels) {
          if (other.world !== channel.world) continue;
          const p = other.online.get(name.toLowerCase());
          if (p) return p;
        }
      },
    });
    this.player.join();
  }
  private play(op: number, r: Reader) {
    const p = this.player!;
    if (
      (op === In.ChangeChannel || op === In.FieldConnectCashShop) &&
      (p.instance ||
        p.inTransit ||
        (op === In.ChangeChannel ? p.field.info.IsUnableToChangeChannel : p.field.info.IsUnableToShop))
    )
      return this.send(new Writer(Out.IncorrectChannelNumber).u8(1));
    if (op === In.FieldConnectCashShop) return this.redirect(p.c, this.server.shop);
    if (op === In.ChangeChannel) {
      const target = this.server.destination(p.c.world, r.u8());
      if (!target || target === this.endpoint)
        return this.send(new Writer(Out.IncorrectChannelNumber).u8(1));
      return this.redirect(p.c, target);
    }
    if (!known.has(op)) this.server.metrics.unknown++;
    p.handle(op, r);
    p.flush();
  }
}
