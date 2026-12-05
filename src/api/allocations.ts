import type pg from 'pg';
import type { AllocationRequest, AllocationResponse, ApiError } from '../shared/types.ts';

export type AllocateResult =
  | { status: 200 | 201; body: AllocationResponse }
  | { status: 404 | 409 | 422; body: ApiError };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Set stock aside for one till. The product row lock serialises every allocation for the product,
 * so two tills can never both be granted the last available unit. Idempotent on allocationId.
 */
export async function allocate(pool: pg.Pool, tillId: string, req: Partial<AllocationRequest>): Promise<AllocateResult> {
  const { allocationId, productId, units } = req ?? {};
  if (typeof allocationId !== 'string' || !UUID.test(allocationId))
    return { status: 422, body: { error: 'invalid_sale', detail: 'allocationId must be a UUID' } };
  if (!Number.isSafeInteger(units) || (units as number) < 1)
    return { status: 422, body: { error: 'invalid_sale', detail: 'units must be an integer >= 1' } };
  if (typeof productId !== 'string') return { status: 422, body: { error: 'invalid_sale', detail: 'productId is required' } };

  const client = await pool.connect();
  try {
    await client.query('begin');
    const till = await client.query('select 1 from tills where till_id = $1', [tillId]);
    if (!till.rowCount) {
      await client.query('rollback');
      return { status: 404, body: { error: 'not_found', detail: `unknown till ${tillId}` } };
    }
    const product = await client.query<{ on_hand: number }>(
      'select on_hand from products where product_id = $1 for update',
      [productId],
    );
    if (!product.rowCount) {
      await client.query('rollback');
      return { status: 404, body: { error: 'not_found', detail: `unknown product ${productId}` } };
    }

    const existing = await client.query<{ till_id: string; product_id: string; units_allocated: number }>(
      'select till_id, product_id, units_allocated from till_allocations where allocation_id = $1',
      [allocationId],
    );
    if (existing.rowCount) {
      await client.query('rollback');
      const row = existing.rows[0];
      if (row.till_id !== tillId || row.product_id !== productId)
        return { status: 422, body: { error: 'invalid_sale', detail: 'allocationId reused' } };
      return { status: 200, body: { allocationId, units: row.units_allocated } };
    }

    const reserved = await client.query<{ reserved: number }>(
      `select coalesce(sum(units_allocated - units_consumed), 0)::int as reserved
         from till_allocations where product_id = $1`,
      [productId],
    );
    const available = product.rows[0].on_hand - reserved.rows[0].reserved;
    if (available < (units as number)) {
      await client.query('rollback');
      return { status: 409, body: { error: 'insufficient_stock', available } };
    }

    await client.query(
      `insert into till_allocations (allocation_id, till_id, product_id, units_allocated)
       values ($1, $2, $3, $4)`,
      [allocationId, tillId, productId, units],
    );
    await client.query('commit');
    return { status: 201, body: { allocationId, units: units as number } };
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
