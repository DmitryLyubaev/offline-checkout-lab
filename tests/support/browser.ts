import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type BrowserContext, type Page } from '@playwright/test';
import { WEB_URL } from './servers.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** A new, empty browser profile directory under .tmp/profiles. */
export function newProfileDir(): string {
  const dir = resolve(root, '.tmp', 'profiles', randomUUID());
  mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Launch Chromium on a persistent profile (the same profile = the same IndexedDB and service worker)
 * and open the till. Waits until a service worker is active, which means the app shell is precached.
 */
export async function openTill(
  profileDir: string,
  opts: { slowMo?: number; viewport?: { width: number; height: number } } = {},
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await chromium.launchPersistentContext(profileDir, {
    serviceWorkers: 'allow',
    viewport: opts.viewport ?? { width: 1100, height: 760 },
    slowMo: opts.slowMo,
  });
  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto(`${WEB_URL}/`);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.getByRole('heading', { name: 'Offline Checkout Lab' }).waitFor();
  return { context, page };
}
