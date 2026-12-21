import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { groupOf } from '../src/server/art.ts';
import { Runtime } from '../src/server/runtime.ts';
import { png } from '../src/wz/png.ts';

test('assets fall into groups a person can redraw as a set', () => {
  assert.deepEqual(groupOf('Mob/0100100.img/stand/0'), { id: 'Mob/0100100.img', category: 'Mob' });
  assert.deepEqual(groupOf('Item/Consume/0200.img/02000000/info/icon'), {
    id: 'Item/Consume/0200.img/02000000',
    category: 'Item',
  });
  assert.deepEqual(groupOf('Skill/200.img/skill/2001002/effect/0'), {
    id: 'Skill/200.img/skill/2001002',
    category: 'Skill',
  });
  assert.equal(groupOf('Character/Coat/01040002.img/walk1/0/mail').category, 'Character/Coat');
  assert.equal(groupOf('Character/00002000.img/stand1/0/body').category, 'Character/Body');
  assert.equal(groupOf('Map/Back/grassySoil.img/back/0').category, 'Map/Back');
  assert.deepEqual(groupOf('Sound/UI.img/BtMouseClick'), {
    id: 'Sound/UI.img/BtMouseClick',
    category: 'Sound',
  });
});

const clientPath = process.env.RAZZLE_WZ ?? 'Data/WZ';
const skip = existsSync(clientPath) ? false : 'client archive not installed at ' + clientPath;
test('replacements are tracked, switched and served in place of client art', { skip }, async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'razzle-art-'));
  const put = (path: string, body: Buffer) => {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), body);
  };
  // A 4x redraw of the Snail's standing frame, a click sound, and a misnamed file.
  const ours = png(148, 104, Buffer.alloc(148 * 104 * 4, 200));
  put('Mob/0100100.img/stand/0.png', ours);
  put('Sound/UI.img/BtMouseClick.mp3', Buffer.from('ID3 test sound'));
  put('Mob/0100100.img/stnad.png', ours);
  const runtime = await new Runtime(
    settings.parse({
      Database: ':memory:',
      ClientArchive: clientPath,
      ReplacementFolder: folder,
      Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }],
    }),
  ).start();
  const host = await startBrowser(runtime, 0);
  t.after(async () => {
    await host.close();
    await runtime.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + host.port;
  const bytes = async (path: string) => Buffer.from(await (await fetch(base + path)).arrayBuffer());

  // Players choose: the client's art, ours where it exists, or ours with gaps marked.
  const original = await bytes('/wz/png/Mob/0100100.img/stand/0');
  assert.notDeepEqual(original, ours);
  assert.deepEqual(await bytes('/wz/png/Mob/0100100.img/stand/0?art=new'), ours);
  assert.deepEqual(await bytes('/wz/png/Mob/0100100.img/stand/0?art=mark'), ours);
  assert.deepEqual(
    await bytes('/wz/png/Mob/0100100.img/move/0?art=new'),
    await bytes('/wz/png/Mob/0100100.img/move/0'),
  );
  const marked = await bytes('/wz/png/Mob/0100100.img/move/0?art=mark');
  assert.notDeepEqual(marked, await bytes('/wz/png/Mob/0100100.img/move/0'));
  assert.equal((await fetch(base + '/wz/png/Mob/0100100.img/stand/0?art=other')).status, 404);
  // The client's own pictures show at once on a later visit; ours may be redrawn, so are checked.
  const cache = async (path: string) => (await fetch(base + path)).headers.get('cache-control');
  assert.match((await cache('/wz/png/Mob/0100100.img/move/0?art=new'))!, /stale-while-revalidate/);
  assert.equal(await cache('/wz/png/Mob/0100100.img/stand/0?art=new'), 'private, max-age=60');
  // Asked for by several players at once, a picture is encoded once.
  const { client } = runtime;
  const [one, two] = await Promise.all([0, 1].map(() => client!.png('Mob/0100100.img/hit1/0')));
  assert.equal(one, two);
  assert.equal((await bytes('/wz/sound/UI/BtMouseClick.mp3?art=new')).toString(), 'ID3 test sound');
  assert.notEqual((await bytes('/wz/sound/UI/BtMouseClick.mp3')).toString(), 'ID3 test sound');

  // The portal reports coverage, what players have seen, and files that match nothing.
  await runtime.store.login('Chief', 'testing', true);
  runtime.store.configureAccount('Chief', 0, true);
  let cookie = '';
  const call = async (path: string, body?: unknown) => {
    const res = await fetch(base + '/admin/api' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(cookie && { Cookie: cookie }),
        ...(body !== undefined && { 'Content-Type': 'application/json', Origin: base }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    cookie ||= res.headers.get('set-cookie')?.split(';')[0] ?? '';
    return res;
  };
  assert.equal((await call('/assets')).status, 401);
  await call('/login', { name: 'Chief', password: 'testing' });
  const summary = (await (await call('/assets')).json()) as any;
  assert.ok(summary.totals.total > 100_000);
  assert.equal(summary.totals.replaced, 2);
  assert.ok(summary.totals.seen >= 3);
  assert.deepEqual(summary.strays, ['Mob/0100100.img/stnad']);
  const mobs = summary.categories.find((c: any) => c.id === 'Mob');
  assert.equal(mobs.label, 'Monsters');

  const groups = (await (await call('/assets/groups?category=Mob&filter=replaced')).json()) as any;
  assert.deepEqual(
    groups.rows.map((g: any) => [g.id, g.label, g.replaced]),
    [['Mob/0100100.img', 'Snail', 1]],
  );
  const snail = (await (await call('/assets/group?id=Mob%2F0100100.img')).json()) as any;
  const stand = snail.assets.find((a: any) => a.path === 'Mob/0100100.img/stand/0');
  assert.equal(stand.replacement.scale, 4);
  assert.ok(stand.seen);

  // Keeping the original for a group switches the game back, and one frame can opt in again.
  const decide = (body: object) => call('/assets/decide', body);
  assert.equal(
    (await decide({ target: 'group', id: 'Mob/0100100.img', use: 'old', note: 'Too dark' })).status,
    200,
  );
  assert.deepEqual(await bytes('/wz/png/Mob/0100100.img/stand/0?art=new'), original);
  await decide({ target: 'asset', id: 'Mob/0100100.img/stand/0', use: 'new' });
  assert.deepEqual(await bytes('/wz/png/Mob/0100100.img/stand/0?art=new'), ours);
  const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'));
  assert.equal(manifest.groups['Mob/0100100.img'].use, 'old');
  assert.equal(manifest.groups['Mob/0100100.img'].note, 'Too dark');
  assert.equal(manifest.assets['Mob/0100100.img/stand/0'].use, 'new');
  assert.equal(
    (await decide({ target: 'asset', id: 'Mob/0100100.img/stand/0', use: 'other' })).status,
    400,
  );

  // The work list tells whoever draws the art its size, origin, timing and file name.
  const work = (await (await call('/assets/export?group=Mob%2F0100100.img')).json()) as any;
  const move = work.assets.find((a: any) => a.path === 'Mob/0100100.img/move/0');
  assert.equal(move.file, 'Mob/0100100.img/move/0.png');
  assert.equal(move.label, 'Snail');
  assert.ok(move.width > 0 && move.height > 0 && typeof move.originX === 'number' && move.delay > 0);
  assert.equal(
    (await call('/assets/file/original/' + encodeURIComponent('../../etc/passwd'))).status,
    404,
  );
  assert.deepEqual(
    Buffer.from(await (await call('/assets/file/replacement/Mob/0100100.img/stand/0')).arrayBuffer()),
    ours,
  );

  // New files show up after a rescan; the audit log records the changes.
  put('Mob/0100100.img/move/0.png', ours);
  await call('/assets/rescan', {});
  // Still held back by the group's choice until that is cleared.
  assert.deepEqual(
    await bytes('/wz/png/Mob/0100100.img/move/0?art=new'),
    await bytes('/wz/png/Mob/0100100.img/move/0'),
  );
  await decide({ target: 'group', id: 'Mob/0100100.img', use: null });
  assert.deepEqual(await bytes('/wz/png/Mob/0100100.img/move/0?art=new'), ours);
  const audit = runtime.store.auditPage({ limit: 10, before: 0, search: '' });
  assert.ok(audit.some((e) => e.action === 'assets' && e.detail.includes('keep original')));
});
