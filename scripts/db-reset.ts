import { loadConfig } from '../src/api/config.ts';
import { createPool } from '../src/api/db.ts';
import { resetLab } from '../src/api/lab.ts';
import { migrate } from './migrate.ts';

const pool = createPool(loadConfig().databaseUrl);
try {
  await migrate(pool);
  await resetLab(pool);
  console.log('Dev database reset to the seed: one Lab Mug, no allocations or sales');
} finally {
  await pool.end();
}
