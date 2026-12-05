# Offline Checkout Lab: design

This document records the design of v0.1: what it sets out to prove, the approaches considered, and how each guarantee is made. The [README](../README.md) shows how to run it and the test results.

## 1. Intent

A browser till that keeps selling while disconnected, without overselling stock. While online, the till is given an allocation of one unit of a synthetic product. It goes offline, makes a cash sale, survives a full browser restart with the sale still queued, then reconnects and syncs. Replaying the upload leaves the server with **one recorded sale, one stock deduction and the same receipt**.

A reader should be able, in a few minutes, to see where a sale lives before and after sync, watch the restart and the replay, and check the database counts that prove it.

The focus is **durable offline sales in the browser, and server-side stock allocation that makes them safe**. Replay safety (a reply lost after commit is retried without a second sale) is supporting evidence.

## 2. Goals, non-goals, anti-goals

**Goals** (each one is an acceptance test in section 7):

1. The built app loads with the servers stopped after one online visit. A sale made offline is still *Pending sync* after the browser is closed and reopened with the same profile.
2. Sync records the sale once. Replaying the upload returns the identical stored receipt and changes nothing.
3. If the server commits and the reply is lost, the next sync returns the original receipt and the counts stay at 1 sale and 1 stock movement.
4. The same sale ID sent with different details is rejected. Nothing on the server changes and the till shows *Needs attention*.
5. With the allowance used up, the next basket is parked and nothing is queued. **Check stock** either keeps it parked or grants a new allowance.
6. Two tabs that share the till cannot both sell the last allowed unit.
7. While one till holds the unit, no other till can be allocated it.
8. A reviewer can reproduce all of this from the README.

**Non-goals (v0.1):** card or other payment gateways, receipt printers, more than one product or store, sign-in, returning or expiring allocations, automatic retry, the Background Sync API, a workflow for resolving *Needs attention* sales, and hosting.

**Anti-goals** (a failure even if the demo works):

- Any path that records a sale twice, deducts stock twice or takes stock on hand below zero.
- A sale that exists only in memory, or a test that asserts only what the browser shows without checking database counts.
- "Offline" proved only by emulation when the claim is that the app loads with the servers down.
- README claims that no recorded test run backs up.
- Any non-synthetic data.

## 3. Constraints

- **Stack:** React + TypeScript + Vite; a service worker with Cache Storage; IndexedDB via Dexie; Node.js + TypeScript + Fastify; PostgreSQL; Vitest; Playwright; Docker Compose; GitHub Actions. No paid services.
- **Ports:** web 5283, API 3330, test fault proxy 3331, PostgreSQL 55434. They are deliberately uncommon so the lab can run next to other local projects.
- **Data:** synthetic only. One product, "Lab Mug", 1200 cents AUD. Tills `TILL-01` (the UI) and `TILL-02` (API tests only).
- **Licence:** MIT.

## 4. Approaches considered

All approaches send every sale through the same local queue, online or offline, and use a unique sale ID on the server. They differ in how stock set aside for a till is represented.

| Approach | How stock is reserved | Trade-off |
|---|---|---|
| **A. Allocation counter** (chosen) | `till_allocations(units_allocated, units_consumed)` per till grant. Available to other tills = on hand − Σ(allocated − consumed). The browser keeps a numeric allowance per allocation. | Matches how real stock allocations work and handles quantities without redesign. Each guarantee maps to one constraint or guarded update. |
| B. Named unit tokens | One `stock_units` row per reserved unit, moved from *reserved* to *sold*. The browser holds unit IDs. | Very visual ("U-0001 sold"), but one row per unit does not scale to real quantities. |

Approach A was chosen.

## 5. Design

### 5.1 Pieces

```
 browser ──▶ web (vite preview of the built app, :5283) ──proxy /api──▶ sync API (Fastify, :3330) ──▶ PostgreSQL (:55434)
   │                                                        ▲
   ├── service worker: precached app shell (never /api)     │ tests only: fault proxy (:3331) sits here
   └── IndexedDB (Dexie): allowance, sales, meta, parked     │ and can drop a reply after the API committed
```

