import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Broadcast, nextIv, Stream } from '../src/protocol/transport.ts';
import { ProtocolError, Reader, Writer } from '../src/protocol/packet.ts';
import { movement } from '../src/protocol/movement.ts';

// Produced independently with MapleCipher.cs at 46bf198. Each direction uses
// one continuous IV sequence, input byte i = i mod 256. Long frames use SHA-256.
const vectors = [
  [
    '1C121D12F6',
    '851E8A1E07F4DE5E63DF291006C13AEC44419F',
    '8E319B9256BEABFEFFAF099EAB4CC8E2F1BF99C313870BCAE22F89C8E720AA02',
    'A04AC85A1240E83299879C659A98149AD749237CA12811A5EE9BF9558A3EE54C',
    '900948EE0905E300803229FDD98654EE00E6D20463907C856B3D20DFFE8FCC1D',
  ],
  [
    'E3EDE2EDF6',
    '7AE175E107F4DE5E63DF291006C13AEC44419F',
    'E0B9E356BBC6D3D5363FE672D6B46E6A38A000697F4122D27047058FB9CE1689',
    'FF49CA29DBA5293C13558624773B72C8B8FDB4922E88BB31C277080FE160BDC8',
    '45A13680DC8C7FD2E5F8F0967DA9AFA9DBE857E384A13A5D88C159B6368076BB',
  ],
];
test('v40b frames match the C# implementation in both directions', () => {
  assert.equal(nextIv(0), 0xc764bb11);
  for (const toClient of [false, true]) {
    const stream = new Stream(0x12345678, toClient);
    const decoder = new Stream(0x12345678, toClient);
    const payloads = [1, 15, 256, 1500, 65535].map((n) =>
      Buffer.from(Array.from({ length: n }, (_, i) => i)),
    );
    const frames = payloads.map((p) => stream.encode(p));
    assert.deepEqual(
      frames.map((f) =>
        (f.length < 20 ? f.toString('hex') : createHash('sha256').update(f).digest('hex')).toUpperCase(),
      ),
      vectors[+toClient],
    );
    const wire = Buffer.concat(frames);
    const decoded: Buffer[] = [];
    for (let i = 0; i < wire.length; i += 13) decoded.push(...decoder.receive(wire.subarray(i, i + 13)));
    assert.deepEqual(decoded, payloads);
  }
});
test('invalid lengths, wrong IV and truncated strings fail closed', () => {
  assert.throws(() => [...new Stream(0, false).receive(Buffer.alloc(4))], ProtocolError);
  assert.throws(() => [...new Stream(0, false).receive(Buffer.from('28002800', 'hex'))], ProtocolError);
  assert.throws(() => new Reader(Buffer.from([2, 0, 1])).string(), ProtocolError);
  assert.throws(() => new Writer().zeros(65536), ProtocolError);
});
test('v40 type 8 movement from the original PlayerMovementHandler regression', () => {
  const packet = Buffer.from(
    '14018eff8b0004008eff8b0000000000080004f00008010801008eff8b00000000000800040e0111000000000000000000',
    'hex',
  );
  const body = { position: { x: 0, y: 0 }, stance: 0, foothold: 0 };
  const r = new Reader(packet.subarray(2));
  const path = movement(r, body);
  assert.deepEqual(body, { position: { x: -114, y: 139 }, stance: 4, foothold: 8 });
  assert.equal(path.length, 37);
  assert.equal(r.u8(), 17);
});

test('packet growth, Latin-1 strings, padding and bounds preserve the written prefix', () => {
  const w = new Writer(8, 0).string('').string('café').string('ÿ', 4).point({ x: -40, y: 42 });
  const r = new Reader(w.build());
  r.skip(1);
  assert.equal(r.string(), '');
  assert.equal(r.string(), 'café');
  assert.deepEqual([...r.bytes(4)], [255, 0, 0, 0]);
  assert.deepEqual(r.point(), { x: -40, y: 42 });
  for (const bytes of [-1, 0.5, NaN, 1]) assert.throws(() => r.skip(bytes), ProtocolError);
  assert.equal(r.remaining, 0);
  const prefix = Buffer.from(w.build());
  assert.throws(() => w.string('abc', 2), ProtocolError);
  assert.throws(() => w.u8(256), RangeError);
  assert.deepEqual(w.build(), prefix);
  w.zeros(65535 - w.length);
  assert.throws(() => w.u8(0), ProtocolError);
  assert.equal(w.build().length, 65535);
  assert.deepEqual(w.build().subarray(0, prefix.length), prefix);
});

test('socket decoder handles every split, bytewise reads and coalesced frames', () => {
  const iv = 0x89abcdef;
  const sender = new Stream(iv, false);
  const packets = [Buffer.from([1]), Buffer.from('longer packet'), Buffer.from([255, 0])];
  const wire = Buffer.concat(packets.map((p) => sender.encode(p)));
  const original = Buffer.from(wire);
  assert.deepEqual([...new Stream(iv, false).receive(wire)], packets);
  assert.deepEqual(wire, original);
  for (let split = 0; split <= wire.length; split++) {
    const stream = new Stream(iv, false);
    const bytes = Buffer.from(wire);
    const got = [
      ...stream.receiveOwned(bytes.subarray(0, split)),
      ...stream.receiveOwned(bytes.subarray(split)),
    ];
    assert.deepEqual(got, packets);
    if (split === 0 || split === 4) {
      assert.equal(got[0]!.buffer, bytes.buffer);
      assert.equal(got[0]!.byteOffset, bytes.byteOffset + 4);
    }
  }
  const stream = new Stream(iv, false);
  assert.deepEqual(
    [...wire].flatMap((b) => [...stream.receiveOwned(Buffer.from([b]))]),
    packets,
  );
  assert.deepEqual([...stream.receiveOwned(wire.subarray(0, 3))], []);
  assert.throws(() => [...stream.receiveOwned(wire.subarray(3, 4))], ProtocolError);
});

test('shared broadcasts match unicast bytes and advance each recipient independently', () => {
  const packet = new Writer(123).string('map update');
  const plain = Buffer.from(packet.build());
  const shared = new Broadcast(packet);
  for (const iv of [1, 0x12345678, 0xdeadbeef]) {
    const stream = new Stream(iv, true);
    const reference = new Stream(iv, true);
    for (let i = 0; i < 3; i++) assert.deepEqual(stream.encode(shared), reference.encode(plain));
    assert.deepEqual(stream.encode(plain), reference.encode(plain));
  }
  assert.deepEqual(packet.build(), plain);
});
