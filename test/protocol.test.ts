import test from 'node:test';
import assert from 'node:assert/strict';
import { ProtocolError, Reader, Writer } from '../src/protocol/packet.ts';
import { movement } from '../src/protocol/movement.ts';

test('truncated strings and oversized packets fail closed', () => {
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