- **The web app** is served same-origin with the API through Vite's preview proxy (`/api` → `API_TARGET`, default `http://127.0.0.1:3330`), so there is no CORS. `npm run dev` uses the Vite dev server for editing. The offline features are only claimed and tested against the **built** app.
- **The service worker** uses `vite-plugin-pwa` (Workbox `generateSW`) to precache the build. `/api/*` is never cached. On first load the app calls `navigator.storage.persist()` and shows the actual result in the Lab panel. A fresh Playwright profile may report `no`; no test depends on it.
- **The till identity** is fixed by config (`VITE_TILL_ID`, default `TILL-01`). There is no sign-in.
- **The API** listens on 127.0.0.1 by default (`API_HOST`), because its lab endpoints can reset data.

### 5.2 Server data model (PostgreSQL)

```sql
tills(till_id text PRIMARY KEY)                                   -- seeded TILL-01, TILL-02
products(product_id text PRIMARY KEY, name text, price_cents int,
         on_hand int NOT NULL CHECK (on_hand >= 0))               -- seeded LAB-MUG, 1200, on_hand 1
till_allocations(allocation_id uuid PRIMARY KEY,                  -- generated by the till (see 5.3)
         till_id text REFERENCES tills, product_id text REFERENCES products,
         units_allocated int CHECK (units_allocated > 0),
         units_consumed int NOT NULL DEFAULT 0,
         CHECK (units_consumed BETWEEN 0 AND units_allocated), created_at timestamptz)
sales(sale_id uuid PRIMARY KEY, till_id text, allocation_id uuid REFERENCES till_allocations,
         receipt_no text, payload_hash text NOT NULL, payload jsonb, receipt jsonb NOT NULL,
         recorded_at timestamptz, UNIQUE (till_id, receipt_no))
inventory_movements(movement_id bigserial PRIMARY KEY, product_id text, delta int,
         reason text CHECK (reason IN ('sale','stock_received')),
         sale_id uuid UNIQUE REFERENCES sales, created_at timestamptz)
```

- `reserved` = Σ(units_allocated − units_consumed) for the product. `available` = on_hand − reserved.
- A sale lowers `on_hand` by its quantity and raises `units_consumed` by the same amount, in the same transaction. `available` therefore does not change at sync time, because it already changed at allocation time. This is why a unit is never subtracted twice.

### 5.3 API

All errors are JSON `{ error: <code>, ... }`.

**`POST /api/tills/:tillId/allocations`** with body `{ allocationId, productId, units }`. This call is idempotent on `allocationId`.

A malformed body returns **422 `invalid_sale`**. Then one transaction:
1. An unknown till or product returns **404 `not_found`**.
2. `SELECT … FROM products WHERE product_id = $1 FOR UPDATE`.
3. If `allocationId` already exists for this till and product, return **200** with it and the units first granted. If it exists for a different till or product, return **422**.
4. Otherwise compute `available`. If `available < units`, return **409 `insufficient_stock` `{ available }`**.
5. Otherwise insert the allocation and return **201 `{ allocationId, units }`**.

The till generates `allocationId` and saves it as *requested* before sending. A lost reply is then retried with the same ID instead of stranding a reserved unit.

**`POST /api/sales`** takes this body:

```json
{ "saleId", "tillId", "allocationId", "receiptNo",
  "lines": [{ "productId", "qty", "unitPriceCents" }],
  "totalCents", "tenderedCents", "changeCents", "soldAt" }
```

Validation runs first; any failure returns **422 `invalid_sale`**:
- the till and allocation exist and belong together;
- every line's product matches the allocation's product;
- the price equals the product price;
- the total is the sum of the lines;
- tendered ≥ total, and change = tendered − total;
- qty ≥ 1.

`payload_hash` is the SHA-256 of canonical JSON (sorted keys) of the body.

