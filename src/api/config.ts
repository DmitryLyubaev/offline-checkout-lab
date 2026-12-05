import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export interface ApiConfig {
  databaseUrl: string;
  apiPort: number;
  labMode: boolean;
}

export function loadConfig(): ApiConfig {
  try {
    process.loadEnvFile(resolve(root, '.env'));
  } catch {
    // no .env: defaults apply
  }
  return {
    databaseUrl: process.env.DATABASE_URL ?? 'postgres://lab:lab@localhost:55434/offline_checkout_lab',
    apiPort: Number(process.env.API_PORT ?? 3330),
    labMode: (process.env.LAB_MODE ?? '1') !== '0',
  };
}
