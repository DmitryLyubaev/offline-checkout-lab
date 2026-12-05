import { randomUUID } from 'node:crypto';
import { beforeEach, expect, test } from 'vitest';
import { newAllocation, pool, postSale, reset, salePayload, state } from './helpers.ts';

beforeEach(reset);

test('records a sale: 201, one sale, one movement, on hand 0, consumed 1, available 0', async () => {
  const allocationId = await newAllocation();
  const sale = salePayload(allocationId);
  const res = await postSale(sale);
  expect(res.status).toBe(201);
  expect(res.body.replayed).toBe(false);
  expect(res.body.receipt).toMatchObject({
    receiptNo: 'TILL-01-000001',
    saleId: sale.saleId,
    tillId: 'TILL-01',
    totalCents: 1200,
    tenderedCents: 2000,
    changeCents: 800,
    soldAt: sale.soldAt,
  });
  const s = await state();
  expect(s.counts).toEqual({ sales: 1, movements: 1 });
  expect(s.product).toMatchObject({ onHand: 0, reserved: 0, available: 0 });
  expect(s.allocations[0].unitsConsumed).toBe(1);
  const m = await pool.query('select delta, reason, sale_id from inventory_movements');
  expect(m.rows).toEqual([{ delta: -1, reason: 'sale', sale_id: sale.saleId }]);
});

test('replay of the same body: 200 replayed, receipt deep-equals the first incl. recordedAt, counts unchanged', async () => {
  const sale = salePayload(await newAllocation());
  const first = await postSale(sale);
  const replay = await postSale(sale);
  expect(replay.status).toBe(200);
  expect(replay.body.replayed).toBe(true);
  expect(replay.body.receipt).toEqual(first.body.receipt);
  const s = await state();
  expect(s.counts).toEqual({ sales: 1, movements: 1 });
  expect(s.product.onHand).toBe(0);
  expect(s.allocations[0].unitsConsumed).toBe(1);
});

test('same saleId with a different tendered amount: 409 sale_id_conflict and nothing changes', async () => {
  const sale = salePayload(await newAllocation());
  await postSale(sale);
  const before = await state();
  const altered = await postSale({ ...sale, tenderedCents: 2500, changeCents: 1300 });
  expect(altered.status).toBe(409);
  expect(altered.body).toMatchObject({ error: 'sale_id_conflict' });
  expect(await state()).toEqual(before);
});

test('second sale on a consumed allocation: 409 allocation_exhausted, on hand still 0', async () => {
  const allocationId = await newAllocation();
  await postSale(salePayload(allocationId));
  const second = await postSale(salePayload(allocationId, { receiptNo: 'TILL-01-000002' }));
  expect(second.status).toBe(409);
  expect(second.body).toMatchObject({ error: 'allocation_exhausted' });
  const s = await state();
  expect(s.counts).toEqual({ sales: 1, movements: 1 });
  expect(s.product.onHand).toBe(0);
});

test('ten identical requests in parallel: one 201, nine 200 with equal receipts, counts 1/1', async () => {
  for (let round = 0; round < 10; round++) {
    await reset();
    const sale = salePayload(await newAllocation());
    const results = await Promise.all(Array.from({ length: 10 }, () => postSale(sale)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 201]);
    for (const r of results) expect(r.body.receipt).toEqual(results[0].body.receipt);
    expect((await state()).counts).toEqual({ sales: 1, movements: 1 });
  }
});

test('a different sale reusing a receipt number: 409 receipt_no_conflict', async () => {
  await postSale(salePayload(await newAllocation()));
  await pool.query(`update products set on_hand = 2 where product_id = 'LAB-MUG'`);
  const res = await postSale(salePayload(await newAllocation()));
  expect(res.status).toBe(409);
  expect(res.body).toMatchObject({ error: 'receipt_no_conflict' });
  expect((await state()).counts).toEqual({ sales: 1, movements: 1 });
});

test('unknown allocation or another till’s allocation: 422 invalid_sale', async () => {
  const unknown = await postSale(salePayload(randomUUID()));
  expect(unknown.status).toBe(422);
  expect(unknown.body).toMatchObject({ error: 'invalid_sale' });

  const tillTwos = await newAllocation('TILL-02');
  const mismatch = await postSale(salePayload(tillTwos));
  expect(mismatch.status).toBe(422);
  expect(mismatch.body).toMatchObject({ error: 'invalid_sale' });
  expect((await state()).counts).toEqual({ sales: 0, movements: 0 });
});

test('a malformed sale: 422 invalid_sale naming the field', async () => {
  const res = await postSale({ ...salePayload(await newAllocation()), changeCents: 1 });
  expect(res.status).toBe(422);
  expect(res.body).toMatchObject({ error: 'invalid_sale' });
  expect(res.body.detail).toContain('changeCents');
});

test('accepts an old soldAt (offline for days): soldAt as sent, recordedAt is server time', async () => {
  const soldAt = new Date(Date.now() - 3 * 24 * 3600 * 1000).toISOString();
  const res = await postSale(salePayload(await newAllocation(), { soldAt }));
  expect(res.status).toBe(201);
  expect(res.body.receipt.soldAt).toBe(soldAt);
  expect(Math.abs(Date.parse(res.body.receipt.recordedAt) - Date.now())).toBeLessThan(60_000);
});
