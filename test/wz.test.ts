import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { deflateSync, inflateSync } from 'node:zlib';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Motion } from '../src/client/physics.ts';
import { loadData, point } from '../src/game/data.ts';
import { Runtime } from '../src/server/runtime.ts';
import { Archive, isCanvas, pixels, WzError, type Props } from '../src/wz/archive.ts';
import { ClientAssets, mapPath } from '../src/wz/assets.ts';
import { png } from '../src/wz/png.ts';
import { packOf, unpacker, type Picture } from '../src/client/packs.ts';

// Build a minimal unencrypted PKG1 archive with the v40 layout.
class Bytes {
  parts: Buffer[] = [];
  get length() {
    return this.parts.reduce((n, p) => n + p.length, 0);
  }
  raw(b: Buffer | number[]) {
    this.parts.push(Buffer.from(b));
    return this;
  }
  u8(v: number) {
    return this.raw([v & 0xff]);
  }
  u16(v: number) {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(v);
    return this.raw(b);
  }
  u32(v: number) {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v >>> 0);
    return this.raw(b);
  }
  int(v: number) {
    if (v > -128 && v < 128) return this.u8(v);
    this.u8(0x80);
    const b = Buffer.alloc(4);
    b.writeInt32LE(v);
    return this.raw(b);
  }
  str(s: string) {
    this.u8(-s.length);
    return this.raw([...s].map((c, i) => c.charCodeAt(0) ^ ((0xaa + i) & 0xff)));
  }
  block(s: string) {
    return this.u8(0x73).str(s);
  }
  build() {
    return Buffer.concat(this.parts);
  }
}
function props(entries: [string, (b: Bytes) => void][]) {
  const b = new Bytes().int(entries.length);
  for (const [name, write] of entries) write(b.u8(0).str(name));
  return b;
}
const extended = (body: Bytes) => (b: Bytes) => {
  const data = body.build();
  b.u8(9).u32(data.length).raw(data);
};
function canvas(
  width: number,
  height: number,
  argb4444: Buffer,
  children: [string, (b: Bytes) => void][],
) {
  const data = deflateSync(argb4444);
  const body = new Bytes().block('Canvas').u8(0).u8(1).u16(0).raw(props(children).build());
  body
    .int(width)
    .int(height)
    .int(1)
    .u8(0)
    .u32(0)
    .u32(data.length + 1)
    .u8(0)
    .raw(data);
  return extended(body);
}
const vector = (x: number, y: number) => extended(new Bytes().block('Shape2D#Vector2D').int(x).int(y));
const link = (path: string) => extended(new Bytes().block('UOL').u8(0).u8(0).str(path));
function archive() {
  // Two pixels: opaque red and half-transparent blue in ARGB4444.
  const image = new Bytes()
    .block('Property')
    .u16(0)
    .raw(
      props([
        [
          'info',
          extended(
            new Bytes()
              .block('Property')
              .u16(0)
              .raw(props([['level', (b) => b.u8(3).int(7)]]).build()),
          ),
        ],
        [
          'stand',
          extended(
            new Bytes()
              .block('Property')
              .u16(0)
              .raw(
                props([
                  ['0', canvas(2, 1, Buffer.from([0x00, 0xff, 0x0f, 0x80]), [['origin', vector(1, 1)]])],
                  ['1', link('0')],
                ]).build(),
              ),
          ),
        ],
        ['name', (b) => b.u8(8).u8(0).str('Snail')],
      ]).build(),
    )
    .build();
  const start = 60;
  let hash = 0;
  for (const ch of '40') hash = hash * 32 + ch.charCodeAt(0) + 1;
  const encode = (pos: number, target: number) => {
    let v = ((pos - start) ^ 0xffffffff) >>> 0;
    v = Math.imul(v, hash) >>> 0;
    v = (v - 0x581c3f6d) >>> 0;
    const r = v & 0x1f;
    v = ((v << r) | (v >>> (32 - r))) >>> 0;
    return (v ^ (target - start * 2)) >>> 0;
  };
  // Root: one directory. Its listing: one image. Offsets are fixed up below.
  const root = new Bytes().int(1).u8(3).str('Mob').int(0).int(0);
  const rootOffsetAt = start + 2 + root.length;
  const dirAt = rootOffsetAt + 4;
  const dir = new Bytes().int(1).u8(4).str('0100100.img').int(image.length).int(0);
  const dirOffsetAt = dirAt + dir.length;
  const imageAt = dirOffsetAt + 4;
  const header = Buffer.alloc(start);
  header.write('PKG1', 0, 'latin1');
  header.writeUInt32LE(start, 12);
  header.write('Package file v1.0', 16, 'latin1');
  const version =
    0xff ^ ((hash >>> 24) & 0xff) ^ ((hash >>> 16) & 0xff) ^ ((hash >>> 8) & 0xff) ^ (hash & 0xff);
  return new Bytes()
    .raw(header)
    .u16(version)
    .raw(root.build())
    .u32(encode(rootOffsetAt, dirAt))
    .raw(dir.build())
    .u32(encode(dirOffsetAt, imageAt))
    .raw(image)
    .build();
}

