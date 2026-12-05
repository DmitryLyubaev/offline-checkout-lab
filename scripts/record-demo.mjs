// Build the app, then record evidence/demo.webm with the scripted demo in tests/demo.
import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';

for (const command of ['npm run build', 'npx playwright test --config playwright.demo.config.ts']) {
  const r = spawnSync(command, { stdio: 'inherit', shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
console.log(`evidence/demo.webm: ${(statSync('evidence/demo.webm').size / 1024).toFixed(0)} KiB`);
