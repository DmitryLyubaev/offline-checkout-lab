import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { buildApp } from '../../src/api/app.ts';
import { startFaultProxy, type FaultProxy } from '../support/fault-proxy.ts';
import { newAllocation, pool, reset, salePayload, state } from './helpers.ts';

const api = buildApp({ pool, labMode: true });
let proxy: FaultProxy;
let proxyUrl: string;

beforeAll(async () => {
  await api.listen({ host: '127.0.0.1', port: 0 });
  const apiPort = (api.server.address() as AddressInfo).port;
  proxy = await startFaultProxy({ port: 0, target: `http://127.0.0.1:${apiPort}` });
  proxyUrl = `http://127.0.0.1:${proxy.port}`;
});
afterAll(async () => {
  await proxy.close();
  await api.close();
});
beforeEach(reset);

const post = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

test('a reply lost after commit replays to the original receipt with one sale and one movement', async () => {
  const sale = salePayload(await newAllocation());
  proxy.dropNextResponse('/api/sales');

  await expect(fetch(`${proxyUrl}/api/sales`, post(sale))).rejects.toThrow(); // the till never hears back
  expect(proxy.lastDropped()?.status).toBe(201); // but the API committed
  expect((await state()).counts).toEqual({ sales: 1, movements: 1 });

  const retry = await fetch(`${proxyUrl}/api/sales`, post(sale)); // same body, same sale ID
  expect(retry.status).toBe(200);
  const body = await retry.json();
  expect(body.replayed).toBe(true);
  const after = await state();
  expect(body.receipt).toEqual(after.receipts[0]);
  expect(body.receipt).toEqual(JSON.parse(proxy.lastDropped()!.body).receipt);
  expect(after.counts).toEqual({ sales: 1, movements: 1 });
  expect(after.product.onHand).toBe(0);
});

test('requests that are not armed pass through unchanged', async () => {
  const droppedBefore = proxy.lastDropped();
  const res = await fetch(`${proxyUrl}/api/lab/state`);
  expect(res.status).toBe(200);
  expect((await res.json()).product.onHand).toBe(1);
  expect(proxy.lastDropped()).toBe(droppedBefore);
});
