import { expect, test } from '@playwright/test';
import { newProfileDir, openTill } from '../support/browser.ts';
import { readLocalSales } from '../support/idb.ts';
import { labReset, labState, startApi, startWeb } from '../support/servers.ts';
import { button, saleRow, sellMug } from '../support/till.ts';

test('Reset lab clears the server and the till’s local state', async () => {
  const api = await startApi();
  const web = await startWeb();
  const { context, page } = await openTill(newProfileDir());
  try {
    await labReset();
    await button(page, 'Check stock').click();
    await sellMug(page);
    await expect(saleRow(page, 'TILL-01-000001')).toContainText('Pending sync');
    expect((await labState()).product.available).toBe(0);

    await button(page, 'Reset lab').click();
    await expect(page.getByText('Stock allowance: none')).toBeVisible();
    await expect(page.getByRole('list', { name: 'Sales' }).getByRole('listitem')).toHaveCount(0);
    expect(await readLocalSales(page)).toEqual([]);
    const s = await labState();
    expect(s.counts).toEqual({ sales: 0, movements: 0 });
    expect(s.product.available).toBe(1);

    // The receipt counter starts again too.
    await button(page, 'Check stock').click();
    await sellMug(page);
    await expect(saleRow(page, 'TILL-01-000001')).toContainText('Pending sync');
  } finally {
    await context.close();
    await web.stop();
    await api.stop();
  }
});
