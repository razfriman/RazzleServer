import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.ts';

test('public host names can come from the environment', () => {
  process.env.RAZZLE_PUBLIC_HOSTS = 'play.example.com, other.example.com';
  try {
    assert.deepEqual(loadConfig().PublicHosts, ['play.example.com', 'other.example.com']);
  } finally {
    delete process.env.RAZZLE_PUBLIC_HOSTS;
  }
  assert.deepEqual(loadConfig().PublicHosts, []);
});

test('a settings file from before the new save layout starts a new database', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'razzle-config-')), 'settings.json');
  const { RazzleServerConfig: shipped } = JSON.parse(readFileSync('Data/appsettings.json', 'utf8'));
  const named = (Database: string) => {
    writeFileSync(file, JSON.stringify({ RazzleServerConfig: { ...shipped, Database } }));
    return loadConfig(file).Database;
  };
  assert.equal(named('Data/DB/razzle.sqlite'), 'Data/DB/world.sqlite');
  assert.equal(named('Data/DB/mine.sqlite'), 'Data/DB/mine.sqlite');
});
