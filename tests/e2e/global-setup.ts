import { ensureTestDatabase } from '../support/test-db.ts';
import { startWslKeepalive } from '../support/wsl-keepalive.ts';

export default async function globalSetup(): Promise<() => Promise<void>> {
  const stopKeepalive = await startWslKeepalive();
  await ensureTestDatabase();
  return stopKeepalive;
}
