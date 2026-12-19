import { startBrowser } from './browser/host.ts';
import { watchScripts } from './scripts/reload.ts';
import { configFile, loadConfig } from './config.ts';
import { Runtime } from './server/runtime.ts';

const config = loadConfig();
const runtime = new Runtime(config);
// In-game setting changes are written back to the settings file.
runtime.settings.file = configFile();
runtime.start();
let web: Awaited<ReturnType<typeof startBrowser>>;
try {
  web = await startBrowser(runtime);
} catch (e) {
  runtime.close();
  throw e;
}

const stopWatching = process.env.RAZZLE_WATCH_NPCS === '1' ? watchScripts() : undefined;
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  stopWatching?.();
  await web.close();
  runtime.close();
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

const shown = config.Bind === '0.0.0.0' ? '127.0.0.1' : config.Bind;
console.info('RazzleServer · Play at http://' + shown + ':' + web.port, {
  maps: runtime.data.maps.size,
  worlds: config.Worlds.map((w) => w.Name),
  clientArt: runtime.client ? 'loaded' : 'missing (see README)',
});
