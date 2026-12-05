import type { Locator, Page } from '@playwright/test';

/** Put one Lab Mug in the basket, type the tendered cash and press Pay cash. */
export async function sellMug(page: Page, tendered = '20'): Promise<void> {
  await page.getByRole('button', { name: 'Add Lab Mug' }).click();
  await page.getByLabel('Tendered').fill(tendered);
  await page.getByRole('button', { name: 'Pay cash' }).click();
}

/** The row for one receipt in the Sales list. */
export function saleRow(page: Page, receiptNo: string): Locator {
  return page.getByRole('list', { name: 'Sales' }).getByRole('listitem').filter({ hasText: receiptNo });
}

export const button = (page: Page, name: string): Locator => page.getByRole('button', { name, exact: true });
