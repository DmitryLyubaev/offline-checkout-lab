import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createPool } from './db.ts';

const config = loadConfig();
const pool = createPool(config.databaseUrl);
const app = buildApp({ pool, labMode: config.labMode });

await app.listen({ host: config.apiHost, port: config.apiPort });
console.log(`API listening on ${config.apiHost}:${config.apiPort}${config.labMode ? ' (lab mode)' : ''}`);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await app.close();
    await pool.end();
    process.exit(0);
  });
}
