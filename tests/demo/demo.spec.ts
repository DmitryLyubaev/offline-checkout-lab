import { mkdirSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { newProfileDir, openTill } from '../support/browser.ts';
import { labReset, startApi, startWeb, type Handle } from '../support/servers.ts';
import { button, saleRow, sellMug } from '../support/till.ts';
import { caption, FrameRecorder } from './frame-recorder.ts';

const VIEWPORT = { width: 1100, height: 900 };
const pause = (page: Page, ms = 2200) => page.waitForTimeout(ms);

test('demo: offline sale, browser restart, sync, replay, parked basket', async () => {
  test.setTimeout(300_000);
  mkdirSync('evidence', { recursive: true });
  const recorder = new FrameRecorder('evidence/demo.webm', VIEWPORT);
  const profile = newProfileDir();
  let api: Handle | undefined = await startApi();
  let web: Handle | undefined = await startWeb();
  await labReset();
  let { context, page } = await openTill(profile, { slowMo: 150, viewport: VIEWPORT });

  try {
    await recorder.attach(page);
    await caption(page, '1 · Online. The server has one Lab Mug. The till asks it to set that unit aside.');
    await pause(page);
    await button(page, 'Check stock').click();
    await expect(page.getByText('Stock allowance: 1 of 1 left')).toBeVisible();
    await button(page, 'Refresh').click();
    await pause(page, 3000);

    await caption(page, '2 · The web server and the API are stopped. The till is now offline.');
    await web.stop();
    web = undefined;
    await api.stop();
    api = undefined;
    await pause(page);

    await caption(page, '3 · Offline cash sale: saved in IndexedDB as Pending sync, allowance used.');
    await sellMug(page);
    await expect(saleRow(page, 'TILL-01-000001')).toContainText('Pending sync');
    await pause(page, 3000);

    await caption(page, '4 · Sync now cannot reach the server, so the sale stays pending.');
    await button(page, 'Sync now').click();
    await expect(saleRow(page, 'TILL-01-000001')).toContainText('Last attempt failed');
    await pause(page, 3000);

    await caption(page, '5 · Closing the browser… then reopening it on the same profile, servers still down.');
    await pause(page);
    await recorder.detach();
    await context.close();
    ({ context, page } = await openTill(profile, { slowMo: 150, viewport: VIEWPORT }));
    await recorder.attach(page);
    await caption(page, '6 · Reopened offline: the app loads from its cache and the sale is still queued.');
    await expect(saleRow(page, 'TILL-01-000001')).toContainText('Pending sync');
    await pause(page, 3500);

    await caption(page, '7 · Servers back. Sync now records the sale once: 1 sale, 1 stock movement.');
    api = await startApi();
    web = await startWeb();
    await button(page, 'Sync now').click();
    await expect(saleRow(page, 'TILL-01-000001')).toContainText('Synced');
    await button(page, 'Refresh').click();
    await expect(page.getByLabel('Lab panel')).toContainText('sales 1 · movements 1');
    await pause(page, 3500);

    await caption(page, '8 · Replay the same upload: the server returns the same receipt and changes nothing.');
    await button(page, 'Replay last upload').click();
    await expect(page.getByLabel('Lab panel')).toContainText('replayed true, receipt TILL-01-000001');
    await expect(page.getByLabel('Lab panel')).toContainText('sales 1 · movements 1');
    await pause(page, 3500);

    await caption(page, '9 · The allowance is used up, so the next basket parks until stock is checked.');
    await sellMug(page);
    await expect(page.getByText('Parked: 1 basket(s)')).toBeVisible();
    await pause(page, 3500);
  } finally {
    await recorder.finish();
    await context.close();
    await web?.stop();
    await api?.stop();
  }
});
