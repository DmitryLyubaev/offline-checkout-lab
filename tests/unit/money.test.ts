import { expect, test } from 'vitest';
import { formatCents, parseTendered } from '../../src/web/money.ts';

test.each([
  ['20', 2000],
  ['20.00', 2000],
  ['$20', 2000],
  [' 12.5 ', 1250],
  ['0.05', 5],
  ['12', 1200],
])('parseTendered(%j) = %i cents', (input, cents) => {
  expect(parseTendered(input)).toBe(cents);
});

test.each(['', '   ', 'abc', '-1', '1.234', '12,00', '$', '1e3', '.5.'])('parseTendered(%j) is null', (input) => {
  expect(parseTendered(input)).toBeNull();
});

test('formatCents renders dollars with two decimals', () => {
  expect(formatCents(1200)).toBe('$12.00');
  expect(formatCents(5)).toBe('$0.05');
  expect(formatCents(0)).toBe('$0.00');
});
