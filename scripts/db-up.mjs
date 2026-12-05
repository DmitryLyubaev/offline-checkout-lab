import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
try {
  process.loadEnvFile(resolve(root, '.env'));
} catch {
  // no .env: defaults apply
}
const databaseUrl = process.env.DATABASE_URL ?? 'postgres://lab:lab@localhost:55434/offline_checkout_lab';

function run(args) {
  const r = spawnSync(process.execPath, args, { stdio: 'inherit', cwd: root });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

run(['scripts/compose.mjs', 'up', '-d']);

const deadline = Date.now() + 30_000;
for (;;) {
  const client = new pg.Client({ connectionString: databaseUrl });
  try {
    await client.connect();
    await client.query('select 1');
    await client.end();
    break;
  } catch (err) {
    await client.end().catch(() => {});
    if (Date.now() > deadline) {
      console.error(`Postgres not reachable at ${databaseUrl} within 30s: ${err.message}`);
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}

run(['node_modules/tsx/dist/cli.mjs', 'scripts/migrate.ts']);
