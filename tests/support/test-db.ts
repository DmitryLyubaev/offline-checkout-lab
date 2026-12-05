import pg from 'pg';
import { createPool } from '../../src/api/db.ts';
import { migrate } from '../../scripts/migrate.ts';

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://lab:lab@localhost:55434/offline_checkout_lab_test';

export function createTestPool(): pg.Pool {
  return createPool(TEST_DATABASE_URL);
}

/** Create the test database when missing, then apply every migration to it. */
export async function ensureTestDatabase(): Promise<void> {
  const dbName = new URL(TEST_DATABASE_URL).pathname.slice(1);
  const adminUrl = new URL(TEST_DATABASE_URL);
  adminUrl.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    const exists = await admin.query('select 1 from pg_database where datname = $1', [dbName]);
    if (!exists.rowCount) await admin.query(`create database "${dbName}"`);
  } finally {
    await admin.end();
  }
  const pool = createTestPool();
  try {
    await migrate(pool);
  } finally {
    await pool.end();
  }
}