test('reads a v40 archive: directories, masked strings, numbers, canvases and links', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'razzle-wz-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'Data.wz');
  writeFileSync(file, archive());
  assert.throws(() => new Archive(file, 41), WzError);
  const a = new Archive(file);
  t.after(() => a.close());
  assert.deepEqual(a.list(''), { dirs: ['Mob'], images: [] });
  assert.deepEqual(a.list('Mob')?.images, ['0100100.img']);
  assert.equal(a.get('Mob/0100100.img/info/level'), 7);
  assert.equal(a.get('Mob/0100100.img/name'), 'Snail');
  const frame = a.find('Mob/0100100.img/stand/1');
  assert.equal(frame?.path, 'Mob/0100100.img/stand/0');
  assert.ok(isCanvas(frame?.value));
  assert.deepEqual([...pixels(frame.value)], [255, 0, 0, 255, 0, 0, 255, 136]);
  const assets = new ClientAssets(a);
  assert.deepEqual(assets.life('mob', 100100), {
    stand: [
      { src: 'Mob/0100100.img/stand/0', x: -1, y: -1, w: 2, h: 1 },
      { src: 'Mob/0100100.img/stand/0', x: -1, y: -1, w: 2, h: 1 },
    ],
  });
  assert.equal(assets.life('mob', 100101), undefined);
  assert.equal(await assets.png('Mob/0100100.img/name'), undefined);
  const encoded = (await assets.png('Mob/0100100.img/stand/0'))!;
  assert.equal(encoded.toString('latin1', 1, 4), 'PNG');
  assert.equal(encoded.readUInt32BE(16), 2);
});

test('PNG output stores straight RGBA rows behind filter bytes', () => {
  const out = png(1, 2, Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]));
  const idat = out.indexOf('IDAT');
  const length = out.readUInt32BE(idat - 4);
  assert.deepEqual(
    [...inflateSync(out.subarray(idat + 4, idat + 4 + length))],
    [0, 1, 2, 3, 4, 0, 5, 6, 7, 8],
  );
});

test('climbing grabs a ladder from below, steps off the top and jumps away sideways', () => {
  const ladders = [{ id: 1, x: 100, y1: -200, y2: -20, rope: false }];
  const m = new Motion(
    [
      { x: 0, y: 0, x2: 300, y2: 0, id: 1 },
      { x: 60, y: -200, x2: 160, y2: -200, id: 2 },
    ],
    { x: 104, y: 0 },
    ladders,
  );
  const held = () => m.climb?.id;
  m.vdir = -1;
  m.step(1 / 30);
  assert.equal(held(), 1);
  assert.equal(m.x, 100);
  for (let i = 0; i < 90 && held(); i++) m.step(1 / 30);
  assert.equal(held(), undefined);
  assert.equal(m.floor, 2);
  assert.equal(m.y, -200);
  // Down from the top grabs again. A sideways jump lets go.
  m.vdir = 1;
  m.step(1 / 30);
  assert.equal(held(), 1);
  m.jump(false);
  assert.equal(held(), 1, 'jumping straight up keeps hold');
  m.vdir = 0;
  m.dir = 1;
  m.jump(false);
  assert.equal(held(), undefined);
  for (let i = 0; i < 60; i++) m.step(1 / 30);
  assert.equal(m.floor, 1);
});

