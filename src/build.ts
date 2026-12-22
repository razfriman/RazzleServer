// Compile the server and the browser client into dist. It is built to one side
// and swapped in whole, so a server that starts meanwhile, or a build that
// fails, never leaves half of one behind.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';

const next = mkdtempSync('dist.next-');
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
const { status } = spawnSync(process.execPath, [tsc, '-p', 'tsconfig.build.json', '--outDir', next], {
  stdio: 'inherit',
});
if (status === 0) {
  const old = next + '.old';
  if (existsSync('dist')) renameSync('dist', old);
  renameSync(next, 'dist');
  rmSync(old, { recursive: true, force: true });
} else rmSync(next, { recursive: true, force: true });
process.exitCode = status ?? 1;
