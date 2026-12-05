import { expect, test } from '@playwright/test';
import { newProfileDir, openTill } from '../support/browser.ts';
import { readLocalSales } from '../support/idb.ts';
import { API_URL, labReset, labState, startApi, startWeb } from '../support/servers.ts';
import { button, saleRow, sellMug } from '../support/till.ts';

test('the same sale ID already recorded with different details needs attention', async () => {
  const api = await startApi();
  const web = await startWeb();
  const { context, page } = await openTill(newProfileDir());
  try {
    await labReset();
    await button(page, 'Check stock').click();
    await sellMug(page);
    await expect(saleRow(page, 'TILL-01-000001')).toContainText('Pending sync');

    // Someone else records this sale ID first, with a different tendered amount.
    const [local] = await readLocalSales(page);
    const altered = { ...local.payload, tenderedCents: local.payload.tenderedCents + 500, changeCents: local.payload.changeCents + 500 };
    const direct = await fetch(`${API_URL}/api/sales`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(altered),
    });
    expect(direct.status).toBe(201);

    await button(page, 'Sync now').click();
    await expect(saleRow(page, 'TILL-01-000001')).toContainText('Needs attention: sale_id_conflict');
    const s = await labState();
    expect(s.counts).toEqual({ sales: 1, movements: 1 });
    expect(s.receipts[0].tenderedCents).toBe(local.payload.tenderedCents + 500); // the first record stands
  } finally {
    await context.close();
    await web.stop();
    await api.stop();
  }
});
