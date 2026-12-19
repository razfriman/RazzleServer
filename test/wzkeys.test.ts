import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  Archive,
  ArchiveSet,
  isCanvas,
  keyStream,
  openClient,
  pixels,
  WzError,
} from '../src/wz/archive.ts';
import { writeArchive } from './wzwriter.ts';

const snail = {
  info: { level: 1, maxHP: 8, name: 'Snail' },
  stand: {
    '0': {
      canvas: { width: 2, height: 1, bgra: Buffer.from([1, 2, 3, 255, 4, 5, 6, 128]), chunked: true },
    },
  },
};
const strings = { '100100': { name: 'Snail' }, '9999999': { name: 'Gâteau ★' } };

test('the GMS key stream matches the published first bytes', () => {
  // AES-256 of the GMS IV under the client key: the published start of the GMS WZ key.
  assert.equal(keyStream('gms').take(8).subarray(0, 8).toString('hex'), '96ae3fa448fadd90');
  assert.ok(!keyStream('gms').zero);
  assert.ok(keyStream('none').zero);
  assert.equal(
    keyStream('none')
      .take(64)
      .every((b) => b === 0),
    true,
  );
});

for (const [region, version] of [
  ['none', 40],
  ['gms', 55],
  ['gms', 83],
  ['kms', 55],
] as const) {
  test(`archives keyed for ${region} v${version} are read without being told how`, (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'razzle-wz-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'Data.wz');
    writeFileSync(
      file,
      writeArchive({ 'Mob/0100100.img': snail, 'String/Mob.img': strings }, version, region),
    );
    const a = new Archive(file);
    try {
      assert.equal(a.version, version);
      assert.equal(a.region, region);
      assert.deepEqual(a.list('Mob'), { dirs: [], images: ['0100100.img'] });
      assert.equal(a.get('Mob/0100100.img/info/maxHP'), 8);
      assert.equal(a.get('Mob/0100100.img/info/name'), 'Snail');
      assert.equal(a.get('String/Mob.img/9999999/name'), 'Gâteau ★');
      const canvas = a.get('Mob/0100100.img/stand/0');
      assert.ok(isCanvas(canvas));
      assert.deepEqual([...pixels(canvas)], [3, 2, 1, 255, 6, 5, 4, 128]);
    } finally {
      a.close();
    }
    assert.throws(() => new Archive(file, version + 1), WzError);
  });
}

test('a folder of split files reads as one client', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'razzle-wz-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'Mob.wz'), writeArchive({ '0100100.img': snail }, 55, 'gms'));
  writeFileSync(join(dir, 'String.wz'), writeArchive({ 'Mob.img': strings }, 55, 'gms'));
  writeFileSync(join(dir, 'Base.wz'), writeArchive({ 'smap.img': { body: 'Bd' } }, 55, 'gms'));
  writeFileSync(join(dir, 'notes.txt'), 'ignored');
  const client = openClient(dir)!;
  try {
    assert.ok(client instanceof ArchiveSet);
    assert.equal(client.version, 55);
    assert.deepEqual(client.list('')?.dirs.sort(), ['Mob', 'String']);
    assert.deepEqual(client.list('Mob'), { dirs: [], images: ['0100100.img'] });
    assert.equal(client.get('Mob/0100100.img/info/level'), 1);
    assert.equal(client.get('String/Mob.img/100100/name'), 'Snail');
    assert.equal(client.get('smap.img/body'), 'Bd');
    assert.equal(client.find('Mob/0100100.img/stand/0')?.path, 'Mob/0100100.img/stand/0');
    assert.ok(client.has('Mob/0100100.img'));
    assert.equal(client.image('Npc/9000000.img'), undefined);
  } finally {
    client.close();
  }
  assert.equal(openClient(join(dir, 'missing')), undefined);
});
