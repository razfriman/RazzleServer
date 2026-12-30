import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadData } from '../src/game/data.ts';
import { openClient } from '../src/wz/archive.ts';
import { extract, writeData } from '../src/wz/extract.ts';
import { writeArchive } from './wzwriter.ts';

const clientPath = process.env.RAZZLE_WZ ?? 'Data/WZ';
const skip = existsSync(clientPath) ? false : 'client archive not installed at ' + clientPath;

test('the shipped data is exactly what the client holds', { skip }, () => {
  const client = openClient(clientPath)!;
  try {
    const got = extract(client, 'Data/DataCache');
    for (const [name, table] of Object.entries(got)) {
      const want = JSON.parse(readFileSync(`Data/DataCache/${name}.cache`, 'utf8'));
      const [a, b] = name === 'Strings' ? [table, want] : [table.Data, want.Data];
      if (JSON.stringify(a) === JSON.stringify(b)) continue;
      // Name the first entry that differs; rebuild with pnpm data after a reader change.
      const id = Object.keys({ ...a, ...b }).find((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
      assert.deepEqual(a[id!], b[id!], `${name} ${id} differs from the client: run pnpm data`);
    }
  } finally {
    client.close();
  }
});

// A small client in the layout of GMS v55: split files, keyed strings, the
// newer String.wz images, and an NPC whose script sits under info/script.
const v55 = {
  Reactor: {
    '2401001.img': {
      action: '2401001',
      '0': { event: { '0': { type: 0, state: 1 } } },
      '1': { end: 1 },
    },
  },
  Map: {
    'Map/Map9/910000000.img': {
      info: {
        town: 1,
        returnMap: 910000000,
        forcedReturn: 999999999,
        mobRate: 1,
        bgm: 'Bgm05/FreeMarket',
        personalShop: 1,
        VRLeft: -500,
        VRTop: -400,
      },
      ladderRope: { '1': { x: 25, y1: 200, y2: 50, l: 1 } },
      reactor: { '0': { id: '2401001', x: -10, y: 200 } },
      foothold: { '0': { '1': { '1': { x1: -500, y1: 200, x2: 500, y2: 200, force: -100 } } } },
      portal: {
        '0': { pn: 'sp', pt: 0, x: 0, y: 150, tm: 999999999, tn: '' },
        '1': { pn: 'out00', pt: 2, x: 400, y: 150, tm: 100000000, tn: 'market00', script: 'market00' },
      },
      life: {
        '0': { type: 'n', id: '9030000', x: 10, y: 200, cy: 200, fh: 1, rx0: -40, rx1: 60 },
        '1': {
          type: 'm',
          id: '9500100',
          x: -100,
          y: 200,
          cy: 200,
          fh: 1,
          rx0: -150,
          rx1: -50,
          mobTime: 30,
        },
      },
      seat: { '0': { vector: [120, 200] } },
    },
  },
  Mob: {
    '9500100.img': {
      info: {
        level: 55,
        maxHP: 9000,
        exp: 300,
        PADamage: 200,
        fs: 10,
        pushed: 500,
        summonType: 1,
        boss: 0,
      },
      attack1: {
        info: {
          conMP: 5,
          type: 1,
          magic: 1,
          range: { lt: { vector: [-200, -100] }, rb: { vector: [50, 0] } },
        },
      },
    },
  },
  Npc: {
    '9030000.img': { info: { script: { '0': { script: 'fredrick' } }, speak: { '0': 'n0' } } },
  },
  Character: {
    'Weapon/01472030.img': {
      info: { reqLevel: 50, reqLUK: 150, incPAD: 30, tuc: 7, price: 50000, attackSpeed: 4 },
    },
    'Cap/01002357.img': { info: { reqLevel: 1, incSTR: 2, incDEX: 2, cash: 0 } },
  },
  Item: {
    'Consume/0200.img': { '02000019': { info: { price: 750, slotMax: 200 }, spec: { hp: 3000 } } },
    'Cash/0507.img': { '05071000': { info: { cash: 1, slotMax: 1 } } },
  },
  Skill: {
    '410.img': {
      skill: {
        '4101005': {
          level: { '1': { mpCon: 12, damage: 120, bulletConsume: 3, lt: { vector: [-150, -50] } } },
        },
      },
    },
    'MobSkill.img': { '200': { level: { '1': { '0': 9500100, limit: 5, interval: 30, prop: 60 } } } },
  },
  String: {
    'Consume.img': { '2000019': { name: 'Power Elixir Pill' } },
    'Cash.img': { '5071000': { name: 'Megaphone' } },
    'Eqp.img': {
      Eqp: {
        Weapon: { '1472030': { name: 'Steel Avarice' } },
        Cap: { '1002357': { name: 'Zakum Helmet' } },
      },
    },
    'Etc.img': { Etc: { '4000000': { name: 'Blue Snail Shell' } } },
    'Mob.img': { '9500100': { name: 'Ghost Pirate' } },
    'Npc.img': { '9030000': { name: 'Fredrick' } },
    'Skill.img': { '4101005': { name: 'Drain' } },
    'Map.img': {
      victoria: { '910000000': { streetName: 'Hidden Street', mapName: 'Free Market Entrance' } },
    },
  },
};

test('a v55-style client of split files becomes complete server data', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'razzle-v55-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const client = join(dir, 'client');
  const out = join(dir, 'data');
  mkdirSync(client);
  for (const [file, images] of Object.entries(v55)) {
    const flat: Record<string, never> = {};
    for (const [path, tree] of Object.entries(images)) flat[path as never] = tree as never;
    writeFileSync(join(client, file + '.wz'), writeArchive(flat, 55, 'gms'));
  }
  const archive = openClient(client)!;
  try {
    assert.equal(archive.version, 55);
    writeData(archive, out, 'Data/DataCache');
  } finally {
    archive.close();
  }
  const data = loadData(out);
  const market = data.maps.get(910000000)!;
  const mechanics = data.mechanics!;
  assert.deepEqual(mechanics.maps[910000000]?.ladders, [{ id: 1, x: 25, y1: 50, y2: 200, rope: false }]);
  assert.equal(mechanics.maps[910000000]?.reactors?.[0]?.kind.states[0]?.hit, 1);
  assert.equal(mechanics.templates[2401001]?.states[1]?.end, true);
  assert.equal(market.Bgm, 'Bgm05/FreeMarket');
  assert.equal(market.IsTown, true);
  assert.deepEqual(
    market.Portals.map((p) => [p.Label, p.DestinationMapId, p.Type, p.Script]),
    [
      ['sp', 999999999, undefined, undefined],
      ['out00', 100000000, 2, 'market00'],
    ],
  );
  assert.equal(market.Footholds[0]!.DragForce, -100);
  assert.deepEqual(market.Npcs[0]!.Position, { X: 10, Y: 200 });
  assert.equal(market.SpawnPoints[0]!.RespawnTime, 30);
  assert.equal(market.Seats.length, 1);
  const mob = data.mobs.get(9500100)!;
  assert.equal(mob.MaxHealth, 9000);
  assert.equal(mob.Level, 55);
  const raw = JSON.parse(readFileSync(join(out, 'Mobs.cache'), 'utf8')).Data['9500100'];
  assert.deepEqual(raw.Attacks['1'], {
    Id: 1,
    MpConsume: 5,
    Type: 1,
    Magic: true,
    RangeLt: { X: -200, Y: -100 },
    RangeRb: { X: 50 },
  });
  assert.equal(data.npcs.get(9030000)!.Script, 'fredrick');
  const claw = data.items.get(1472030)!;
  assert.deepEqual(
    [claw.IsWeapon, claw.IsTwoHanded, claw.WeaponAttack, claw.RequiredLevel, claw.SalePrice],
    [true, true, 30, 50, 50000],
  );
  assert.equal(data.items.get(1002357)!.Strength, 2);
  assert.equal(data.items.get(2000019)!.CHealth, 3000);
  assert.equal(data.items.get(2000019)!.MaxPerStack, 200);
  assert.ok(data.items.has(5071000));
  assert.equal(data.skills.get(4101005)?.[1]?.CostBullet, 3);
  const strings = JSON.parse(readFileSync(join(out, 'Strings.cache'), 'utf8'));
  assert.equal(strings.Items['1472030'], 'Steel Avarice');
  assert.equal(strings.Items['5071000'], 'Megaphone');
  assert.equal(strings.Items['4000000'], 'Blue Snail Shell');
  assert.equal(strings.Maps['910000000'], 'Hidden Street - Free Market Entrance');
  // What the client never held comes from the base data.
  assert.ok(Object.keys(JSON.parse(readFileSync(join(out, 'Loot.cache'), 'utf8'))).length > 100);
});
