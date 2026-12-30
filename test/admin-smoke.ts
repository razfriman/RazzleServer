// Optional real-browser integration check. Build first and set RAZZLE_CHROME
// to a Chromium executable when Google Chrome is not installed.
import { strict as assert } from 'node:assert';
import { chromium } from 'playwright-core';
import { settings } from '../src/config.ts';
import { Runtime } from '../src/server/runtime.ts';
import { startBrowser } from '../src/browser/host.ts';
import { player } from './web.ts';

const browser = await chromium.launch(
  process.env.RAZZLE_CHROME ? { executablePath: process.env.RAZZLE_CHROME } : { channel: 'chrome' },
);
const runtime = new Runtime(
  settings.parse({
    Database: ':memory:',
    ClientArchive: '',
    Worlds: [{ Id: 0, Name: 'Tespia', Channels: 2 }],
  }),
).start();
const host = await startBrowser(runtime, 0);
const base = 'http://127.0.0.1:' + host.port;
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(6500);
  const peer = await player(host.port, 'Traveler', true, 60000);
  await runtime.store.login('Operator', 'testing', true);
  assert(runtime.store.configureAccount('Operator', 0, true));
  await page.goto(base + '/admin');
  await page.fill('#signin-name', 'Operator');
  await page.fill('#signin-password', 'testing');
  await page.click('#signin-form button');
  await page.locator('#nav').waitFor();
  await page.getByRole('link', { name: 'Game content' }).click();
  await page.getByRole('link', { name: 'Drop rules' }).click();
  await page.getByLabel('Reason', { exact: true }).fill('Local smoke test');
  await page.getByRole('button', { name: 'Review change' }).click();
  await page.getByRole('button', { name: 'Confirm publication' }).click();
  const withdraw = page.getByRole('button', { name: 'Withdraw' });
  await withdraw.waitFor();
  page.once('dialog', (d) => void d.accept('Undo smoke test'));
  await withdraw.click();
  await withdraw.waitFor({ state: 'detached' });
  await page.getByRole('link', { name: 'Explore', exact: true }).click();
  await page.getByPlaceholder('Name or ID').fill('240010501');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page
    .getByRole('link', { name: /Forest of the Priest/ })
    .first()
    .click();
  await page.getByRole('button', { name: 'Find route' }).waitFor();
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search the game' }).fill('player:Traveler');
  await page.getByRole('option', { name: /Traveler/ }).waitFor();
  await page.keyboard.press('Enter');
  await page.getByText('Inventory and progression', { exact: true }).waitFor();
  await page.getByPlaceholder('Shown to the player').fill('Support test');
  await page.getByPlaceholder('Ticket or explanation').fill('Test ticket');
  await page.getByRole('button', { name: 'Review action' }).click();
  await page.getByRole('button', { name: 'Confirm action' }).click();
  await peer.read('notice', (e) => e.text.includes('Support test'));
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search the game' }).fill('setting:ExperienceRate');
  await page.getByRole('option', { name: /EXP rate/ }).waitFor();
  await page.keyboard.press('Enter');
  await page.locator('[data-setting=ExperienceRate] input:focus').waitFor();
  await page.getByRole('link', { name: 'World explorer' }).click();
  await page.locator('.wm canvas').waitFor();
  await page.getByRole('button', { name: 'Test walk' }).click();
  await page.locator('.wm canvas').click();
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: 'End test' }).click();
  await page.getByRole('button', { name: 'Edit map' }).click();
  await page.locator('.wm-side input').first().waitFor();
  const field = runtime.channels[0]!.field(peer.field.id)!;
  const npcCount = field.npcs.size;
  await page.getByPlaceholder('Why this change?').fill('Preview a temporary NPC');
  await page.getByRole('button', { name: 'Review change' }).click();
  await page.getByRole('button', { name: 'Confirm publication' }).click();
  const reverse = page.getByRole('button', { name: 'Reverse', exact: true });
  await reverse.waitFor();
  assert.equal(field.npcs.size, npcCount + 1);
  page.once('dialog', (d) => void d.accept('Complete smoke test'));
  await reverse.click();
  await reverse.waitFor({ state: 'detached' });
  assert.equal(field.npcs.size, npcCount);
  await page.getByRole('link', { name: 'Players online' }).click();
  await page.getByRole('button', { name: 'Inspect', exact: true }).click();
  await page.getByText('Inventory and progression', { exact: true }).waitFor();
  await page.click('#signout');
  await page.locator('#signin').waitFor();
  peer.ws.close();
  await page.goto(base);
  await page.locator('#bt-guest').click();
  await page.click('#bt-goworld');
  await page.fill('#char-name', 'Voyager');
  await page.click('#bt-yes');
  await page.locator('#game').waitFor();
  const avatar = runtime.channels[0]!.online.get('voyager')!;
  const before = avatar.body.position.x;
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(250);
  await page.keyboard.up('ArrowRight');
  assert.notEqual(avatar.body.position.x, before);
  // Exercise a live field rebase with new geometry while the browser is drawing.
  const channel = avatar.channel;
  for (const tool of [
    { kind: 'platform', x: -100, y: -120, x2: 100, y2: -100 },
    { kind: 'ladder', x: 70, y: -120, y2: 95 },
    { kind: 'rope', x: -70, y: -120, y2: 95 },
    { kind: 'platform', x: -90, y: -120, x2: -90, y2: 0 },
  ]) {
    runtime.edits.apply(
      channel,
      avatar.c.map,
      {
        action: 'add',
        revision: runtime.edits.view(channel, avatar.c.map).revision,
        reason: 'Browser test',
        timing: { scope: 'temporary' },
        tool,
      },
      'Test',
      (_, message) => {
        throw Error(message);
      },
    );
  }
  await page.waitForTimeout(300);
  assert.equal(avatar.field.info.climbs?.length, 2);
  // The fallback world needs a visible lead pet even without WZ frames.
  avatar.c.skills[8] = 1;
  for (const id of [5000001, 5000000, 5000002]) {
    assert(avatar.give(id, 1));
    avatar.companions.toggle(avatar.c.items.find((i) => i.id === id)!);
  }
  avatar.stats();
  avatar.flush();
  await page.keyboard.press('q');
  await page.getByRole('tab', { name: 'Pet', exact: true }).click();
  await page.getByRole('button', { name: /Brown Kitty/ }).waitFor();
  assert(
    await page.locator('.w-equip canvas.portrait').evaluate((node) => {
      const canvas = node as HTMLCanvasElement;
      return canvas
        .getContext('2d')!
        .getImageData(0, 0, canvas.width, canvas.height)
        .data.some((x) => x !== 0);
    }),
  );
  await page.getByRole('button', { name: /Brown Kitty/ }).click();
  await page.getByRole('button', { name: /★ Brown Kitty/ }).waitFor();
  assert.equal(avatar.companions.petUid, avatar.c.items.find((i) => i.id === 5000000)?.uid);
  assert.equal(runtime.metrics.failures, 0);
  assert.deepEqual(errors, []);
  console.log('Browser smoke passed');
} finally {
  await browser.close();
  await host.close();
  runtime.close();
}
