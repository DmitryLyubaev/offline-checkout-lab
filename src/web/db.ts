import { Dexie, type Table } from 'dexie';
import type { Receipt, SaleLine, SalePayload } from '../shared/types.ts';

/** Stock the server set aside for this till. A row is 'requested' until the server confirms the grant. */
export interface AllowanceRow {
  allocationId: string;
  productId: string;
  unitsAllocated: number;
  remaining: number;
  status: 'requested' | 'granted';
}

export type SaleStatus = 'pending' | 'synced' | 'needs_attention';

export interface SaleRow {
  saleId: string;
  receiptNo: string;
  payload: SalePayload;
  status: SaleStatus;
  reason?: string;
  serverReceipt?: Receipt;
  lastAttemptAt?: string;
  lastError?: string;
  createdAt: string;
}

export interface ParkedRow {
  basketId: string;
  lines: SaleLine[];
  parkedAt: string;
}

export interface MetaRow {
  key: 'receiptCounter' | 'lastUpload' | 'lastContact';
  value: unknown;
}

export const DEFAULT_DB_NAME = 'offline-checkout-lab';

export class TillDb extends Dexie {
  allowance!: Table<AllowanceRow, string>;
  sales!: Table<SaleRow, string>;
  parked!: Table<ParkedRow, string>;
  meta!: Table<MetaRow, string>;

  constructor(name: string = DEFAULT_DB_NAME) {
    super(name);
    this.version(1).stores({
      allowance: 'allocationId, status',
      sales: 'saleId, status, createdAt',
      parked: 'basketId, parkedAt',
      meta: 'key',
    });
  }
}