// The remaining tests need the original client archive. They are skipped when
// it is absent so the suite runs without distributing client files.
const clientPath = process.env.RAZZLE_WZ ?? 'Data/WZ';
const skip = existsSync(clientPath) ? false : 'client archive not installed at ' + clientPath;

test('the data cache matches the client archive for maps, life and portals', { skip }, () => {
  const client = ClientAssets.open(clientPath)!;
  const data = loadData('Data/DataCache', { supplementMaps: false });
  try {
    const a = client.archive;
    const maps = new Set<number>();
    for (const group of a.list('Map/Map')!.dirs)
      for (const img of a.list('Map/Map/' + group)!.images) maps.add(Number(img.slice(0, 9)));
    assert.deepEqual([...maps].sort(), [...data.maps.keys()].sort());
    const mobs = a.list('Mob')!.images.map((x) => Number(x.slice(0, 7)));
    const npcs = a.list('Npc')!.images.map((x) => Number(x.slice(0, 7)));
    assert.deepEqual(mobs.sort(), [...data.mobs.keys()].sort());
    assert.deepEqual(npcs.sort(), [...data.npcs.keys()].sort());
    for (const [id, info] of data.maps) {
      const img = a.image(mapPath(id))!;
      const portals = [...((img.get('portal') as Props | undefined)?.values() ?? [])] as Props[];
      assert.equal(portals.length, info.Portals.length, `portals in ${id}`);
      info.Portals.forEach((p, i) => {
        const c = portals[i]!;
        assert.deepEqual(
          [c.get('pn'), c.get('tm'), c.get('x'), c.get('y')],
          [p.Label, p.DestinationMapId ?? 0, point(p.Position).x, point(p.Position).y],
          `portal ${i} in ${id}`,
        );
      });
      const life = [...((img.get('life') as Props | undefined)?.values() ?? [])] as Props[];
      assert.deepEqual(
        life.filter((l) => l.get('type') === 'n' && !l.get('hide')).map((l) => Number(l.get('id'))),
        info.Npcs.map((n) => n.MapleId),
        `npcs in ${id}`,
      );
    }
  } finally {
    client.close();
  }
});

test(
  'client scenes, life, icons and composed looks resolve to drawable canvases',
  { skip },
  async () => {
    const client = ClientAssets.open(clientPath)!;
    try {
      const field = client.map(40000)!;
      assert.equal(field.bgm, 'Bgm00/RestNPeace');
      assert.ok(field.backs.length && field.layers.flat().length > 100 && field.portal.length);
      assert.ok(field.ladders.some((l) => l.rope) && field.ladders.some((l) => !l.rope));
      assert.ok(client.sound(field.bgm!)!.length > 100000);
      assert.ok(client.life('mob', 100100)?.move?.length);
      assert.ok(client.life('npc', 9900000)?.stand?.length);
      assert.equal(client.icon(0).length, 4);
      assert.ok(await client.png(client.icon(2000000)[0]!.src));
      const look = client.look(0, 20000, 30030, [1040002, 1060002, 1072001, 1302000])!;
      assert.deepEqual(
        [look.stand, look.walk, look.attack, look.sfx],
        ['stand1', 'walk1', 'swingO1', 'swordL'],
      );
      for (const name of [
        'Weapon/swordL/Attack',
        'Mob/0100100/Die',
        'Game/PickUpItem',
        'Skill/1111004/Use',
      ])
        assert.ok(client.sound(name)?.length, name);
      const parts = look.actions.stand1![0]!.parts;
      // Body, arm, head, face, hair, coat, pants, shoes and sword are all anchored.
      assert.ok(parts.length >= 9, String(parts.length));
      assert.ok((await Promise.all(parts.map((p) => client.png(p.src)))).every(Boolean));
      const feet = Math.max(...parts.filter((p) => p.src.includes('00002000')).map((p) => p.y + p.h));
      assert.equal(feet, 0);
      assert.ok(look.actions.ladder?.length && look.actions.rope?.length);
    } finally {
      client.close();
    }
  },
);

