import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readPage } from '../src/browser/pagecode.ts';

test('the page is served only once every part of its code is there', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'razzle-page-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const write = (name: string, text: string) => writeFileSync(join(folder, name), text);
  assert.equal(readPage(join(folder, 'missing')), undefined);
  assert.equal(readPage(folder), undefined);
  write('main.js', 'import { a } from "./a.js";\nimport "./b.js";\n');
  assert.equal(readPage(folder), undefined);
  write('a.js', 'export const a = 1;\n');
  assert.equal(readPage(folder), undefined);
  write('b.js', 'export {};\n');
  const page = readPage(folder)!;
  for (const file of ['admin.js', 'world.js', 'inspector.js', 'content.js']) write(file, 'export {};');
  const game = readPage(folder)!;
  assert.equal(game.build, page.build);
  assert.doesNotMatch(game.links, /\/(?:admin|world|inspector|content)\.js/);
  const html = String(page.home.body);
  // Everything the page names is served, under this build's own path.
  for (const file of ['main.js', 'boot.js', 'style.css']) {
    assert(html.includes(`"/build/${page.build}/${file}"`), file);
    assert(page.files.has(`/build/${page.build}/${file}`), file);
  }
  assert.match(page.links, /b\.js>; rel=modulepreload/);
  write('b.js', 'export const b = 2;\n');
  assert.notEqual(readPage(folder)!.build, page.build);
  // Styles count as much as code.
  cpSync('web', join(folder, 'web'), { recursive: true });
  const same = readPage(folder, join(folder, 'web'))!;
  writeFileSync(join(folder, 'web/style.css'), 'body{}');
  assert.notEqual(readPage(folder, join(folder, 'web'))!.build, same.build);
});
