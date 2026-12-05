import { afterEach, expect, test } from 'vitest';
import { loadConfig } from '../../src/api/config.ts';

const saved = process.env.API_HOST;
afterEach(() => {
  if (saved === undefined) delete process.env.API_HOST;
  else process.env.API_HOST = saved;
});

test('the API listens on loopback only by default, so lab endpoints are not on the network', () => {
  delete process.env.API_HOST;
  expect(loadConfig().apiHost).toBe('127.0.0.1');
});

test('API_HOST overrides the listen address', () => {
  process.env.API_HOST = '0.0.0.0';
  expect(loadConfig().apiHost).toBe('0.0.0.0');
});
