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

/**
 * Hold a read-write transaction open on one store, so app transactions on that store wait.
 * Returns a function that releases it. Raw browser API only (no app code).
 */
export async function holdStore(page: Page, store: string): Promise<() => Promise<void>> {
  await page.evaluate(
    (name) =>
      new Promise<void>((resolve, reject) => {
        const w = window as unknown as { __release?: boolean; __held?: Promise<void> };
        w.__release = false;
        const open = indexedDB.open('offline-checkout-lab');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(name, 'readwrite');
          const os = tx.objectStore(name);
          // Keep the transaction alive with back-to-back requests until released.
          const spin = () => {
            if (w.__release) return;
            os.count().onsuccess = spin;
          };
          w.__held = new Promise<void>((done) => {
            tx.oncomplete = () => {
              db.close();
              done();
            };
          });
          os.count().onsuccess = () => {
            spin();
            resolve();
          };
        };
      }),
    store,
  );
  return async () => {
    await page.evaluate(async () => {
      const w = window as unknown as { __release?: boolean; __held?: Promise<void> };
      w.__release = true;
      await w.__held;
    });
  };
}
