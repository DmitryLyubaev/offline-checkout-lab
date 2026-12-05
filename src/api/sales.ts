import type pg from 'pg';
import type { ApiError, Receipt, SalePayload, SaleResponse } from '../shared/types.ts';
import { payloadHash } from './hash.ts';
import { validateSale } from './validate.ts';

export type SaleResult = { status: 200 | 201; body: SaleResponse } | { status: 409 | 422; body: ApiError };

const UNIQUE_VIOLATION = '23505';

/**
 * Record one till sale exactly once. The sale row, the allocation use, the stock deduction and the
 * movement commit together or not at all. A repeat of a recorded sale ID returns the stored receipt
 * untouched when the body is identical, and 409 when it differs; neither path changes any stock.
 */
export async function recordServerSale(pool: pg.Pool, body: unknown): Promise<SaleResult> {
  const valid = validateSale(body);
  if (!valid.ok) return { status: 422, body: { error: 'invalid_sale', detail: valid.detail } };
  const payload = valid.payload;
  const hash = payloadHash(payload);
  const qty = payload.lines.reduce((n, l) => n + l.qty, 0);

  const allocation = await pool.query<{ till_id: string; product_id: string }>(
    'select till_id, product_id from till_allocations where allocation_id = $1',
    [payload.allocationId],
  );
  if (!allocation.rowCount) return invalid('unknown allocationId');
  const { till_id: allocTill, product_id: productId } = allocation.rows[0];
  if (allocTill !== payload.tillId) return invalid('allocation belongs to another till');
  if (payload.lines.some((l) => l.productId !== productId)) return invalid('line product does not match the allocation');

  const receipt: Receipt = {
    receiptNo: payload.receiptNo,
    saleId: payload.saleId,
    tillId: payload.tillId,
    lines: payload.lines,
    totalCents: payload.totalCents,
    tenderedCents: payload.tenderedCents,
    changeCents: payload.changeCents,
    soldAt: payload.soldAt,
    recordedAt: new Date().toISOString(),
  };

  const client = await pool.connect();
  try {
    await client.query('begin');
    let inserted: pg.QueryResult;
    try {
      inserted = await client.query(
        `insert into sales (sale_id, till_id, allocation_id, receipt_no, payload_hash, payload, receipt, recorded_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (sale_id) do nothing
         returning sale_id`,
        [payload.saleId, payload.tillId, payload.allocationId, payload.receiptNo, hash, payload, receipt, receipt.recordedAt],
      );
    } catch (err) {
      if ((err as { code?: string }).code !== UNIQUE_VIOLATION) throw err;
      // The receipt number is taken. Either a concurrent copy of this same sale won the race,
      // or a different sale already uses the number.
      await client.query('rollback');
      const replay = await existingSale(pool, payload.saleId, hash);
      return replay ?? { status: 409, body: { error: 'receipt_no_conflict', detail: `${payload.receiptNo} is already used` } };
    }

    if (!inserted.rowCount) {
      await client.query('rollback');
      const replay = await existingSale(pool, payload.saleId, hash);
      if (!replay) throw new Error(`sale ${payload.saleId} conflicted but cannot be read`);
      return replay;
    }

    const consumed = await client.query(
      `update till_allocations set units_consumed = units_consumed + $3
        where allocation_id = $1 and till_id = $2 and units_consumed + $3 <= units_allocated`,
      [payload.allocationId, payload.tillId, qty],
    );
    if (!consumed.rowCount) {
      await client.query('rollback');
      return { status: 409, body: { error: 'allocation_exhausted', detail: 'the allocation has no units left' } };
    }

    await client.query('update products set on_hand = on_hand - $2 where product_id = $1', [productId, qty]);
    await client.query(
      `insert into inventory_movements (product_id, delta, reason, sale_id) values ($1, $2, 'sale', $3)`,
      [productId, -qty, payload.saleId],
    );
    await client.query('commit');
    return { status: 201, body: { receipt, replayed: false } };
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

function invalid(detail: string): SaleResult {
  return { status: 422, body: { error: 'invalid_sale', detail } };
}

/** The stored outcome for a sale ID that is already recorded, or null when there is none. */
async function existingSale(pool: pg.Pool, saleId: string, hash: string): Promise<SaleResult | null> {
  const found = await pool.query<{ payload_hash: string; receipt: Receipt }>(
    'select payload_hash, receipt from sales where sale_id = $1',
    [saleId],
  );
  if (!found.rowCount) return null;
  const { payload_hash, receipt } = found.rows[0];
  if (payload_hash !== hash)
    return { status: 409, body: { error: 'sale_id_conflict', detail: 'this sale ID was recorded with different details' } };
  return { status: 200, body: { receipt, replayed: true } };
}
