import { loadConfig } from './config.ts';
import { Store } from './server/store.ts';

const [name, gender, role] = process.argv.slice(2);
if (!name || !['male', 'female'].includes(gender ?? '') || !['player', 'admin'].includes(role ?? '')) {
  console.error('Usage: pnpm account USERNAME male|female player|admin');
  process.exitCode = 1;
} else {
  const store = new Store(loadConfig().Database);
  try {
    if (!store.configureAccount(name, gender === 'female' ? 1 : 0, role === 'admin')) {
      console.error('Account does not exist');
      process.exitCode = 1;
    } else console.info('Account updated. Changes apply at the next login.');
  } finally {
    store.close();
  }
}
