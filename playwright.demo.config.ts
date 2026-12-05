import { defineConfig } from '@playwright/test';

// Records evidence/demo.webm. Not part of npm test or CI: run `npm run demo:record`.
export default defineConfig({
  testDir: 'tests/demo',
  testMatch: '**/*.spec.ts',
  workers: 1,
  timeout: 300_000,
  reporter: 'list',
  globalSetup: './tests/e2e/global-setup.ts',
});
