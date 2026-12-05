import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { newProfileDir, openTill } from '../support/browser.ts';
import { labReset, labState, startApi, startWeb, type Handle } from '../support/servers.ts';
import { button, saleRow, sellMug } from '../support/till.ts';

let api: Handle;
let web: Handle;
let context: BrowserContext;
let page: Page;

test.beforeAll(async () => {
  api = await startApi();
  web = await startWeb();
});
test.afterAll(async () => {
  await web?.stop();
  await api?.stop();
});
test.beforeEach(async () => {
  await labReset();
  ({ context, page } = await openTill(newProfileDir()));
});
test.afterEach(async () => {
  await context?.close();
});

test('online: check stock, sell, sync', async () => {
  await expect(page.getByText('Server reachable')).toBeVisible();
  await expect(page.getByText('Stock allowance: none')).toBeVisible();
  await button(page, 'Check stock').click();
  await expect(page.getByText('Stock allowance: 1 of 1 left')).toBeVisible();

  await sellMug(page);
  await expect(saleRow(page, 'TILL-01-000001')).toContainText('Pending sync');
  await expect(saleRow(page, 'TILL-01-000001')).toContainText('$12.00');
  await expect(page.getByText('Stock allowance: 0 of 1 left')).toBeVisible();

  await button(page, 'Sync now').click();
  await expect(saleRow(page, 'TILL-01-000001')).toContainText('Synced');
  const s = await labState();
  expect(s.counts).toEqual({ sales: 1, movements: 1 });
  expect(s.product.onHand).toBe(0);
  await expect(page.getByLabel('Lab panel')).toContainText('on hand 0 · reserved 0 · available 0 · sales 1 · movements 1');
});

test('tendered below the total or not a number keeps Pay cash disabled', async () => {
  await button(page, 'Check stock').click();
  await button(page, 'Add Lab Mug').click();
  await expect(button(page, 'Add Lab Mug')).toBeDisabled(); // one mug per basket
  await expect(button(page, 'Pay cash')).toBeDisabled(); // nothing tendered yet

  await page.getByLabel('Tendered').fill('5');
  await expect(button(page, 'Pay cash')).toBeDisabled();
  await expect(page.getByText('Tendered must be at least $12.00')).toBeVisible();

  await page.getByLabel('Tendered').fill('abc');
  await expect(button(page, 'Pay cash')).toBeDisabled();
  await expect(page.getByText('Tendered must be at least $12.00')).toBeVisible();

  await page.getByLabel('Tendered').fill('12');
  await expect(button(page, 'Pay cash')).toBeEnabled();
  await expect(page.getByText('Change $0.00')).toBeVisible();
});
