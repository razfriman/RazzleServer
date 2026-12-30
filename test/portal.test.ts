import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request } from 'node:http';
import test from 'node:test';
import { settings } from '../src/config.ts';
import { startBrowser } from '../src/browser/host.ts';
import { Runtime } from '../src/server/runtime.ts';
import { player } from './web.ts';

/** A browser tab on the portal: it keeps its session cookie and sends the page's own Origin. */
function portal(port: number) {
  const base = 'http://127.0.0.1:' + port;
  let cookie = '';
  async function call(path: string, body?: unknown, origin = base) {
    const res = await fetch(base + '/admin/api' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(cookie && { Cookie: cookie }),
        ...(body !== undefined && { 'Content-Type': 'application/json', Origin: origin }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0]!;
    return { status: res.status, body: (await res.json()) as any, set };
  }
  return { call, signIn: (name: string, password = 'testing') => call('/login', { name, password }) };
}

test('the admin portal signs in administrators only and refuses other sites', async (t) => {
  const runtime = await new Runtime(
    settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
  ).start();
  const host = await startBrowser(runtime, 0);
  t.after(async () => {
    await host.close();
    await runtime.close();
  });
  for (const name of ['Chief', 'Pleb'])
    assert.equal(typeof (await runtime.store.login(name, 'testing', true)), 'object');
  assert(runtime.store.configureAccount('Chief', 0, true));
  const page = await fetch(`http://127.0.0.1:${host.port}/admin`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Admin portal/);

  const anon = portal(host.port);
  assert.equal((await anon.call('/overview')).status, 401);
  assert.equal((await anon.call('/content')).status, 401);
  assert.equal((await anon.call('/content', {})).status, 401);
  const pleb = portal(host.port);
  const refused = await pleb.signIn('Pleb');
  assert.equal(refused.status, 401);
  assert.equal(refused.body.error, 'Only administrators can use the admin portal.');
  assert.equal((await pleb.call('/overview')).status, 401);
  assert.equal((await anon.signIn('Chief', 'wrong')).body.error, 'Wrong account name or password.');

  // Another site's page cannot sign in or send changes, even with a session.
  const chief = portal(host.port);
  assert.equal(
    (await chief.call('/login', { name: 'Chief', password: 'testing' }, 'http://evil.example')).status,
    403,
  );
  const signed = await chief.signIn('Chief');
  assert.equal(signed.status, 200);
  assert.match(signed.set!, /HttpOnly; SameSite=Strict/);
  assert.equal((await chief.call('/me')).body.name, 'Chief');
  assert.equal((await chief.call('/content?group=map&id=240010501')).body.kind, 'map');
  assert.equal((await chief.call('/content', {})).status, 400);
  assert.equal(
    (await chief.call('/broadcast', { world: 0, text: 'hi' }, 'http://evil.example')).status,
    403,
  );
  // Nor can a page reach it through another host name pointed at this machine.
  const rebound = await new Promise<number>((resolve, reject) =>
    request(
      { port: host.port, path: '/admin/api/me', headers: { Host: 'evil.example:' + host.port } },
      (res) => resolve(res.statusCode!),
    )
      .on('error', reject)
      .end(),
  );
  assert.equal(rebound, 403);

  // Repeated failures from one address are slowed down.
  const guesser = portal(host.port);
  for (let i = 0; i < 8; i++) await guesser.signIn('Chief', 'guess' + i);
  assert.equal((await guesser.signIn('Chief')).status, 429);

  // Signing out ends the session.
  assert.equal((await chief.call('/logout', {})).status, 200);
  assert.equal((await chief.call('/me')).status, 401);
});

test(
  'administrators manage players, accounts and settings from the portal',
  { timeout: 20000 },
  async (t) => {
    const runtime = await new Runtime(
      settings.parse({ Database: ':memory:', Worlds: [{ Id: 0, Name: 'Tespia', Channels: 1 }] }),
    ).start();
    const host = await startBrowser(runtime, 0);
    const rowdy = await player(host.port, 'Rowdy', true);
    t.after(async () => {
      rowdy.ws.close();
      await host.close();
      await runtime.close();
    });
    for (const name of ['Chief', 'Deputy']) await runtime.store.login(name, 'testing', true);
    assert(runtime.store.configureAccount('Chief', 0, true));
    assert(runtime.store.configureAccount('Deputy', 0, true));
    const chief = portal(host.port);
    const deputy = portal(host.port);
    await chief.signIn('Chief');
    await deputy.signIn('Deputy');

    const overview = (await chief.call('/overview')).body;
    assert.equal(overview.online, 1);
    assert.equal(overview.accounts, 3);
    assert.equal(overview.admins, 2);
    const online = (await chief.call('/players')).body.players;
    assert.deepEqual(
      online.map((p: { name: string }) => p.name),
      ['Rowdy'],
    );
    const account = online[0].account as number;

    // Search finds accounts by character name too, and the detail lists characters.
    const found = (await chief.call('/accounts?q=row')).body;
    assert.equal(found.total, 1);
    assert.equal(found.rows[0].online, true);
    const detail = (await chief.call('/accounts/' + account)).body;
    assert.equal(detail.characters[0].name, 'Rowdy');
    assert.equal(detail.characters[0].online, 1);

    // Mutes and promotions reach a player who is online at once.
    const muted = await chief.call('/accounts/' + account, { action: 'mute', minutes: 5 });
    assert.equal(muted.body.text, 'Muted Rowdy for 5 minutes.');
    await rowdy.read('notice', (n) => n.text === 'An administrator muted you for 5 minutes.');
    await chief.call('/accounts/' + account, { action: 'admin' });
    await rowdy.read('notice', (n) => n.text === 'You are now an administrator.');
    await rowdy.read('stats', (s) => !!s.admin);
    await chief.call('/accounts/' + account, { action: 'unadmin' });
    await rowdy.read('stats', (s) => !s.admin);
    const me = (await chief.call('/me')).body.account as number;
    const self = await chief.call('/accounts/' + me, { action: 'unadmin' });
    assert.equal(self.status, 400);

    // A demoted administrator loses the portal straight away.
    const deputyId = (await chief.call('/accounts?q=deputy')).body.rows[0].id;
    await chief.call('/accounts/' + deputyId, { action: 'unadmin' });
    assert.equal((await deputy.call('/me')).status, 401);

    // Live settings and announcements.
    const rate = await chief.call('/settings', { world: 0, key: 'ExperienceRate', value: 3 });
    assert.equal(rate.body.text, 'EXP rate is now 3× in Tespia.');
    assert.equal(runtime.config.Worlds[0]!.ExperienceRate, 3);
    await rowdy.read('notice', (n) => n.text === 'EXP rate is now 3× in Tespia.');
    assert.equal(
      (await chief.call('/settings', { world: 0, key: 'ExperienceRate', value: -1 })).status,
      400,
    );
    const sent = await chief.call('/broadcast', { world: 0, text: 'Maintenance at noon' });
    assert.equal(sent.body.text, 'Sent to 1 player in Tespia.');
    await rowdy.read('broadcast', (b) => b.text === 'Maintenance at noon');

    // A ban disconnects them; a new password works at the next sign-in.
    await chief.call('/accounts/' + account, { action: 'ban', minutes: 60, reason: 'spamming' });
    await rowdy.read('kicked', (k) => k.text === 'This account is banned: spamming');
    await once(rowdy.ws, 'close');
    assert.equal(await runtime.store.login('Rowdy', 'testing', false), 3);
    await chief.call('/accounts/' + account, { action: 'unban' });
    await chief.call('/accounts/' + account, { action: 'password', password: 'fresh-start' });
    assert.equal(typeof (await runtime.store.login('Rowdy', 'fresh-start', false)), 'object');
    assert.equal(await runtime.store.login('Rowdy', 'testing', false), 4);

    // Every change is in the audit log, under the portal administrator's name.
    const audit = (await chief.call('/audit')).body.entries as { actor: string; action: string }[];
    const actions = audit.filter((e) => e.actor === 'Chief (portal)').map((e) => e.action);
    for (const action of [
      'sign in',
      'mute',
      'promote',
      'demote',
      'setting',
      'broadcast',
      'ban',
      'unban',
      'password',
    ])
      assert(actions.includes(action), action + ' is logged');
    const search = (await chief.call('/audit?q=spamming')).body.entries;
    assert.equal(search.length, 1);
    assert.equal(search[0].action, 'ban');
  },
);
