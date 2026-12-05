import { PRODUCT, type AllocationResponse, type ApiError, type SalePayload, type SaleResponse } from '../shared/types.ts';
import type { AllowanceRow, TillDb } from './db.ts';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const defaultFetch: FetchLike = (input, init) => fetch(input, init);
const localChains = new Map<string, Promise<unknown>>();

/**
 * Run fn while holding a named lock. In the browser the Web Locks API makes this exclusive across
 * every tab of the till; elsewhere a per-module promise chain keeps callers in this process in turn.
 */
export function withLock<T>(name: 'sync' | 'stock', fn: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  if (locks) return locks.request(`offline-checkout-lab:${name}`, fn) as Promise<T>;
  const previous = localChains.get(name) ?? Promise.resolve();
  const run = previous.then(fn, fn);
  localChains.set(name, run.catch(() => undefined));
  return run;
}

const postJson = (fetchFn: FetchLike, url: string, body: unknown) =>
  fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

async function recordContact(db: TillDb, ok: boolean): Promise<void> {
  await db.meta.put({ key: 'lastContact', value: { ok, at: new Date().toISOString() } });
}

/** 502/504 come from the web server's proxy when the API itself cannot be reached. */
const gatewayFailure = (status: number) => status === 502 || status === 504;

/** Ask the API whether it is up, and remember the answer for the connection indicator. */
export async function checkServer(db: TillDb, fetchFn: FetchLike = defaultFetch): Promise<boolean> {
  let ok = false;
  try {
    const res = await fetchFn('/api/health');
    ok = res.ok;
  } catch {
    ok = false;
  }
  await recordContact(db, ok);
  return ok;
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Upload every pending sale, oldest first. Success marks a sale synced with the server's receipt; a
 * rejection (409/422/404) needs attention; a network error or server fault leaves it pending.
 */
export function syncPending(
  db: TillDb,
  fetchFn: FetchLike = defaultFetch,
): Promise<{ synced: number; attention: number; stillPending: number }> {
  return withLock('sync', async () => {
    const pending = await db.sales.where('status').equals('pending').sortBy('createdAt');
    const result = { synced: 0, attention: 0, stillPending: 0 };
    let offline = false;

    for (const sale of pending) {
      const attemptAt = new Date().toISOString();
      if (offline) {
        result.stillPending++;
        continue;
      }
      await db.meta.put({ key: 'lastUpload', value: sale.payload });
      let res: Response;
      try {
        res = await postJson(fetchFn, '/api/sales', sale.payload);
      } catch (err) {
        offline = true;
        await recordContact(db, false);
        await db.sales.update(sale.saleId, { lastAttemptAt: attemptAt, lastError: `network error: ${(err as Error).message}` });
        result.stillPending++;
        continue;
      }
      await recordContact(db, !gatewayFailure(res.status));
      const body = await readJson(res);

      if (res.status === 200 || res.status === 201) {
        await db.sales.update(sale.saleId, {
          status: 'synced',
          serverReceipt: (body as SaleResponse).receipt,
          lastAttemptAt: attemptAt,
          lastError: undefined,
        });
        result.synced++;
      } else if (res.status >= 400 && res.status < 500) {
        await db.sales.update(sale.saleId, {
          status: 'needs_attention',
          reason: (body as ApiError | null)?.error ?? `http_${res.status}`,
          lastAttemptAt: attemptAt,
        });
        result.attention++;
      } else {
        await db.sales.update(sale.saleId, { lastAttemptAt: attemptAt, lastError: `server error ${res.status}` });
        result.stillPending++;
        if (gatewayFailure(res.status)) offline = true;
      }
    }
    return result;
  });
}

export type StockCheck = 'granted' | 'already_have' | 'no_stock' | 'unreachable';

/**
 * Ask the server to set stock aside for this till. A request whose reply was lost is retried with the
 * same allocationId, so it can never reserve twice; a new request is made only when no granted
 * allowance has units left.
 */
export function checkStock(db: TillDb, opts: { tillId: string; fetchFn?: FetchLike }): Promise<StockCheck> {
  const fetchFn = opts.fetchFn ?? defaultFetch;
  return withLock('stock', async () => {
    let row: AllowanceRow | undefined = await db.allowance.where('status').equals('requested').first();
    if (!row) {
      const usable = await db.allowance
        .where('status')
        .equals('granted')
        .filter((a) => a.remaining > 0)
        .first();
      if (usable) return 'already_have';
      row = { allocationId: crypto.randomUUID(), productId: PRODUCT.productId, unitsAllocated: 1, remaining: 0, status: 'requested' };
      await db.allowance.add(row);
    }

    let res: Response;
    try {
      res = await postJson(fetchFn, `/api/tills/${encodeURIComponent(opts.tillId)}/allocations`, {
        allocationId: row.allocationId,
        productId: row.productId,
        units: row.unitsAllocated,
      });
    } catch {
      await recordContact(db, false);
      return 'unreachable';
    }
    await recordContact(db, !gatewayFailure(res.status));

    if (res.status === 200 || res.status === 201) {
      const body = (await readJson(res)) as AllocationResponse | null;
      const units = body?.units ?? row.unitsAllocated;
      await db.allowance.update(row.allocationId, { status: 'granted', unitsAllocated: units, remaining: units });
      return 'granted';
    }
    if (res.status >= 500) return 'unreachable';
    await db.allowance.delete(row.allocationId);
    return 'no_stock';
  });
}

/** Resend the last uploaded sale body exactly as it was sent. Changes no local sale row. */
export async function replayLastUpload(
  db: TillDb,
  fetchFn: FetchLike = defaultFetch,
): Promise<{ status: number; body: unknown } | null> {
  const last = (await db.meta.get('lastUpload'))?.value as SalePayload | undefined;
  if (!last) return null;
  const res = await postJson(fetchFn, '/api/sales', last);
  await recordContact(db, true);
  return { status: res.status, body: await readJson(res) };
}
