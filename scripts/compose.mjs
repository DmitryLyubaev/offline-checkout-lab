import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);

const native = spawnSync('docker', ['version'], { stdio: 'ignore', cwd: root });
const hasDocker = !native.error && native.status === 0;

let result;
if (hasDocker) {
  result = spawnSync('docker', ['compose', ...args], { stdio: 'inherit', cwd: root });
} else if (process.platform === 'win32') {
  // No native docker CLI: assume Docker Engine runs inside WSL. wsl starts in the repo directory.
  result = spawnSync('wsl', ['docker', 'compose', ...args], { stdio: 'inherit', cwd: root });
} else {
  console.error('docker is not available');
  process.exit(1);
}
if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
