import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type pg from 'pg';
import { loadConfig } from '../src/api/config.ts';
import { createPool } from '../src/api/db.ts';

const here = fileURLToPath(import.meta.url);
const migrationsDir = resolve(dirname(here), '..', 'migrations');

export async function migrate(pool: pg.Pool): Promise<string[]> {
  await pool.query(
    `create table if not exists schema_migrations (
       name text primary key,
       applied_at timestamptz not null default now()
     )`,
  );
  const applied: string[] = [];
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const client = await pool.connect();
    try {
      await client.query('begin');
      // Serialise concurrent runners on the same database.
      await client.query('select pg_advisory_xact_lock(5283001)');
      const done = await client.query('select 1 from schema_migrations where name = $1', [file]);
      if (!done.rowCount) {
        await client.query(readFileSync(join(migrationsDir, file), 'utf8'));
        await client.query('insert into schema_migrations (name) values ($1)', [file]);
        applied.push(file);
      }
      await client.query('commit');
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
  }
  return applied;
}

if (process.argv[1] && resolve(process.argv[1]) === here) {
  const pool = createPool(loadConfig().databaseUrl);
  try {
    const applied = await migrate(pool);
    console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Migrations up to date');
  } finally {
    await pool.end();
  }
}
