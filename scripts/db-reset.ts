import { loadConfig } from '../src/api/config.ts';
import { createPool } from '../src/api/db.ts';
import { migrate } from './migrate.ts';

const pool = createPool(loadConfig().databaseUrl);
try {
  await migrate(pool);
  console.log('Dev database migrated');
} finally {
  await pool.end();
}
