import { expect, test } from '@playwright/test';
import { startWeb } from '../support/servers.ts';

// A server left over from a failed test must not be mistaken for a fresh one.
test('starting the web server on a port that is already taken fails at once', async () => {
  const first = await startWeb();
  try {
    const started = Date.now();
    await expect(startWeb()).rejects.toThrow(/already answering/);
    expect(Date.now() - started).toBeLessThan(15_000);
  } finally {
    await first.stop();
  }
});
