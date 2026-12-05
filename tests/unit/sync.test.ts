import 'fake-indexeddb/auto';
import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import type { Receipt } from '../../src/shared/types.ts';
import { TillDb } from '../../src/web/db.ts';
import { checkServer, checkStock, replayLastUpload, syncPending, type FetchLike } from '../../src/web/sync.ts';
import { recordSale } from '../../src/web/till-store.ts';

const MUG = [{ productId: 'LAB-MUG', qty: 1, unitPriceCents: 1200 }];

type Reply = { status: number; body?: unknown } | 'network';

/** A fetch stand-in that answers from a script and records every request it was given. */
function scriptedFetch(replies: Reply[] | ((url: string, body: any) => Reply)) {
  const calls: { url: string; body: any }[] = [];
  const fetchFn: FetchLike = async (url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    await new Promise((r) => setTimeout(r, 5)); // let concurrent callers interleave
    const reply = typeof replies === 'function' ? replies(url, body) : replies.shift()!;
    if (reply === 'network') throw new TypeError('Failed to fetch');
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { fetchFn, calls };
}

async function tillWithSales(n: number) {
  const db = new TillDb(`till-${randomUUID()}`);
  await db.allowance.add({ allocationId: randomUUID(), productId: 'LAB-MUG', unitsAllocated: n, remaining: n, status: 'granted' });
  const sales = [];
  for (let i = 0; i < n; i++) sales.push(await recordSale(db, { tillId: 'TILL-01', lines: MUG, tenderedCents: 2000 }));
  return { db, sales };
}

const receiptFor = (payload: any): Receipt => ({ ...payload, allocationId: undefined, recordedAt: '2026-12-05T10:45:00.000Z' });

test('201 and 200 mark sales synced and store the server receipt', async () => {
  const { db, sales } = await tillWithSales(2);
  const { fetchFn } = scriptedFetch((_url, body) => ({ status: 201, body: { receipt: receiptFor(body), replayed: false } }));
  expect(await syncPending(db, fetchFn)).toEqual({ synced: 2, attention: 0, stillPending: 0 });
  const row = await db.sales.get(sales[0].saleId);
  expect(row?.status).toBe('synced');
  expect(row?.serverReceipt?.receiptNo).toBe('TILL-01-000001');

  const { db: db2, sales: s2 } = await tillWithSales(1);
  const replayed = scriptedFetch((_url, body) => ({ status: 200, body: { receipt: receiptFor(body), replayed: true } }));
  await syncPending(db2, replayed.fetchFn);
  expect((await db2.sales.get(s2[0].saleId))?.status).toBe('synced');
});

test('409 and 422 mark the sale needs_attention with the error code as reason', async () => {
  for (const [status, error] of [
    [409, 'sale_id_conflict'],
    [409, 'allocation_exhausted'],
    [422, 'invalid_sale'],
  ] as const) {
    const { db, sales } = await tillWithSales(1);
    const { fetchFn } = scriptedFetch([{ status, body: { error } }]);
    expect(await syncPending(db, fetchFn)).toEqual({ synced: 0, attention: 1, stillPending: 0 });
    expect(await db.sales.get(sales[0].saleId)).toMatchObject({ status: 'needs_attention', reason: error });
  }
});

test('a network error leaves the sale pending with lastError and records no contact', async () => {
  const { db, sales } = await tillWithSales(1);
  const { fetchFn } = scriptedFetch(['network']);
  expect(await syncPending(db, fetchFn)).toEqual({ synced: 0, attention: 0, stillPending: 1 });
  const row = await db.sales.get(sales[0].saleId);
  expect(row?.status).toBe('pending');
  expect(row?.lastError).toMatch(/network/i);
  expect(row?.lastAttemptAt).toBeTruthy();
  expect((await db.meta.get('lastContact'))?.value).toMatchObject({ ok: false });
});

test('a 503 leaves the sale pending with lastError but counts as contact', async () => {
  const { db, sales } = await tillWithSales(1);
  const { fetchFn } = scriptedFetch([{ status: 503, body: { error: 'down' } }]);
  await syncPending(db, fetchFn);
  const row = await db.sales.get(sales[0].saleId);
  expect(row?.status).toBe('pending');
  expect(row?.lastError).toMatch(/503/);
  expect((await db.meta.get('lastContact'))?.value).toMatchObject({ ok: true });
});

test('a 502 from the web server’s proxy means the API is unreachable: pending, no contact', async () => {
  const { db, sales } = await tillWithSales(1);
  await syncPending(db, scriptedFetch([{ status: 502 }]).fetchFn);
  expect((await db.sales.get(sales[0].saleId))?.status).toBe('pending');
  expect((await db.meta.get('lastContact'))?.value).toMatchObject({ ok: false });
});

test('a 200 without a receipt for this sale leaves it pending (not proof the API recorded it)', async () => {
  const { db, sales } = await tillWithSales(1);
  await syncPending(db, scriptedFetch([{ status: 200, body: { ok: true } }]).fetchFn);
  expect(await db.sales.get(sales[0].saleId)).toMatchObject({ status: 'pending', lastError: expect.stringMatching(/unexpected/) });
});

test('a non-JSON 200 leaves that sale pending and the pass carries on with the next sale', async () => {
  const { db, sales } = await tillWithSales(2);
  let n = 0;
  const fetchFn: FetchLike = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    return n++ === 0
      ? new Response('<html>not the API</html>', { status: 200, headers: { 'content-type': 'text/html' } })
      : new Response(JSON.stringify({ receipt: receiptFor(body), replayed: false }), { status: 201 });
  };
  expect(await syncPending(db, fetchFn)).toEqual({ synced: 1, attention: 0, stillPending: 1 });
  expect((await db.sales.get(sales[0].saleId))?.status).toBe('pending');
  expect((await db.sales.get(sales[1].saleId))?.status).toBe('synced');
});

