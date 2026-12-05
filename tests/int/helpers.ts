import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll } from 'vitest';
import { buildApp } from '../../src/api/app.ts';
import { resetLab, getLabState } from '../../src/api/lab.ts';
import type { LabState, SalePayload } from '../../src/shared/types.ts';
import { createTestPool } from '../support/test-db.ts';

export const pool = createTestPool();
let instance: FastifyInstance | undefined;

/** One Fastify app per test file, on the test database, lab mode on. */
export function app(): FastifyInstance {
  instance ??= buildApp({ pool, labMode: true });
  return instance;
}

afterAll(async () => {
  await instance?.close();
  await pool.end();
});

export const reset = (): Promise<void> => resetLab(pool);
export const state = (): Promise<LabState> => getLabState(pool);

export async function allocateVia(tillId: string, allocationId: string = randomUUID(), units = 1) {
  const res = await app().inject({
    method: 'POST',
    url: `/api/tills/${tillId}/allocations`,
    payload: { allocationId, productId: 'LAB-MUG', units },
  });
  return { allocationId, status: res.statusCode, body: res.json() };
}

/** Grant a fresh allocation and return its ID; fails the test when the grant is refused. */
export async function newAllocation(tillId = 'TILL-01', units = 1): Promise<string> {
  const r = await allocateVia(tillId, randomUUID(), units);
  if (r.status !== 201) throw new Error(`allocation refused: ${r.status} ${JSON.stringify(r.body)}`);
  return r.allocationId;
}

/** A valid one-mug cash sale against the given allocation. */
export function salePayload(allocationId: string, overrides: Partial<SalePayload> = {}): SalePayload {
  return {
    saleId: randomUUID(),
    tillId: 'TILL-01',
    allocationId,
    receiptNo: 'TILL-01-000001',
    lines: [{ productId: 'LAB-MUG', qty: 1, unitPriceCents: 1200 }],
    totalCents: 1200,
    tenderedCents: 2000,
    changeCents: 800,
    soldAt: new Date().toISOString(),
    ...overrides,
  };
}

export async function postSale(payload: unknown) {
  const res = await app().inject({ method: 'POST', url: '/api/sales', payload: payload as object });
  return { status: res.statusCode, body: res.json() };
}