Then one transaction:
1. Build the receipt JSON first (`receiptNo`, `saleId`, `tillId`, lines, totals, `soldAt`, `recordedAt = now()`).
2. `INSERT INTO sales (…, receipt) … ON CONFLICT (sale_id) DO NOTHING RETURNING sale_id`.
3. If no row was inserted, the sale ID is already recorded. Read the existing sale. If its hash is the same, return **200 `{ receipt, replayed: true }`** with the receipt **as stored**. It is never rebuilt, so `recordedAt` and every other field are identical to the first response. If the hash differs, return **409 `sale_id_conflict`**. Neither branch touches allocations or stock. A concurrent duplicate waits on the first insert's lock, then takes this path.
4. `UPDATE till_allocations SET units_consumed = units_consumed + $qty WHERE allocation_id = $a AND till_id = $t AND units_consumed + $qty <= units_allocated`. If 0 rows change, roll back and return **409 `allocation_exhausted`**.
5. `UPDATE products SET on_hand = on_hand - $qty`, then insert one `inventory_movements` row (reason `sale`, `delta = -qty`, with the `sale_id`).
6. Commit and return **201 `{ receipt, replayed: false }`**.

**Receipt-number conflicts.** `ON CONFLICT` covers only `sale_id`. If the insert fails on `UNIQUE (till_id, receipt_no)`, roll back, then look the sale up by `sale_id` in a fresh statement.
- If the sale exists, apply step 3's rules. This covers two identical requests that both got past the pre-insert check.
- Only if it does not exist, return **409 `receipt_no_conflict`**. This can happen if the browser's storage was wiped and the receipt counter restarted.

**What "same receipt" means:** the replayed receipt is equal in content, field for field including `recordedAt`, to the receipt returned on 201. It is not a byte-level claim: `jsonb` does not keep key order.

**Lab endpoints** exist only when `LAB_MODE=1`, which is the default for local runs and tests:
- `GET /api/lab/state` returns on hand, reserved, available, allocations, sale and movement counts, and receipts.
- `POST /api/lab/reset` reseeds the database in one transaction.
- `POST /api/lab/stock { units }` adds stock with a `stock_received` movement.

### 5.4 Browser storage (Dexie)

Tables:
- `allowance { allocationId, productId, unitsAllocated, remaining, status: 'requested' | 'granted' }`
- `sales { saleId, receiptNo, payload, status: 'pending' | 'synced' | 'needs_attention', reason?, serverReceipt?, lastAttemptAt?, lastError? }`
- `parked { basketId, lines, parkedAt }`
- `meta { key: 'receiptCounter' | 'lastUpload', value }`

**Basket quantity:**
- In v0.1, a basket holds exactly one Lab Mug, and Check stock requests 1 unit. This matches "an allocation of one unit" and keeps every parked basket resolvable by one new allocation.
- The server API, the schema and `recordSale` take a `qty`, so allowing larger baskets later is a UI change plus Check stock asking for the parked quantity.
- A sale never spans more than one allocation.

**Recording a sale** (`recordSale`) is a single `db.transaction('rw', allowance, sales, meta, …)`:
1. Find a granted allowance with `remaining ≥ qty`. If there is none, throw `NoAllowance`; the caller then parks the basket.
2. Decrement `remaining` and increment `receiptCounter`.
3. Add the sale as `pending`, with `receiptNo = TILL-01-000001`-style numbering and a `saleId` from `crypto.randomUUID()`.

Nothing inside the transaction may await anything that isn't IndexedDB, such as `fetch` or timers. IndexedDB runs overlapping read-write transactions one at a time, including across tabs and connections, so a second tab sees `remaining = 0` and parks.

**The UI source of truth** is Dexie live queries (`useLiveQuery`), so every tab reflects the same state. React state holds only the basket being built.

### 5.5 Sync and states

