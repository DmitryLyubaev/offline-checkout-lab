import type pg from 'pg';
import { PRODUCT, type LabState, type Receipt } from '../shared/types.ts';

/** Everything the Lab panel shows: stock figures, allocations, row counts and stored receipts. */
export async function getLabState(pool: pg.Pool): Promise<LabState> {
  const [product, allocations, counts, receipts] = await Promise.all([
    pool.query<{ on_hand: number; reserved: number }>(
      `select p.on_hand,
              coalesce((select sum(units_allocated - units_consumed) from till_allocations a
                         where a.product_id = p.product_id), 0)::int as reserved
         from products p where p.product_id = $1`,
      [PRODUCT.productId],
    ),
    pool.query<{ allocation_id: string; till_id: string; units_allocated: number; units_consumed: number }>(
      `select allocation_id, till_id, units_allocated, units_consumed
         from till_allocations order by created_at, allocation_id`,
    ),
    pool.query<{ sales: number; movements: number }>(
      `select (select count(*) from sales)::int as sales, (select count(*) from inventory_movements)::int as movements`,
    ),
    pool.query<{ receipt: Receipt }>('select receipt from sales order by recorded_at, sale_id'),
  ]);
  const { on_hand: onHand, reserved } = product.rows[0];
  return {
    product: { productId: PRODUCT.productId, onHand, reserved, available: onHand - reserved },
    allocations: allocations.rows.map((r) => ({
      allocationId: r.allocation_id,
      tillId: r.till_id,
      unitsAllocated: r.units_allocated,
      unitsConsumed: r.units_consumed,
    })),
    counts: counts.rows[0],
    receipts: receipts.rows.map((r) => r.receipt),
  };
}

/** Back to the seed: no allocations, sales or movements, and one Lab Mug on hand. */
export async function resetLab(pool: pg.Pool): Promise<void> {
  // Row deletes, not TRUNCATE: TRUNCATE's table locks deadlock with a concurrent lab-state read.
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('delete from inventory_movements');
    await client.query('delete from sales');
    await client.query('delete from till_allocations');
    await client.query('update products set on_hand = 1 where product_id = $1', [PRODUCT.productId]);
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function addStock(pool: pg.Pool, units: number): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('update products set on_hand = on_hand + $2 where product_id = $1', [PRODUCT.productId, units]);
    await client.query(
      `insert into inventory_movements (product_id, delta, reason) values ($1, $2, 'stock_received')`,
      [PRODUCT.productId, units],
    );
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
