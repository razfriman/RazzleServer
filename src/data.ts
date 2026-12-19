// Build the server's game data from a client: pnpm data [CLIENT] [OUT].
// CLIENT is a Data.wz file or a folder of split .wz files (a v55 client's, say);
// OUT is the folder to write. Both default to the configured ClientArchive and
// CacheFolder. Shops, storage fees, drop tables, quizzes and character creation
// are not in the client, so they are carried over from the configured CacheFolder.
import { loadConfig } from './config.ts';
import { loadData } from './game/data.ts';
import { openClient } from './wz/archive.ts';
import { writeData } from './wz/extract.ts';

const config = loadConfig();
const [client = config.ClientArchive, out = config.CacheFolder] = process.argv.slice(2);
const archive = openClient(client);
if (!archive) {
  console.error(`No client found at ${client}. Pass a Data.wz file or a folder of .wz files.`);
  process.exitCode = 1;
} else {
  try {
    const started = Date.now();
    const data = writeData(archive, out, config.CacheFolder);
    const count = (t: { Data: object }) => Object.keys(t.Data).length;
    // Load what was written, as the server will, to catch anything it cannot read.
    const loaded = loadData(out);
    console.info(
      `Read client v${archive.version} in ${((Date.now() - started) / 1000).toFixed(1)}s and wrote ${out}: ` +
        `${count(data.Maps as { Data: object })} maps, ${count(data.Mobs as { Data: object })} monsters, ` +
        `${count(data.Items as { Data: object })} items, ${count(data.Npcs as { Data: object })} NPCs, ` +
        `${count(data.Skills as { Data: object })} skills (${loaded.maps.size} maps load).`,
    );
  } finally {
    archive.close();
  }
}
