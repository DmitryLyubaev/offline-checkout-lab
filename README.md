# Offline Checkout Lab

A browser till that keeps selling while it is disconnected, without ever selling stock it was not given. While online, the server sets one unit of a synthetic product aside for the till. The till goes offline, makes a cash sale, survives a full browser restart with the sale still queued, then reconnects and syncs. Replaying the upload leaves the server with **one recorded sale, one stock deduction and the same receipt**.

It is a personal demonstration project. All data is synthetic.

[Watch the 35-second demo](evidence/demo.webm): allocate, go offline, sell, restart the browser, reconnect, sync, replay, and park the next basket.

Stack: React, TypeScript, Vite with a Workbox service worker, IndexedDB (Dexie), Node.js (Fastify), PostgreSQL, Vitest, Playwright.

## Run it

Prerequisites: Node 22+, and Docker Compose. On Windows the scripts fall back to `wsl docker compose` when Docker runs only inside WSL.

```bash
npm ci
npm run db:up                    # Postgres 16 on port 55434, then migrations
npx playwright install chromium  # on Linux: npx playwright install --with-deps chromium
npm run build                    # the offline features exist only in the built app
npm run start:api                # sync API on :3330 (terminal 1)
npm run preview                  # built app on http://localhost:5283 (terminal 2)
```

Open http://localhost:5283 and follow the demo:
1. Press **Check stock**.
2. Stop both servers (Ctrl+C), then press **Add Lab Mug**, type `20` in **Tendered** and press **Pay cash**.
3. Close and reopen the browser, and see the sale still *Pending sync*.
4. Start the servers again and press **Sync now**.
5. Press **Replay last upload** in the Lab panel.

```bash
npm run verify                   # typecheck + unit + integration + browser tests
npm run test:mutants             # proves each guarantee has a test that fails without it
npm run demo:record              # re-records evidence/demo.webm
npm run db:reset                 # dev database back to the seed (no till open)
```

To start the demo again while a till is open, press **Reset lab** in the Lab panel. It resets the server and that browser's IndexedDB together. `db:reset` resets only the server, so an open till would keep an allowance the server no longer knows about.

The browser tests start and stop their own API and web processes, so ports **5283, 3330 and 3331** must be free while they run. PostgreSQL uses **55434**. Settings and defaults are in `.env.example`. The API listens on 127.0.0.1 only: its lab endpoints can reset data, so they stay off the network unless you set `API_HOST`. Tests use their own database, `offline_checkout_lab_test`.

## Where the sale lives

```mermaid
flowchart LR
  subgraph browser["Browser · TILL-01"]
    sw["Service worker<br/>precached app shell"] -. serves the app offline .-> ui["Till UI"]
    ui -- "Pay cash<br/>one IndexedDB transaction" --> idb[("IndexedDB<br/>allowance − 1<br/>sale: Pending sync<br/>receipt counter + 1")]
  end
  idb -- "Sync now<br/>POST /api/sales, same sale ID on every retry" --> api["Fastify sync API"]
  api -- "one transaction" --> pg[("PostgreSQL<br/>sales + receipt<br/>inventory_movements<br/>till_allocations.units_consumed")]
  api -- "201, or 200 replayed:<br/>the stored receipt" --> idb
```

| | Before sync | After sync |
|---|---|---|
| **Browser (IndexedDB)** | Sale row `pending`, with a provisional receipt `TILL-01-000001`. The allowance is already reduced. | Same row, now `synced`, holding the server's receipt. |
| **Server (PostgreSQL)** | One unit reserved for TILL-01: on hand 1, reserved 1, available 0. | One `sales` row with its stored receipt, one `inventory_movements` row (−1), `units_consumed` 1, on hand 0, available 0. |

## How the guarantees are made

- **Stock ownership.** While online, the till asks for an allocation. The server locks the product row (`SELECT … FOR UPDATE`) and grants the unit only if *on hand − reserved* covers it. So two tills can never both be given the last unit. The request is idempotent on an `allocationId` the till generates, so a lost reply is retried without reserving twice.
- **Browser durability.** **Pay cash** reads the allowance, reduces it, numbers the receipt and queues the sale in **one IndexedDB read-write transaction**. IndexedDB runs overlapping read-write transactions one at a time, across tabs too, so a second tab sees the allowance already used and parks its basket. The service worker precaches the built app, so it loads with the servers down.
- **Replay safety.** The sync endpoint inserts the sale with `ON CONFLICT (sale_id) DO NOTHING`. Then, in the same transaction, it consumes the allocation with a guarded update (`units_consumed + qty <= units_allocated`), reduces on hand and writes one movement (unique per sale). A repeat of a recorded sale ID returns the **stored** receipt untouched when the body hashes the same, and **409 `sale_id_conflict`** when it differs. Neither path touches stock. A sale is subtracted once: it lowers on hand and frees its reserved unit at the same moment, so *available* is unchanged.
- **Sync states.** Each sale shows *Pending sync*, *Synced* or *Needs attention*:
  - **Synced:** the API answered 201, or 200 replayed, with a receipt for that same sale ID.
  - **Needs attention:** the API refused the sale with 409 or 422 and one of its own error codes, and the reason is shown.
  - **Pending sync:** anything else leaves the sale pending for the next **Sync now**, with the last error shown. That covers a network error, the web server reporting the API down (502), and any reply the till cannot recognise as the API's.