test('a 404 or 429 without a known API error code leaves the sale pending', async () => {
  for (const status of [404, 429]) {
    const { db, sales } = await tillWithSales(1);
    await syncPending(db, scriptedFetch([{ status, body: { message: 'nope' } }]).fetchFn);
    expect((await db.sales.get(sales[0].saleId))?.status).toBe('pending');
  }
});

test('lastUpload holds the exact body that was posted', async () => {
  const { db, sales } = await tillWithSales(1);
  const { fetchFn, calls } = scriptedFetch(['network']);
  await syncPending(db, fetchFn);
  expect(calls[0].url).toBe('/api/sales');
  expect(calls[0].body).toEqual(sales[0].payload);
  expect((await db.meta.get('lastUpload'))?.value).toEqual(sales[0].payload);
});

test('replayLastUpload resends that body verbatim without changing any sale row', async () => {
  const { db, sales } = await tillWithSales(1);
  const first = scriptedFetch((_u, body) => ({ status: 201, body: { receipt: receiptFor(body), replayed: false } }));
  await syncPending(db, first.fetchFn);
  const before = await db.sales.toArray();
  const replay = scriptedFetch((_u, body) => ({ status: 200, body: { receipt: receiptFor(body), replayed: true } }));
  const result = await replayLastUpload(db, replay.fetchFn);
  expect(replay.calls[0].body).toEqual(sales[0].payload);
  expect(result).toMatchObject({ status: 200, body: { replayed: true } });
  expect(await db.sales.toArray()).toEqual(before);
});

test('replayLastUpload returns null when nothing was uploaded yet', async () => {
  const db = new TillDb(`till-${randomUUID()}`);
  expect(await replayLastUpload(db, scriptedFetch([]).fetchFn)).toBeNull();
});

test('concurrent syncPending posts each sale once', async () => {
  const { db } = await tillWithSales(2);
  const { fetchFn, calls } = scriptedFetch((_u, body) => ({ status: 201, body: { receipt: receiptFor(body), replayed: false } }));
  await Promise.all([syncPending(db, fetchFn), syncPending(db, fetchFn)]);
  expect(calls).toHaveLength(2);
  expect(new Set(calls.map((c) => c.body.saleId)).size).toBe(2);
});

test('checkStock grants an allowance from a 201', async () => {
  const db = new TillDb(`till-${randomUUID()}`);
  const { fetchFn, calls } = scriptedFetch((_u, body) => ({ status: 201, body: { allocationId: body.allocationId, units: 1 } }));
  expect(await checkStock(db, { tillId: 'TILL-01', fetchFn })).toBe('granted');
  expect(calls[0]).toMatchObject({ url: '/api/tills/TILL-01/allocations', body: { productId: 'LAB-MUG', units: 1 } });
  expect(await db.allowance.toArray()).toEqual([
    { allocationId: calls[0].body.allocationId, productId: 'LAB-MUG', unitsAllocated: 1, remaining: 1, status: 'granted' },
  ]);
});

