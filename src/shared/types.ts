// Contract shared by the till (browser) and the sync API. All data is synthetic.

export const PRODUCT = { productId: 'LAB-MUG', name: 'Lab Mug', priceCents: 1200 } as const;

export interface SaleLine {
  productId: string;
  qty: number;
  unitPriceCents: number;
}

export interface SalePayload {
  saleId: string;
  tillId: string;
  allocationId: string;
  receiptNo: string;
  lines: SaleLine[];
  totalCents: number;
  tenderedCents: number;
  changeCents: number;
  soldAt: string;
}

export interface Receipt {
  receiptNo: string;
  saleId: string;
  tillId: string;
  lines: SaleLine[];
  totalCents: number;
  tenderedCents: number;
  changeCents: number;
  soldAt: string;
  recordedAt: string;
}

export interface SaleResponse {
  receipt: Receipt;
  replayed: boolean;
}

export type ApiErrorCode =
  | 'insufficient_stock'
  | 'sale_id_conflict'
  | 'allocation_exhausted'
  | 'receipt_no_conflict'
  | 'invalid_sale'
  | 'not_found';

export interface ApiError {
  error: ApiErrorCode;
  detail?: string;
  available?: number;
}

export interface AllocationRequest {
  allocationId: string;
  productId: string;
  units: number;
}

export interface AllocationResponse {
  allocationId: string;
  units: number;
}

export interface LabState {
  product: { productId: string; onHand: number; reserved: number; available: number };
  allocations: { allocationId: string; tillId: string; unitsAllocated: number; unitsConsumed: number }[];
  counts: { sales: number; movements: number };
  receipts: Receipt[];
}
