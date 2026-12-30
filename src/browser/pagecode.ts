// The page and its code, read together so that everyone gets one version of
// both. Every module is asked for under the build's own name, so a browser keeps
// it for good and never has to ask whether what it holds is still current.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { Answer } from './responses.ts';

export interface PageCode {
  /** Names this version, so a page left open across an update knows to reload. */
  build: string;
  home: Answer;
  /** Has the browser fetch every module at once, rather than each as another imports it. */
  links: string;
  /** The modules and styles, by the path the page asks for. */
  files: Map<string, Answer>;
}

/** Read the page. Nothing if it has not been built, or only some of it has. */
export function readPage(folder = 'dist/client', web = 'web'): PageCode | undefined {
  const files = new Map<string, Buffer>();
  let html: string;
  try {
    for (const file of readdirSync(folder))
      if (file.endsWith('.js') && !['admin.js', 'world.js', 'inspector.js', 'content.js'].includes(file))
        files.set(file, readFileSync(`${folder}/${file}`));
    files.set('boot.js', readFileSync(`${web}/boot.js`));
    files.set('style.css', readFileSync(`${web}/style.css`));
    html = readFileSync(`${web}/index.html`, 'utf8');
  } catch {
    return;
  }
  if (!files.has('main.js')) return;
  for (const [file, body] of files)
    if (file.endsWith('.js'))
      for (const [, needs] of String(body).matchAll(
        /^(?:import|export|\}) ?.*?['"]\.\/([\w.-]+\.js)['"];/gm,
      ))
        if (!files.has(needs!)) return;
  const hash = createHash('sha1').update(html);
  for (const [file, body] of files) hash.update(file).update(body);
  const build = hash.digest('base64url').slice(0, 12);
  const at = `/build/${build}/`;
  return {
    build,
    home: {
      type: 'text/html; charset=utf-8',
      body: Buffer.from(html.replace(/"\/((?:main|boot)\.js|style\.css)"/g, `"${at}$1"`)),
    },
    links: [...files.keys()]
      .filter((file) => file.endsWith('.js') && file !== 'boot.js')
      .map((file) => `<${at}${file}>; rel=modulepreload`)
      .join(', '),
    files: new Map(
      [...files].map(([file, body]) => [
        at + file,
        { type: file.endsWith('.css') ? 'text/css' : 'text/javascript', body },
      ]),
    ),
  };
}

/** Shown while there is no page to serve. It asks again until there is. */
export const unbuilt: Answer = {
  type: 'text/html; charset=utf-8',
  body: Buffer.from(
    '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="2"><title>RazzleServer</title>' +
      '<body style="margin:0;height:100vh;display:grid;place-content:center;text-align:center;' +
      'font:18px system-ui;background:#101623;color:#fff"><p>The game is still being built.<br>' +
      'This page opens it when it is ready. If nothing happens, run <b>pnpm build</b>.',
  ),
};
