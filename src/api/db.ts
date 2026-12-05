import pg from 'pg';

// Return bigint counts as numbers; this app never exceeds 2^53.
pg.types.setTypeParser(20, (v) => Number(v));

export function createPool(url: string): pg.Pool {
  return new pg.Pool({ connectionString: url, max: 20 });
}
