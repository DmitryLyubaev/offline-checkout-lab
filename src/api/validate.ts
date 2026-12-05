import { PRODUCT, type SalePayload } from '../shared/types.ts';

export type Validation = { ok: true; payload: SalePayload } | { ok: false; detail: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isCents = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

/** Shape and arithmetic checks only; checks that need the database live in sales.ts. */
export function validateSale(body: unknown): Validation {
  const fail = (detail: string): Validation => ({ ok: false, detail });
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return fail('body must be an object');
  const b = body as Record<string, unknown>;

  if (!isText(b.saleId) || !UUID.test(b.saleId)) return fail('saleId must be a UUID');
  if (!isText(b.allocationId) || !UUID.test(b.allocationId)) return fail('allocationId must be a UUID');
  if (!isText(b.tillId)) return fail('tillId is required');
  if (!isText(b.receiptNo)) return fail('receiptNo is required');
  if (!isText(b.soldAt) || Number.isNaN(Date.parse(b.soldAt))) return fail('soldAt must be an ISO timestamp');
  if (!Array.isArray(b.lines) || b.lines.length === 0) return fail('lines must be a non-empty array');

  let total = 0;
  for (const line of b.lines as unknown[]) {
    if (line === null || typeof line !== 'object') return fail('lines must contain objects');
    const l = line as Record<string, unknown>;
    if (l.productId !== PRODUCT.productId) return fail(`productId must be ${PRODUCT.productId}`);
    if (!Number.isSafeInteger(l.qty) || (l.qty as number) < 1) return fail('qty must be an integer >= 1');
    if (l.unitPriceCents !== PRODUCT.priceCents) return fail(`unitPriceCents must be ${PRODUCT.priceCents}`);
    total += (l.qty as number) * (l.unitPriceCents as number);
  }

  if (!isCents(b.totalCents) || b.totalCents !== total) return fail('totalCents must equal the sum of the lines');
  if (!isCents(b.tenderedCents) || b.tenderedCents < total) return fail('tenderedCents must be whole cents >= total');
  if (!isCents(b.changeCents) || b.changeCents !== b.tenderedCents - total)
    return fail('changeCents must equal tendered minus total');

  return { ok: true, payload: body as SalePayload };
}
