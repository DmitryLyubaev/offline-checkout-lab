import { createHash } from 'node:crypto';
import type { SalePayload } from '../shared/types.ts';

/** JSON with object keys sorted at every level and no whitespace, so equal content always serialises equally. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function payloadHash(payload: SalePayload): string {
  return createHash('sha256').update(canonicalJson(payload)).digest('hex');
}
