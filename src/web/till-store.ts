import type { SaleLine, SalePayload } from '../shared/types.ts';
import type { ParkedRow, SaleRow, TillDb } from './db.ts';

/** No granted allowance has enough units left for this basket. The caller parks it. */
export class NoAllowance extends Error {
  constructor() {
    super('No stock allowance covers this basket');
    this.name = 'NoAllowance';
  }
}

const receiptNumber = (tillId: string, n: number) => `${tillId}-${String(n).padStart(6, '0')}`;

/**
 * Record a cash sale and use the allowance in ONE IndexedDB transaction. IndexedDB runs overlapping
 * read-write transactions one at a time, across tabs too, so a second tab reading the allowance waits
 * for the first to commit and then sees what is left. Nothing outside IndexedDB may be awaited in
 * here: the transaction would commit early and the check-then-write would no longer be atomic.
 */
export async function recordSale(
  db: TillDb,
  input: { tillId: string; lines: SaleLine[]; tenderedCents: number; now?: Date },
): Promise<SaleRow> {
  const saleId = crypto.randomUUID();
  const now = (input.now ?? new Date()).toISOString();
  const qty = input.lines.reduce((n, l) => n + l.qty, 0);
  const totalCents = input.lines.reduce((n, l) => n + l.qty * l.unitPriceCents, 0);

  return db.transaction('rw', db.allowance, db.sales, db.meta, async () => {
    const allowance = await db.allowance
      .where('status')
      .equals('granted')
      .filter((a) => a.remaining >= qty)
      .first();
    if (!allowance) throw new NoAllowance();
    await db.allowance.update(allowance.allocationId, { remaining: allowance.remaining - qty });

    const counter = ((await db.meta.get('receiptCounter'))?.value as number | undefined) ?? 0;
    await db.meta.put({ key: 'receiptCounter', value: counter + 1 });

    const receiptNo = receiptNumber(input.tillId, counter + 1);
    const payload: SalePayload = {
      saleId,
      tillId: input.tillId,
      allocationId: allowance.allocationId,
      receiptNo,
      lines: input.lines,
      totalCents,
      tenderedCents: input.tenderedCents,
      changeCents: input.tenderedCents - totalCents,
      soldAt: now,
    };
    const sale: SaleRow = { saleId, receiptNo, payload, status: 'pending', createdAt: now };
    await db.sales.add(sale);
    return sale;
  });
}

export async function parkBasket(db: TillDb, lines: SaleLine[]): Promise<ParkedRow> {
  const row: ParkedRow = { basketId: crypto.randomUUID(), lines, parkedAt: new Date().toISOString() };
  await db.parked.add(row);
  return row;
}

/** Take a parked basket back for payment: removes it from the parked list and returns its lines. */
export async function resumeParked(db: TillDb, basketId: string): Promise<SaleLine[]> {
  return db.transaction('rw', db.parked, async () => {
    const row = await db.parked.get(basketId);
    if (!row) throw new Error(`no parked basket ${basketId}`);
    await db.parked.delete(basketId);
    return row.lines;
  });
}

export async function clearLocalTill(db: TillDb): Promise<void> {
  await db.transaction('rw', [db.allowance, db.sales, db.parked, db.meta], async () => {
    await Promise.all([db.allowance.clear(), db.sales.clear(), db.parked.clear(), db.meta.clear()]);
  });
}
