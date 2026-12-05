import { expect, test } from '@playwright/test';
import { newProfileDir, openTill } from '../support/browser.ts';
import { holdStore, readLocalSales } from '../support/idb.ts';
import { labAddStock, labReset, startApi, startWeb } from '../support/servers.ts';
import { button, saleRow, sellMug } from '../support/till.ts';

test('with the allowance used up the next basket parks until stock is granted', async () => {
  const api = await startApi();
  const web = await startWeb();
  const { context, page } = await openTill(newProfileDir());
  try {
    await labReset();
    await button(page, 'Check stock').click();
    await sellMug(page);
    await expect(page.getByText('Stock allowance: 0 of 1 left')).toBeVisible();

    await sellMug(page);
    await expect(page.getByText('Parked: 1 basket(s) — waiting for stock check')).toBeVisible();
    expect(await readLocalSales(page)).toHaveLength(1); // nothing queued for the parked basket

    await button(page, 'Check stock').click();
    await expect(page.getByText('No stock available')).toBeVisible();
    await expect(page.getByText('Parked: 1 basket(s)')).toBeVisible();

    await labAddStock(1);
    await button(page, 'Check stock').click();
    await expect(page.getByText('Stock allowance granted')).toBeVisible();
    await expect(page.getByText('Stock allowance: 1 of 2 left')).toBeVisible();

    await button(page, 'Resume').click();
    await page.getByLabel('Tendered').fill('20');
    await button(page, 'Pay cash').click();
    await expect(saleRow(page, 'TILL-01-000002')).toContainText('Pending sync');
    await expect(page.getByText(/Parked:/)).toHaveCount(0);
    expect(await readLocalSales(page)).toHaveLength(2);
  } finally {
    await context.close();
    await web.stop();
    await api.stop();
  }
});

test('cash typed while Resume is still loading the basket is kept', async () => {
  const api = await startApi();
  const web = await startWeb();
  const { context, page } = await openTill(newProfileDir());
  try {
    await labReset();
    await button(page, 'Check stock').click();
    await sellMug(page);
    await sellMug(page);
    await expect(page.getByText('Parked: 1 basket(s) — waiting for stock check')).toBeVisible();
    await labAddStock(1);
    await button(page, 'Check stock').click();
    await expect(page.getByText('Stock allowance: 1 of 2 left')).toBeVisible();

    // Slow storage: Resume's IndexedDB transaction waits while the cashier types.
    const release = await holdStore(page, 'parked');
    await button(page, 'Resume').click();
    await page.getByLabel('Tendered').fill('20');
    await release();

    await expect(page.getByText('Basket: Lab Mug × 1')).toBeVisible();
    await expect(page.getByLabel('Tendered')).toHaveValue('20');
    await expect(button(page, 'Pay cash')).toBeEnabled();
  } finally {
    await context.close();
    await web.stop();
    await api.stop();
  }
});
