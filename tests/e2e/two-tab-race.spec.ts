import { expect, test } from '@playwright/test';
import { newProfileDir, openTill } from '../support/browser.ts';
import { readLocalSales } from '../support/idb.ts';
import { labReset, startApi, startWeb, WEB_URL } from '../support/servers.ts';
import { button } from '../support/till.ts';

test('two tabs of one till cannot both sell the last allowed unit', async () => {
  test.setTimeout(600_000);
  const api = await startApi();
  const web = await startWeb();
  try {
    for (let i = 0; i < 20; i++) {
      await labReset();
      const { context, page: tab1 } = await openTill(newProfileDir());
      try {
        await button(tab1, 'Check stock').click();
        await expect(tab1.getByText('Stock allowance: 1 of 1 left')).toBeVisible();
        const tab2 = await context.newPage();
        await tab2.goto(`${WEB_URL}/`);
        await expect(tab2.getByText('Stock allowance: 1 of 1 left')).toBeVisible();

        for (const tab of [tab1, tab2]) {
          await button(tab, 'Add Lab Mug').click();
          await tab.getByLabel('Tendered').fill('20');
        }
        await Promise.all([button(tab1, 'Pay cash').click(), button(tab2, 'Pay cash').click()]);

        for (const tab of [tab1, tab2]) {
          await expect(tab.getByText('Parked: 1 basket(s)')).toBeVisible();
          await expect(tab.getByText('Stock allowance: 0 of 1 left')).toBeVisible();
        }
        expect(await readLocalSales(tab1), `iteration ${i}`).toHaveLength(1);
      } finally {
        await context.close();
      }
    }
  } finally {
    await web.stop();
    await api.stop();
  }
});
