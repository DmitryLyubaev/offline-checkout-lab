import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LabState } from '../../src/shared/types.ts';
import { TEST_DATABASE_URL } from './test-db.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export const WEB_URL = 'http://localhost:5283';
export const API_URL = 'http://127.0.0.1:3330';
export const PROXY_PORT = 3331;

export interface Handle {
  stop(): Promise<void>;
}

async function waitFor(url: string, up: boolean, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let ok = false;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      ok = res.status < 500;
    } catch {
      ok = false;
    }
    if (ok === up) return;
    if (Date.now() > deadline) throw new Error(`${url} did not become ${up ? 'reachable' : 'unreachable'} in ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

function startProcess(args: string[], env: Record<string, string>, readyUrl: string): Promise<Handle> {
  const child: ChildProcess = spawn(process.execPath, args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let output = '';
  child.stdout?.on('data', (d) => (output += d));
  child.stderr?.on('data', (d) => (output += d));

  const stop = async () => {
    if (child.exitCode === null && child.pid) {
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else child.kill('SIGTERM');
    }
    await waitFor(readyUrl, false);
  };

  return waitFor(readyUrl, true).then(
    () => ({ stop }),
    async (err) => {
      await stop().catch(() => {});
      throw new Error(`${(err as Error).message}\n--- process output ---\n${output}`);
    },
  );
}

/** The real sync API, on the test database, as its own process so a test can kill it. */
export function startApi(): Promise<Handle> {
  return startProcess(
    ['node_modules/tsx/dist/cli.mjs', 'src/api/main.ts'],
    { DATABASE_URL: TEST_DATABASE_URL, LAB_MODE: '1', API_PORT: '3330' },
    `${API_URL}/api/health`,
  );
}

/** vite preview of the BUILT app (run `npm run build` first), proxying /api to apiTarget. */
export function startWeb(opts: { apiTarget?: string } = {}): Promise<Handle> {
  return startProcess(
    ['node_modules/vite/bin/vite.js', 'preview', '--port', '5283', '--strictPort'],
    { API_TARGET: opts.apiTarget ?? API_URL },
    `${WEB_URL}/`,
  );
}

/** Server figures read straight from the API, never through the fault proxy. */
export async function labState(): Promise<LabState> {
  const res = await fetch(`${API_URL}/api/lab/state`);
  return (await res.json()) as LabState;
}

export async function labReset(): Promise<void> {
  const res = await fetch(`${API_URL}/api/lab/reset`, { method: 'POST' });
  if (res.status !== 204) throw new Error(`lab reset failed: ${res.status}`);
}

export async function labAddStock(units: number): Promise<void> {
  const res = await fetch(`${API_URL}/api/lab/stock`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ units }),
  });
  if (res.status !== 204) throw new Error(`lab stock failed: ${res.status}`);
}
