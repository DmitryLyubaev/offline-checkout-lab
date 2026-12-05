import { expect, test } from '@playwright/test';
import { newProfileDir, openTill } from '../support/browser.ts';
import { startFaultProxy } from '../support/fault-proxy.ts';
import { readLocalSales } from '../support/idb.ts';
import { API_URL, labReset, labState, PROXY_PORT, startApi, startWeb } from '../support/servers.ts';
import { button, saleRow, sellMug } from '../support/till.ts';

test('a reply lost after the server committed: the till retries and gets the original receipt', async () => {
  const api = await startApi();
  const proxy = await startFaultProxy({ port: PROXY_PORT, target: API_URL });
  const web = await startWeb({ apiTarget: `http://127.0.0.1:${PROXY_PORT}` });
  const { context, page } = await openTill(newProfileDir());
  try {
    await labReset();
    await button(page, 'Check stock').click();
    await sellMug(page);
    await expect(saleRow(page, 'TILL-01-000001')).toContainText('Pending sync');

    proxy.dropNextResponse('/api/sales');
    await button(page, 'Sync now').click();
    await expect(saleRow(page, 'TILL-01-000001')).toContainText('Last attempt failed');
    await expect(saleRow(page, 'TILL-01-000001')).toContainText('Pending sync');
    expect(proxy.lastDropped()?.status).toBe(201); // the server did record it
    expect((await labState()).counts).toEqual({ sales: 1, movements: 1 });

    await button(page, 'Sync now').click();
    await expect(saleRow(page, 'TILL-01-000001')).toContainText('Synced');
    const s = await labState();
    expect(s.counts).toEqual({ sales: 1, movements: 1 });
    expect(s.product.onHand).toBe(0);
    const [local] = await readLocalSales(page);
    expect(local.serverReceipt).toEqual(s.receipts[0]);
    expect(local.serverReceipt).toEqual(JSON.parse(proxy.lastDropped()!.body).receipt);
  } finally {
    await context.close();
    await web.stop();
    await proxy.close();
    await api.stop();
  }
});
