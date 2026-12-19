import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { settings } from '../src/config.ts';
import { LiveSettings } from '../src/server/settings.ts';

test('live settings validate, apply at once and save only what changed', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'razzle-settings-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'appsettings.json');
  const original = {
    RazzleServerConfig: {
      LoginPort: 9000,
      Worlds: [{ Id: 0, Name: 'Tespia', Channels: 2, ExperienceRate: 10 }],
    },
  };
  writeFileSync(file, JSON.stringify(original));
  const config = settings.parse(original.RazzleServerConfig);
  const world = config.Worlds[0]!;
  const live = new LiveSettings(config, []);

  // Without a file, changes are live only.
  assert.equal(live.view(world).saved, false);
  assert.deepEqual(live.set(world, 'MesoRate', 3), {
    ok: true,
    text: 'Meso rate is now 3× in Tespia.',
    told: true,
    warning: undefined,
  });
  assert.equal(world.MesoRate, 3);

  live.file = file;
  assert.equal(live.set(world, 'ExperienceRate', 2.5).ok, true);
  assert.equal(live.set(world, 'DropRate', 5000).text, 'Drop rate must be a number from 0 to 1000.');
  assert.equal(live.set(world, 'EnableAutoRegister', false).text, 'Auto-registration is now off.');
  assert.equal(live.set(world, 'TickerMessage', '  Hello  ').text, 'Ticker set for Tespia.');
  assert.equal(live.set(world, 'TickerMessage', 'x'.repeat(201)).ok, false);
  assert.deepEqual(
    [world.ExperienceRate, world.DropRate, config.EnableAutoRegister, world.TickerMessage],
    [2.5, 1, false, 'Hello'],
  );
  const saved = JSON.parse(readFileSync(file, 'utf8')).RazzleServerConfig;
  assert.equal(saved.LoginPort, 9000);
  assert.equal(saved.EnableAutoRegister, false);
  assert.deepEqual(saved.Worlds[0], {
    Id: 0,
    Name: 'Tespia',
    Channels: 2,
    ExperienceRate: 2.5,
    TickerMessage: 'Hello',
  });
  assert.equal(live.view(world).saved, true);

  // A file that cannot be written keeps the change for this run and says so.
  live.file = join(dir, 'missing', 'appsettings.json');
  const result = live.set(world, 'ExperienceRate', 4);
  assert.equal(world.ExperienceRate, 4);
  assert.match(result.warning ?? '', /until restart/);

  // Chat arguments: rates with or without ×, and on/off switches.
  assert.equal(LiveSettings.parse('ExperienceRate', '5x'), 5);
  assert.equal(LiveSettings.parse('RequireJobTrials', 'on'), true);
  assert.equal(LiveSettings.parse('EnableCharacterCreation', 'off'), false);
  assert.equal(LiveSettings.parse('TickerMessage', 'Hello there'), 'Hello there');
});
