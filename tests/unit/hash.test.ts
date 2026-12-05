import { expect, test } from 'vitest';
import { canonicalJson, payloadHash } from '../../src/api/hash.ts';
import type { SalePayload } from '../../src/shared/types.ts';

const sale: SalePayload = {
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

test('canonicalJson sorts keys recursively and keeps array order', () => {
  expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }, 1] })).toBe('{"a":[{"c":3,"d":2},1],"b":1}');
});

test('the same payload with keys in a different order has the same hash', () => {
  const reordered = Object.fromEntries(Object.entries(sale).reverse()) as unknown as SalePayload;
  expect(payloadHash(reordered)).toBe(payloadHash(sale));
});

test('nested line key order does not matter', () => {
  const lines = [{ unitPriceCents: 1200, qty: 1, productId: 'LAB-MUG' }];
  expect(payloadHash({ ...sale, lines })).toBe(payloadHash(sale));
});

test('a changed tendered amount changes the hash', () => {
  expect(payloadHash({ ...sale, tenderedCents: 2500, changeCents: 1300 })).not.toBe(payloadHash(sale));
});

test('the hash is a 64-character hex SHA-256', () => {
  expect(payloadHash(sale)).toMatch(/^[0-9a-f]{64}$/);
});