test('the browser host serves client art and refuses other paths', { skip }, async (t) => {
  const runtime = await new Runtime(
    settings.parse({
      Database: ':memory:',
      ClientArchive: clientPath,
      Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }],
    }),
  ).start();
  const host = await startBrowser(runtime, 0);
  t.after(async () => {
    await host.close();
    await runtime.close();
  });
  const get = (path: string) => fetch('http://127.0.0.1:' + host.port + path);
  const status = (await (await get('/wz/status')).json()) as { available: boolean; version: string };
  assert(status.available && status.version);
  // Asked for by version, art may be kept for good; otherwise the browser checks again.
  const lasting = async (path: string) => (await get(path)).headers.get('cache-control')!;
  assert.match(await lasting('/wz/map/40000.json?v=' + status.version), /immutable/);
  assert.equal(await lasting('/wz/map/40000.json?v=old'), 'no-cache');
  // A pack holds the same pictures as asking one by one.
  const pack = await get('/wz/pack/Mob/0100100.img/move?v=' + status.version);
  assert.match(pack.headers.get('cache-control')!, /immutable/);
  const pictures: Picture[] = [];
  const feed = unpacker((p) => pictures.push(p));
  const bytes = new Uint8Array(await pack.arrayBuffer());
  // However the bytes are cut up on the way.
  for (let i = 0; i < bytes.length; i += 97) feed(bytes.subarray(i, i + 97));
  assert(pictures.length > 1);
  for (const { src, type, body } of pictures) {
    assert.equal(type, 'image/png');
    assert.equal(packOf(src), 'Mob/0100100.img/move');
    const one = new Uint8Array(await (await get('/wz/png/' + src)).arrayBuffer());
    assert.deepEqual(body, one);
  }
  const image = await get('/wz/png/Mob/0100100.img/stand/0');
  assert.equal(image.headers.get('content-type'), 'image/png');
  const map = (await (await get('/wz/map/40000.json')).json()) as { ladders: unknown[] };
  assert.ok(map.ladders.length);
  assert.equal((await get('/wz/sound/Bgm00/RestNPeace.mp3')).headers.get('content-type'), 'audio/mpeg');
  assert.equal((await get('/wz/sound/Weapon/swordL/Attack.mp3')).status, 200);
  // The login field stacks the title, world, roster and creation stages.
  const login = (await (await get('/wz/login.json')).json()) as {
    backs: unknown[];
    layers: unknown[];
    bounds: { top: number };
  };
  assert.ok(login.backs.length && login.layers.length && login.bounds.top < -1800);
  const beam = (await (await get('/wz/frames/UI/Login.img/CharSelect/effect/1.json')).json()) as {
    src: string;
  }[];
  assert.ok(beam.length > 1 && beam.every((f) => f.src.startsWith('UI/Login.img/')));
  for (const bad of [
    '/wz/frames/UI/Login.img/Nothing.json',
    '/wz/frames/..%2FData.wz.json',
    '/wz/png/Mob/0100100.img/info',
    '/wz/png/..%2FData.wz',
    '/wz/png/Mob/0100100.img/stand/0%00',
    '/wz/map/abc.json',
    // Only the packs a page would ask for, never a whole file of large ones.
    '/wz/pack/Mob/0100100.img',
    '/wz/pack/Map/Obj/houseGS.img',
    '/wz/pack/String/Map.img',
    '/wz/sound/Effect/x.mp3',
    '/wz/sound/String/Map.mp3',
  ])
    assert.equal((await get(bad)).status, 404, bad);
});