test('checkStock retries a requested row with the same allocationId after a lost reply', async () => {
  const db = new TillDb(`till-${randomUUID()}`);
  let first = true;
  const { fetchFn, calls } = scriptedFetch((_u, body) => {
    if (first) {
      first = false;
      return 'network';
    }
    return { status: 200, body: { allocationId: body.allocationId, units: 1 } };
  });
  expect(await checkStock(db, { tillId: 'TILL-01', fetchFn })).toBe('unreachable');
  expect((await db.allowance.toArray())[0]).toMatchObject({ status: 'requested', remaining: 0 });
  expect(await checkStock(db, { tillId: 'TILL-01', fetchFn })).toBe('granted');
  expect(calls[1].body.allocationId).toBe(calls[0].body.allocationId);
  expect(await db.allowance.count()).toBe(1);
});

test('concurrent checkStock reserves once', async () => {
  const db = new TillDb(`till-${randomUUID()}`);
  const { fetchFn, calls } = scriptedFetch((_u, body) => ({ status: 201, body: { allocationId: body.allocationId, units: 1 } }));
  const results = await Promise.all([
    checkStock(db, { tillId: 'TILL-01', fetchFn }),
    checkStock(db, { tillId: 'TILL-01', fetchFn }),
  ]);
  expect(results.sort()).toEqual(['already_have', 'granted']);
  expect(calls).toHaveLength(1);
});

test('checkServer records whether the API answered', async () => {
  const db = new TillDb(`till-${randomUUID()}`);
  const up = scriptedFetch([{ status: 200, body: { ok: true } }]);
  expect(await checkServer(db, up.fetchFn)).toBe(true);
  expect(up.calls[0].url).toBe('/api/health');
  expect((await db.meta.get('lastContact'))?.value).toMatchObject({ ok: true });
  expect(await checkServer(db, scriptedFetch(['network']).fetchFn)).toBe(false);
  expect((await db.meta.get('lastContact'))?.value).toMatchObject({ ok: false });
  // vite preview answers 502 when the API process is down: that is not contact with the API.
  expect(await checkServer(db, scriptedFetch([{ status: 502 }]).fetchFn)).toBe(false);
});

test('checkStock: a 200 that is not a grant for this request grants nothing and keeps the request', async () => {
  for (const reply of [
    { status: 200, body: { ok: true } },
    { status: 200, body: { allocationId: randomUUID(), units: 1 } },
  ]) {
    const db = new TillDb(`till-${randomUUID()}`);
    expect(await checkStock(db, { tillId: 'TILL-01', fetchFn: scriptedFetch([reply]).fetchFn })).toBe('unreachable');
    expect(await db.allowance.toArray()).toEqual([expect.objectContaining({ status: 'requested', remaining: 0 })]);
  }
});

test('checkStock: an unknown 4xx keeps the request so a lost-reply retry is never dropped', async () => {
  const db = new TillDb(`till-${randomUUID()}`);
  expect(await checkStock(db, { tillId: 'TILL-01', fetchFn: scriptedFetch([{ status: 404, body: { message: 'x' } }]).fetchFn })).toBe(
    'unreachable',
  );
  expect((await db.allowance.toArray())[0]).toMatchObject({ status: 'requested' });
});

test('checkStock: a refusal the API explains (not_found) removes the request', async () => {
  const db = new TillDb(`till-${randomUUID()}`);
  const { fetchFn } = scriptedFetch([{ status: 404, body: { error: 'not_found', detail: 'unknown till TILL-01' } }]);
  expect(await checkStock(db, { tillId: 'TILL-01', fetchFn })).toBe('rejected');
  expect(await db.allowance.count()).toBe(0);
});

test('checkStock: a 409 removes the requested row and returns no_stock', async () => {
  const db = new TillDb(`till-${randomUUID()}`);
  const { fetchFn } = scriptedFetch([{ status: 409, body: { error: 'insufficient_stock', available: 0 } }]);
  expect(await checkStock(db, { tillId: 'TILL-01', fetchFn })).toBe('no_stock');
  expect(await db.allowance.count()).toBe(0);
});
