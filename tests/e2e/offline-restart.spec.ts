import { expect, test } from '@playwright/test';
import { newProfileDir, openTill } from '../support/browser.ts';
import { readLocalSales } from '../support/idb.ts';
import { labReset, labState, startApi, startWeb, type Handle } from '../support/servers.ts';
import { button, saleRow, sellMug } from '../support/till.ts';

test('an offline sale survives a browser restart, syncs once and replays to the same receipt', async () => {
  const profile = newProfileDir();
  let api: Handle | undefined = await startApi();
  let web: Handle | undefined = await startWeb();
  let { context, page } = await openTill(profile);

  try {
    await test.step('online: the till is granted one unit', async () => {
      await labReset();
      await button(page, 'Check stock').click();
      await expect(page.getByText('Stock allowance: 1 of 1 left')).toBeVisible();
    });

    await test.step('the web server and the API are really stopped', async () => {
      await web!.stop();
      web = undefined;
      await api!.stop();
      api = undefined;
    });

    await test.step('offline: a cash sale is queued, and sync cannot reach the server', async () => {
      await sellMug(page);
      await expect(saleRow(page, 'TILL-01-000001')).toContainText('Pending sync');
      await button(page, 'Sync now').click();
      await expect(saleRow(page, 'TILL-01-000001')).toContainText('Pending sync');
      await expect(saleRow(page, 'TILL-01-000001')).toContainText('Last attempt failed');
    });

    await test.step('the browser closes and reopens on the same profile, servers still down', async () => {
      await context.close();
      ({ context, page } = await openTill(profile));
      await expect(page.getByRole('heading', { name: 'Offline Checkout Lab' })).toBeVisible();
      await expect(page.getByText('Server unreachable')).toBeVisible();
      await expect(saleRow(page, 'TILL-01-000001')).toContainText('Pending sync');
      await expect(page.getByText('Stock allowance: 0 of 1 left')).toBeVisible();
      const local = await readLocalSales(page);
      expect(local).toHaveLength(1);
      expect(local[0]).toMatchObject({ status: 'pending', receiptNo: 'TILL-01-000001' });
    });

    await test.step('back online: one sync records the sale once', async () => {
      api = await startApi();
      web = await startWeb();
      await button(page, 'Sync now').click();
      await expect(saleRow(page, 'TILL-01-000001')).toContainText('Synced');
      const s = await labState();
      expect(s.counts).toEqual({ sales: 1, movements: 1 });
      expect(s.product).toMatchObject({ onHand: 0, reserved: 0, available: 0 });
      expect(s.allocations[0].unitsConsumed).toBe(1);
      const local = await readLocalSales(page);
      expect(local[0].serverReceipt).toEqual(s.receipts[0]);
    });

    await test.step('replaying the upload returns the same receipt and changes nothing', async () => {
      const before = await labState();
      const replayed = page.waitForResponse((r) => r.url().endsWith('/api/sales') && r.request().method() === 'POST');
      await button(page, 'Replay last upload').click();
      const res = await replayed;
      expect(res.status()).toBe(200);
      const body = await res.json();
      expect(body.replayed).toBe(true);
      expect(body.receipt).toEqual(before.receipts[0]);
      await expect(page.getByLabel('Lab panel')).toContainText('replayed true, receipt TILL-01-000001');
      expect(await labState()).toEqual(before);
      await expect(page.getByLabel('Lab panel')).toContainText('sales 1 · movements 1');
    });
  } finally {
    await context.close();
    await web?.stop();
    await api?.stop();
  }
});