- **Sync now** uploads `pending` sales oldest first. It runs one upload at a time across tabs through `navigator.locks.request(…)`; server idempotency is the backstop.
- Each request body is saved to `meta.lastUpload` before it is sent. **Replay last upload** in the Lab panel resends that exact body.
- **How responses map to states:**
  - 201 or 200 with a receipt for the same sale ID → `synced`, and the server receipt is stored.
  - 409 or 422 with one of the API's sale error codes → `needs_attention`, with the code as the reason.
  - Anything else (a network error, 502 or 504 from the web server when the API is down, any other status, or a reply the till cannot recognise) → stays `pending`, with `lastError` shown.
- *Needs attention* is terminal in v0.1. The reason is shown; resolving it is future work.
- **Check stock** (online) retries any *requested* allowance. Otherwise it requests a new one of 1 unit, but only when no granted allowance has units left; pressing it twice therefore can't reserve two units. A grant counts only when the reply names the same `allocationId`. If granted, parked baskets show a **Resume** button that brings the basket back for payment. A 409 `insufficient_stock` leaves them parked and shows "No stock available". Any reply the till does not recognise keeps the request for the next press.
- **The connection indicator** shows "Server reachable / unreachable", based on the last API call, with the time of the last check.

### 5.6 Screen (text sketch)

