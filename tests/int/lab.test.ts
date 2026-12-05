import { beforeEach, expect, test } from 'vitest';
import { buildApp } from '../../src/api/app.ts';
import { app, pool, reset, state } from './helpers.ts';

beforeEach(reset);

test('lab stock adds a stock_received movement and raises available', async () => {
  const res = await app().inject({ method: 'POST', url: '/api/lab/stock', payload: { units: 2 } });
  expect(res.statusCode).toBe(204);
  const s = await state();
  expect(s.product).toMatchObject({ onHand: 3, available: 3 });
  expect(s.counts).toEqual({ sales: 0, movements: 1 });
  const m = await pool.query('select delta, reason, sale_id from inventory_movements');
  expect(m.rows).toEqual([{ delta: 2, reason: 'stock_received', sale_id: null }]);
});

test('GET /api/lab/state returns the lab state', async () => {
  const res = await app().inject({ method: 'GET', url: '/api/lab/state' });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({
    product: { productId: 'LAB-MUG', onHand: 1, reserved: 0, available: 1 },
    allocations: [],
    counts: { sales: 0, movements: 0 },
    receipts: [],
  });
});

test('POST /api/lab/reset restores the seed', async () => {
  await app().inject({ method: 'POST', url: '/api/lab/stock', payload: { units: 5 } });
  const res = await app().inject({ method: 'POST', url: '/api/lab/reset' });
  expect(res.statusCode).toBe(204);
  expect((await state()).product.onHand).toBe(1);
  expect((await state()).counts.movements).toBe(0);
});

test('reset while the lab state is being read never fails', async () => {
  // The page reads the lab state on load while a test may be resetting: both must succeed.
  for (let round = 0; round < 30; round++) {
    await expect(Promise.all([reset(), state(), state(), reset(), state()])).resolves.toBeDefined();
  }
});

test('health answers ok', async () => {
  const res = await app().inject({ method: 'GET', url: '/api/health' });
  expect(res.json()).toEqual({ ok: true });
});

test('lab routes are absent when labMode is false', async () => {
  const plain = buildApp({ pool, labMode: false });
  try {
    expect((await plain.inject({ method: 'GET', url: '/api/lab/state' })).statusCode).toBe(404);
    expect((await plain.inject({ method: 'POST', url: '/api/lab/reset' })).statusCode).toBe(404);
  } finally {
    await plain.close();
  }
});
