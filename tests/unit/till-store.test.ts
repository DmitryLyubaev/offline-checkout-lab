import 'fake-indexeddb/auto';
import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import { TillDb } from '../../src/web/db.ts';
import { clearLocalTill, NoAllowance, parkBasket, recordSale, resumeParked } from '../../src/web/till-store.ts';

const MUG = [{ productId: 'LAB-MUG', qty: 1, unitPriceCents: 1200 }];

async function freshDb(units = 1, status: 'granted' | 'requested' = 'granted') {
  const name = `till-${randomUUID()}`;
  const db = new TillDb(name);
  const allocationId = randomUUID();
  await db.allowance.add({ allocationId, productId: 'LAB-MUG', unitsAllocated: units, remaining: units, status });
  return { db, name, allocationId };
}

const sell = (db: TillDb) => recordSale(db, { tillId: 'TILL-01', lines: MUG, tenderedCents: 2000 });

test('records a pending sale, uses the allowance and numbers receipts', async () => {
  const { db, allocationId } = await freshDb(2);
  const first = await sell(db);
  const second = await sell(db);

  expect(first).toMatchObject({ status: 'pending', receiptNo: 'TILL-01-000001' });
  expect(second.receiptNo).toBe('TILL-01-000002');
  expect(first.payload).toMatchObject({
    saleId: first.saleId,
    tillId: 'TILL-01',
    allocationId,
    receiptNo: 'TILL-01-000001',
    lines: MUG,
    totalCents: 1200,
    tenderedCents: 2000,
    changeCents: 800,
  });
  expect(first.saleId).toMatch(/^[0-9a-f-]{36}$/);
  expect(Date.parse(first.payload.soldAt)).not.toBeNaN();
  expect((await db.allowance.get(allocationId))?.remaining).toBe(0);
  expect(await db.sales.count()).toBe(2);
});

test('throws NoAllowance and writes nothing when no granted allowance covers the basket', async () => {
  const { db, allocationId } = await freshDb(1);
  await sell(db);
  await expect(sell(db)).rejects.toBeInstanceOf(NoAllowance);
  expect(await db.sales.count()).toBe(1);
  expect((await db.allowance.get(allocationId))?.remaining).toBe(0);
  expect((await db.meta.get('receiptCounter'))?.value).toBe(1);
});

test('ignores allowance rows that are only requested', async () => {
  const { db } = await freshDb(1, 'requested');
  await expect(sell(db)).rejects.toBeInstanceOf(NoAllowance);
  expect(await db.sales.count()).toBe(0);
});

test('the sale and receipt counter survive closing and reopening the database', async () => {
  const { db, name } = await freshDb(2);
  const first = await sell(db);
  db.close();
  const reopened = new TillDb(name);
  expect((await reopened.sales.get(first.saleId))?.status).toBe('pending');
  expect((await sell(reopened)).receiptNo).toBe('TILL-01-000002');
});

test('two connections racing for the last unit: exactly one sale and one NoAllowance', async () => {
  for (let i = 0; i < 100; i++) {
    const { db: a, name } = await freshDb(1);
    const b = new TillDb(name);
    await b.open(); // both connections ready, so their transactions really compete
    const results = await Promise.allSettled([sell(a), sell(b)]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(NoAllowance);
    expect(await a.sales.count()).toBe(1);
    expect((await a.allowance.toArray())[0].remaining).toBe(0);
    a.close();
    b.close();
  }
});

test('parkBasket and resumeParked round-trip; clearLocalTill empties every table', async () => {
  const { db } = await freshDb(1);
  const parked = await parkBasket(db, MUG);
  expect(await db.parked.count()).toBe(1);
  expect(await resumeParked(db, parked.basketId)).toEqual(MUG);
  expect(await db.parked.count()).toBe(0);

  await sell(db);
  await parkBasket(db, MUG);
  await clearLocalTill(db);
  expect([await db.allowance.count(), await db.sales.count(), await db.parked.count(), await db.meta.count()]).toEqual([
    0, 0, 0, 0,
  ]);
});
