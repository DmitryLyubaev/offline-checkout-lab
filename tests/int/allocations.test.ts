import { randomUUID } from 'node:crypto';
import { beforeEach, expect, test } from 'vitest';
import { allocateVia, app, reset, state } from './helpers.ts';

beforeEach(reset);

test('grants the only unit to TILL-01 and refuses TILL-02', async () => {
  const first = await allocateVia('TILL-01');
  expect(first.status).toBe(201);
  expect(first.body).toEqual({ allocationId: first.allocationId, units: 1 });

  const second = await allocateVia('TILL-02');
  expect(second.status).toBe(409);
  expect(second.body).toEqual({ error: 'insufficient_stock', available: 0 });

  expect((await state()).product).toEqual({ productId: 'LAB-MUG', onHand: 1, reserved: 1, available: 0 });
});

test('five concurrent requests from different tills and IDs grant exactly one', async () => {
  for (let round = 0; round < 10; round++) {
    await reset();
    const results = await Promise.all(
      [0, 1, 2, 3, 4].map((i) => allocateVia(i % 2 ? 'TILL-02' : 'TILL-01', randomUUID())),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
    expect((await state()).product.reserved).toBe(1);
  }
});

test('retrying the same allocationId returns 200 without a second reservation', async () => {
  await reset();
  await app().inject({ method: 'POST', url: '/api/lab/stock', payload: { units: 1 } });
  const id = randomUUID();
  const first = await allocateVia('TILL-01', id);
  const retry = await allocateVia('TILL-01', id);
  expect(first.status).toBe(201);
  expect(retry.status).toBe(200);
  expect(retry.body).toEqual(first.body);
  expect((await state()).product.reserved).toBe(1);
});

test('the same allocationId from another till is rejected', async () => {
  const id = randomUUID();
  await allocateVia('TILL-01', id);
  const other = await allocateVia('TILL-02', id);
  expect(other.status).toBe(422);
  expect(other.body).toMatchObject({ error: 'invalid_sale', detail: 'allocationId reused' });
});

test('unknown till -> 404 not_found', async () => {
  const r = await allocateVia('TILL-99');
  expect(r.status).toBe(404);
  expect(r.body).toMatchObject({ error: 'not_found' });
});

test('units below 1 or a non-UUID allocationId -> 422 invalid_sale', async () => {
  expect((await allocateVia('TILL-01', randomUUID(), 0)).status).toBe(422);
  expect((await allocateVia('TILL-01', 'not-a-uuid')).status).toBe(422);
});
