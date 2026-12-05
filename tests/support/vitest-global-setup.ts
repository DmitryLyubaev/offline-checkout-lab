import { ensureTestDatabase } from './test-db.ts';
import { startWslKeepalive } from './wsl-keepalive.ts';

export default async function setup(): Promise<() => Promise<void>> {
  const stopKeepalive = await startWslKeepalive();
  await ensureTestDatabase();
  return stopKeepalive;
}
