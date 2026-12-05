import { describe, expect, test } from 'vitest';
import { validateSale } from '../../src/api/validate.ts';

const valid = {
  saleId: '11111111-1111-4111-8111-111111111111',
  tillId: 'TILL-01',
  allocationId: '22222222-2222-4222-8222-222222222222',
  receiptNo: 'TILL-01-000001',
  lines: [{ productId: 'LAB-MUG', qty: 1, unitPriceCents: 1200 }],
  totalCents: 1200,
  tenderedCents: 2000,
  changeCents: 800,
  soldAt: '2026-12-05T10:41:00.000Z',
};

test('accepts a valid one-mug cash sale', () => {
  expect(validateSale(valid)).toEqual({ ok: true, payload: valid });
});

test('accepts exact tender with zero change', () => {
  expect(validateSale({ ...valid, tenderedCents: 1200, changeCents: 0 }).ok).toBe(true);
});

describe('rejects with a detail naming the field', () => {
  const cases: [string, unknown, string][] = [
    ['total mismatch', { ...valid, totalCents: 1100 }, 'totalCents'],
    ['tendered below total', { ...valid, tenderedCents: 1000, changeCents: 0 }, 'tenderedCents'],
    ['wrong change', { ...valid, changeCents: 700 }, 'changeCents'],
    ['qty 0', { ...valid, lines: [{ ...valid.lines[0], qty: 0 }], totalCents: 0, changeCents: 2000 }, 'qty'],
    ['wrong price', { ...valid, lines: [{ ...valid.lines[0], unitPriceCents: 1000 }], totalCents: 1000, changeCents: 1000 }, 'unitPriceCents'],
    ['unknown product', { ...valid, lines: [{ ...valid.lines[0], productId: 'OTHER' }] }, 'productId'],
    ['non-UUID saleId', { ...valid, saleId: 'abc' }, 'saleId'],
    ['non-UUID allocationId', { ...valid, allocationId: 'abc' }, 'allocationId'],
    ['missing soldAt', { ...valid, soldAt: undefined }, 'soldAt'],
    ['unparseable soldAt', { ...valid, soldAt: 'yesterday' }, 'soldAt'],
    ['fractional cents', { ...valid, tenderedCents: 2000.5, changeCents: 800.5 }, 'tenderedCents'],
    ['empty lines', { ...valid, lines: [] }, 'lines'],
    ['empty tillId', { ...valid, tillId: '' }, 'tillId'],
    ['not an object', 'nope', 'body'],
  ];
  test.each(cases)('%s', (_name, body, field) => {
    const result = validateSale(body);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.detail).toContain(field);
  });
});
