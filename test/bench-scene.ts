// Exercise real browser modules in a blank page. No network, painting or game timers.
import { chromium } from 'playwright-core';
import { readPage } from '../src/browser/pagecode.ts';
const builds = process.argv.length > 2 ? process.argv.slice(2) : ['dist/client'];
const targets = builds.map((folder) => {
  const code = readPage(folder);
  if (!code) throw Error('Build the browser modules first in ' + folder);
  return { folder, code };
});
const browser = await chromium.launch(
  process.env.RAZZLE_CHROME ? { executablePath: process.env.RAZZLE_CHROME } : { channel: 'chrome' },
);
try {
  for (let run = 0; run < 3; run++) {
    for (const { folder, code } of targets) {
      const page = await browser.newPage();
      await page.route('**/*', (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<html></html>' });
        const file = code.files.get(path);
        return file ? route.fulfill({ contentType: file.type, body: file.body }) : route.abort();
      });
      await page.goto('http://localhost/');
      const sample = await page.evaluate(
        async (root) => {
          const { Scene } = await import(root + 'scene.js');
          const { Expander } = await import(root + 'wire.js');
          const scene = new Scene(document.createElement('canvas'), document.createElement('canvas'));
          const wire = new Expander();
          const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
          const pi = Object.fromEntries(range(90).map((i) => [i, ['Visitor' + i, 0, 'look']]));
          const mi = Object.fromEntries(range(60).map((i) => [i, [100100, 'Snail', 8, 0]]));
          const di = Object.fromEntries(range(150).map((i) => [i, [i, 0, 0, 25]]));
          const base = {
            type: 'frame',
            t: 0,
            p: range(90).map((i) => [i, i, 0, 0, 0, 0]),
            m: range(60).map((i) => [i, i, 0, 8, 1, 1]),
            pi,
            mi,
            di,
          };
          scene.update(wire.expand(base));
          const message = { type: 'frame', t: 0, p: base.p.slice(0, 12), m: base.m.slice(0, 15) };
          function exercise(n: number) {
            for (let i = 0; i < n; i++) {
              message.t += 33;
              scene.update(wire.expand(message));
              const v = scene.view(performance.now());
              for (const { p, x, y } of v.players) scene.positions.set(p.id, { x, y });
            }
          }
          exercise(1000);
          const t = performance.now();
          exercise(12000);

          return { updateUs: (performance.now() - t) / 12, players: scene.positions.size };
        },
        '/build/' + code.build + '/',
      );
      console.log({ folder, run: run + 1, ...sample });
      await page.close();
    }
  }
} finally {
  await browser.close();
}
