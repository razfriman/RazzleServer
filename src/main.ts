import { watchScripts } from './scripts/reload.ts';
import { loadConfig } from './config.ts';
import { Runtime } from './server/runtime.ts';

const config = loadConfig();
const server = await new Runtime(config).start();

const stopWatching = process.env.RAZZLE_WATCH_NPCS === '1' ? watchScripts() : undefined;
let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  stopWatching?.();
  await server.close();
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

console.info('RazzleServer v40b', {
  bind: config.Bind,
  maps: server.data.maps.size,
  listeners: server.endpoints.map((e) => [e.role, e.port]),
});
