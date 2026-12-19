import { startBrowser } from './browser/host.ts';
import { configFile, loadConfig } from './config.ts';
import { Runtime } from './server/runtime.ts';
// Keep the browser launcher independent of an existing Docker port mapping.
// --tcp opts into the configured listeners for native v40 clients.
const useConfiguredPorts = process.argv.includes('--tcp');
const settings = loadConfig();
const server = new Runtime(
  useConfiguredPorts ? settings : { ...settings, Bind: '127.0.0.1', Advertise: '127.0.0.1' },
);
// In-game setting changes are written back to the settings file.
server.settings.file = configFile();
const runtime = await server.start(!useConfiguredPorts);
try {
  const browser = await startBrowser(runtime, Number(process.env.RAZZLE_WEB_PORT ?? 3000));
  let closing = false;
  async function close() {
    if (closing) return;
    closing = true;
    await browser.close();
    await runtime.close();
  }
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
  console.info('Native login port', runtime.endpoints[0]!.port);
  console.info('RazzleServer · Play at http://127.0.0.1:' + browser.port);
} catch (e) {
  await runtime.close();
  throw e;
}
