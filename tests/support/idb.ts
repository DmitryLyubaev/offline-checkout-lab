import type { Page } from '@playwright/test';
import type { SaleRow } from '../../src/web/db.ts';

/** Read the till's local sales straight from IndexedDB, with the raw browser API (no app code). */
export function readLocalSales(page: Page): Promise<SaleRow[]> {
  return page.evaluate(
    () =>
      new Promise<SaleRow[]>((resolve, reject) => {
        const open = indexedDB.open('offline-checkout-lab');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const req = db.transaction('sales', 'readonly').objectStore('sales').getAll();
          req.onsuccess = () => {
            db.close();
            resolve(req.result as SaleRow[]);
          };
          req.onerror = () => reject(req.error);
        };
      }),
  );
}