```
┌ Offline Checkout Lab · TILL-01 ───────────── ● Server unreachable (checked 10:42) ┐
│ Stock allowance: 0 of 1 left   [Check stock]                                       │
│ Basket: Lab Mug × 1  $12.00    Tendered [$20.00]  Change $8.00   [Pay cash]        │
│ Parked: 1 basket — waiting for stock check                         [Resume]        │
│ Sales                                                                               │
│  TILL-01-000001  $12.00  10:41   ◐ Pending sync                                    │
│                                                       [Sync now]                    │
├ Lab panel ─────────────────────────────────────────────────────────────────────────┤
│ Server: on hand 1 · reserved 1 · available 0 · sales 0 · movements 0   [Refresh]   │
│ Storage persisted: yes        [Replay last upload]  [Reset lab]                     │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

Badges combine colour, icon and text so they don't rely on colour alone: *Pending sync* (amber ◐), *Synced* (green ✓), *Needs attention* (red !, with the reason).

### 5.7 Where the sale lives

- **Before sync:** the sale is an IndexedDB `sales` row (`pending`) with its provisional receipt, and the allowance is already reduced.
- **After sync:** PostgreSQL has a `sales` row with the stored receipt and an `inventory_movements` row, and the allocation's `units_consumed` has risen. The IndexedDB row is `synced` and holds the server receipt.

The README shows this as a Mermaid diagram.

## 6. Acceptance tests

Browser tests run Chromium against the **built** app. A helper in `tests/support` starts and stops the preview server and the API as child processes (instead of Playwright's `webServer`), because test 1 must kill them mid-test. A persistent context (`launchPersistentContext` on a temp profile directory) stands in for "the same profile".

| # | Test | Asserts | Fails if implemented wrongly because… |
|---|---|---|---|
| 1 | **Offline restart** (e2e) | Online visit → Check stock → allowance 1. Kill the web and API processes. Sell 1 mug → *Pending sync*. Close the context and relaunch it on the same profile with the servers still down. The app renders, the sale is *Pending sync* with the same receipt number, and the allowance shows 0. | The app isn't precached (blank page); the sale was held in memory (gone); the allowance wasn't persisted in the same transaction (shows 1 again). |
| 2 | **Sync + replay** (e2e + int) | Restart the servers → Sync now → *Synced*. Replay last upload → 200 `replayed: true`, and the receipt deep-equals the first, `recordedAt` included. DB: 1 sale, 1 movement, on hand 0, consumed 1, available 0. | The replay path runs the stock deduction again (it hits the consumed ≤ allocated guard → 409 instead of 200); the receipt is rebuilt on replay (a different `recordedAt`); the duplicate isn't handled as a replay at all (the primary key rejects it → 500). |
| 3 | **Reply lost after commit** (int + e2e) | The fault proxy forwards the request, waits for the API's 201, then destroys the client socket. The till stays *Pending sync*. The DB already holds the sale. The next sync returns a receipt equal to `sales.receipt` read from the DB. Counts stay at 1 and 1. | The till treats a network error as final (*Needs attention*, never retried); the replay path re-applies the deduction or rebuilds the receipt, as in test 2. |
| 4 | **Same ID, different details** (int + e2e) | Repost a synced sale's ID with a different tendered amount → 409 `sale_id_conflict`; every DB count and row is unchanged. In the UI, a pending sale whose ID already exists with different details → *Needs attention*. | The server compares only IDs and returns 200, hiding the altered sale. |
| 5 | **Exhausted allowance** (e2e + int) | After one sale, a second basket → Pay cash parks it; the `sales` table is unchanged. Check stock with available 0 → still parked. Lab adds 1 unit → Check stock grants it → Resume → pay → *Pending sync*. Server: a sale against a fully consumed allocation → 409 `allocation_exhausted`, and `on_hand` is never below 0. | The allowance check is missing (a second sale is queued, then rejected); the deduction is applied twice (`on_hand` −1, blocked by the CHECK → 500). |
| 6 | **Two-tab race** (e2e ×20 + unit ×100) | Two pages in one context, allowance 1, baskets ready. Click Pay cash in both at once → exactly 1 sale, 1 parked basket, allowance 0. Unit test: two Dexie connections on `fake-indexeddb` call `recordSale` concurrently → always 1 success and 1 `NoAllowance`. | The allowance is read in one transaction and written in another, or a `fetch` or `await` outside IndexedDB sits inside the transaction (which auto-commits early), or the check uses React state. |
| 7 | **Server reservation** (int) | `on_hand` 1, TILL-01 holds 1 → TILL-02 gets 409 `insufficient_stock`. With a fresh seed, 5 concurrent allocation requests with different IDs → exactly 1 is 201. Allocation retried with the same ID → 200 with no second reservation. | `available` is checked without `FOR UPDATE` (two grants); allocation isn't idempotent (a lost reply strands a unit). |

**Mutation check.** `mutants/*.patch` holds small patches that each break one rule. Each patch is listed with the tests that must catch it:
- M1, the allowance read and write split across two transactions → test 6;
- M2, the replay check by ID only, with no hash compare → test 4;
- M3, `FOR UPDATE` dropped from allocation → test 7;
- M4, the replay path re-applies the allocation and stock updates → tests 2 and 3;
- M5, the receipt rebuilt on replay instead of returned as stored → tests 2 and 3.

`npm run test:mutants` applies each patch to a temporary worktree and runs only the matching tests. It first checks those tests pass without the patch, and succeeds only if every mutant makes them fail.

The API has no test-only crash hooks; faults come only from the external proxy. So "movement written outside the sale transaction" is a design rule, not a tested mutant: catching it would need a fault injected between commit and the movement insert.

## 7. Decisions

- Ports 5283 / 3330 / 3331 / 55434.
- AUD with integer cents; "Lab Mug" priced at 1200 cents.
- `vite-plugin-pwa` instead of a hand-written service worker.
- Allocation is triggered by the **Check stock** button, including the first one, rather than automatically on load. This keeps the demo deterministic.
- Allocation requests are idempotent on an ID the till generates.
- Receipt numbers are assigned by the till; the server enforces uniqueness per till.
- "Same receipt" means equal in content, `recordedAt` included, not byte-identical.
- One mug per basket in the UI; the server and data model keep `qty`.
- No test-only hooks inside the API.
- *Needs attention* is terminal in v0.1.
- Browser tests control their own server processes.
- The demo video is recorded from both browser sessions into one continuous file, so the restart appears as a cut in a single clip.

## 8. Future work

- Automatic retry while open.
- Allocation expiry and return.
- A resolution workflow for *Needs attention* sales.
- Card payments via a simulated gateway.
- Receipt printing.
- More products, tills and stores.
- Recovering the receipt counter after storage is wiped.
