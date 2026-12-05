import type pg from 'pg';
import { afterAll, afterEach, beforeEach, expect, test } from 'vitest';
import { resetLab } from '../../src/api/lab.ts';
import { createTestPool } from '../support/test-db.ts';

const pool = createTestPool();
let client: pg.PoolClient;

beforeEach(async () => {
  // Start from the seed: other int files leave their last test's rows behind, and file order varies.
  await resetLab(pool);
  client = await pool.connect();
  await client.query('begin');
});
afterEach(async () => {
  await client.query('rollback');
  client.release();
});
afterAll(() => pool.end());

const ALLOC = '00000000-0000-4000-8000-000000000001';
const SALE_A = '00000000-0000-4000-8000-0000000000a1';
const SALE_B = '00000000-0000-4000-8000-0000000000b1';

async function insertAllocation() {
  await client.query(
    `insert into till_allocations (allocation_id, till_id, product_id, units_allocated)
     values ($1, 'TILL-01', 'LAB-MUG', 1)`,
    [ALLOC],
  );
}

async function insertSale(saleId: string, receiptNo: string) {
  await client.query(
    `insert into sales (sale_id, till_id, allocation_id, receipt_no, payload_hash, payload, receipt, recorded_at)
     values ($1, 'TILL-01', $2, $3, 'h', '{}', '{}', now())`,
    [saleId, ALLOC, receiptNo],
  );
}

test('seed has one Lab Mug on hand and two tills', async () => {
  const product = await client.query(`select on_hand, price_cents from products where product_id = 'LAB-MUG'`);
  expect(product.rows).toEqual([{ on_hand: 1, price_cents: 1200 }]);
  const tills = await client.query('select till_id from tills order by 1');
  expect(tills.rows.map((r) => r.till_id)).toEqual(['TILL-01', 'TILL-02']);
});

test('on_hand cannot go below zero', async () => {
  await expect(client.query(`update products set on_hand = -1 where product_id = 'LAB-MUG'`)).rejects.toThrow(
    /check/,
  );
});

test('units_consumed cannot exceed units_allocated', async () => {
  await insertAllocation();
  await expect(
    client.query('update till_allocations set units_consumed = 2 where allocation_id = $1', [ALLOC]),
  ).rejects.toThrow(/check/);
});

test('one movement per sale', async () => {
  await insertAllocation();
  await insertSale(SALE_A, 'TILL-01-000001');
  const insertMovement = () =>
    client.query(
      `insert into inventory_movements (product_id, delta, reason, sale_id) values ('LAB-MUG', -1, 'sale', $1)`,
      [SALE_A],
    );
  await insertMovement();
  await expect(insertMovement()).rejects.toThrow(/unique/);
});

test('receipt numbers are unique per till', async () => {
  await insertAllocation();
  await insertSale(SALE_A, 'TILL-01-000001');
  await expect(insertSale(SALE_B, 'TILL-01-000001')).rejects.toThrow(/unique/);
});
