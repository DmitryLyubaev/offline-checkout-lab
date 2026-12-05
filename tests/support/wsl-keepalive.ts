import { spawn, spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * On Windows machines where Docker runs only inside WSL, WSL can idle-stop the Postgres container
 * during long runs. Start the database and hold a WSL session open for the run. Elsewhere (Linux, CI,
 * or a native docker) this does nothing. The returned function stops the keepalive.
 */
export async function startWslKeepalive(): Promise<() => Promise<void>> {
  const noop = async () => {};
  if (process.platform !== 'win32') return noop;
  const native = spawnSync('docker', ['version'], { stdio: 'ignore' });
  if (!native.error && native.status === 0) return noop;

  const up = spawnSync(process.execPath, ['scripts/db-up.mjs'], { stdio: 'inherit', cwd: root });
  if (up.status !== 0) throw new Error('db:up failed in WSL keepalive setup');

  const keepalive = spawn('wsl.exe', ['-e', 'sleep', '3600'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  keepalive.on('error', (err) => {
    console.warn(`WSL keepalive could not start (continuing without it): ${err.message}`);
  });
  keepalive.unref();
  const pid = keepalive.pid;
  return async () => {
    if (pid) spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  };
}