- **Stock requests.** **Check stock** grants an allowance only when the reply names the same `allocationId` the till sent. It forgets a request only when the API says no (`insufficient_stock`, `not_found`, `invalid_sale`). Any other reply keeps the request, so the next press retries it with the same ID.
- **Exhausted stock.** With no allowance left, **Pay cash** parks the basket and queues nothing. **Check stock** asks for a new unit and **Resume** brings the basket back.

Design rule without a test: the stock deduction and the movement are written inside the sale's transaction. Proving that would need a fault injected between commit and the movement insert, and the API deliberately has no test-only hooks.

## Failure modes and the tests that catch them

| # | Scenario | Test | Fails if implemented wrongly because… |
|---|---|---|---|
| 1 | Offline sale survives a browser restart | `tests/e2e/offline-restart.spec.ts` | The web and API processes are killed before the restart. With no precache the page is blank; a sale held in memory is gone; an allowance not saved with the sale shows 1 again. |
| 2 | Sync, then replay the upload | `offline-restart.spec.ts`, `tests/int/sales.test.ts` | If the replay path re-applies the deduction, it hits the consumed ≤ allocated guard (409 instead of 200). A receipt rebuilt on replay has a different `recordedAt`. |
| 3 | Reply lost after the server committed | `tests/e2e/lost-reply.spec.ts`, `tests/int/lost-reply.test.ts` | A test proxy lets the request reach the API, then drops the 201. A till that treats the network error as final never retries; a replay path that re-deducts or rebuilds the receipt fails as in 2. |
| 4 | Same sale ID, different details | `tests/e2e/conflict.spec.ts`, `sales.test.ts` | A server comparing only IDs returns 200 and hides the altered sale. |
| 5 | Allowance used up | `tests/e2e/exhausted.spec.ts`, `sales.test.ts` | Without the allowance check a second sale is queued; a double deduction would take on hand below 0, which the schema rejects. |
| 6 | Two tabs race for the last unit | `tests/e2e/two-tab-race.spec.ts` (20 rounds), `tests/unit/till-store.test.ts` (100 rounds) | Reading the allowance outside the write transaction lets both tabs sell. |
| 7 | Two tills race for the last unit | `tests/int/allocations.test.ts` (5 concurrent requests, 10 rounds) | Checking availability without the row lock grants the unit twice. |
| 8 | Cash typed while **Resume** is still loading the parked basket | `exhausted.spec.ts` | The test holds the IndexedDB `parked` store busy while it types. A Resume that clears **Tendered** after its storage read wipes what was typed. CI's first run caught this on a slower machine. |

**Mutation check.** `npm run test:mutants` applies each patch in `mutants/` to a temporary worktree of `HEAD`. It first checks that the named tests pass without the patch, then requires every one of them to fail with it.

| Mutant | What it breaks | Caught by |
|---|---|---|
| M1 | Allowance read outside the IndexedDB write transaction | two-connection race (unit) |
| M2 | Replay checked by sale ID only, payload hash ignored | "same saleId with a different tendered amount" (int) |
| M3 | No `FOR UPDATE` when allocating | "five concurrent requests" (int) |
| M4 | Replay path applies the allocation and stock updates again | replay (int) and lost reply (int) |
| M5 | Receipt rebuilt on replay instead of returned as stored | replay (int) and lost reply (int) |

## Results

**GitHub Actions run [47575775751](https://github.com/DmitryLyubaev/offline-checkout-lab/actions/runs/47575775751)**, 5 Dec 2026, on commit `bbe0fea`: Ubuntu, Node 22, a PostgreSQL 16 service.

- `verify` job:
  - typecheck clean;
  - Vitest unit 65/65 (6 files);
  - Vitest integration 28/28 (5 files);
  - Playwright 10/10.
- `mutants` job: **5 of 5 mutants killed**, with every baseline passing.

The same code also passed locally on Windows with Node 24.14: verify, then 5 of 5 mutants. Earlier local runs gave 5 of 5 mutants in five consecutive runs, and `offline-restart.spec.ts` passed 3/3 with `--repeat-each=3`.

## Project layout

```
src/shared/types.ts      contract shared by the till and the API
src/api/                 Fastify app: allocations, idempotent sales, lab endpoints
src/web/                 React till: Dexie schema, recordSale, sync client, components
migrations/              PostgreSQL schema and seed
tests/unit|int|e2e/      Vitest (fake-indexeddb), Vitest on real Postgres, Playwright
tests/support/           server process control, fault proxy, IndexedDB reader
tests/demo/              the scripted demo and its frame recorder
mutants/                 the five broken patches and their test mapping
docs/design.md           design: approaches, data model, API, acceptance tests
```

## Not in this version

- Automatic retry while the app is open.
- Allocation expiry and return.
- A resolution workflow for *Needs attention* sales.
- Card payments through a simulated gateway.
- Receipt printing.
- More products, tills and stores.
- Recovering the receipt counter after the browser's storage is wiped. Today that ends in a `receipt_no_conflict`.

## Licence

MIT. See [LICENSE](LICENSE).
