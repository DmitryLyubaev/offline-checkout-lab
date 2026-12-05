import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createPool } from './db.ts';

const config = loadConfig();
const pool = createPool(config.databaseUrl);
const app = buildApp({ pool, labMode: config.labMode });

await app.listen({ host: '0.0.0.0', port: config.apiPort });
console.log(`API listening on :${config.apiPort}${config.labMode ? ' (lab mode)' : ''}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await app.close();
    await pool.end();
    process.exit(0);
  });
}
