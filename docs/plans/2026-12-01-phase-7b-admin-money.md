# Phase 7b: Admin panel — dashboard, transactions, float top-up, fees and limits, reconcile

> **For Claude Code:** do the tasks in order. For each task: write the tests first, run them and show they fail, implement, run them and show they pass, then run the checks for every package you touched (server: `npm test`, `npm run lint`, `npm run typecheck`; client: `npx vitest run --maxWorkers=3`, `npm run lint`, `npm run typecheck`, `npm run build`, and `node design/check-tokens.mjs` from the repo root). Run one test process at a time. Stop and let the user review and commit. Don't commit or push. The user runs `db:reset` / `migrate reset` and `db:seed`, not Claude Code.

**Goal:** the money half of the admin panel. An admin sees a dashboard of the platform, searches every transaction, tops up an agent's float (the one place an admin creates e-money), edits fees, limits and the customer balance cap, and runs the ledger reconciliation. Every write is audited.

**Branch:** `feat/admin-money`, from `main` (Phase 7a merged).

**Spec:** `docs/design.md` §6.3–6.4 (fees, limits), §6.7, §8 (money engine, reconciliation), §9, §10, §11, §15 (up to AU), `design/TASTE.md` (Admin panel).

## Decisions taken for this plan (user, 2026-12-01)
- **Float top-up is confirmed with a dialog plus the admin's own PIN** (not hold to send): an `Idempotency-Key`, and the same PIN lockout as everyone (`verifyPinWithLockout`).
- **Fee and limit changes apply immediately** to the next request that reads them, with the old and new values in the audit log. A request already running keeps the values it read.
- **Reconcile is read-only and on demand.** A nightly run is Phase 10.
- **One PR**, 8 tasks.

## Global constraints
- **Everything from Phases 5–7a holds:** money as BigInt poisha / JSON strings, `postTransaction` the only writer of money, every `/admin/*` route behind `requireAuth` → `requireRole('ADMIN')` → the admin limiter → `no-store`, no NID/PIN/token/key in logs or audit metadata, the full NID only on the KYC review, en/bn parity, Kantha tokens, no stitch in the admin panel, 44 px targets.
- **No phone number or NID in a URL.** Searches that may carry a phone go in a POST body, like `POST /admin/users/search` (AU).
- **Every admin write is audited** with its before/after values where something changed. Metadata never holds a PIN, token or NID.
- **Concurrent edits are safe:** a rules edit sends the values it started from and is refused with `409 RULE_CHANGED` if someone changed them meanwhile; nothing is silently overwritten.
- **A fee the user didn't see can't be charged.** Because rules now change at runtime, every money POST carries the fee the client showed on Confirm, and the server refuses a different one (Task 1).

## Review focus
1. An admin changes the Send Money fee while a customer is on Confirm → the customer's POST is refused with `409 FEE_CHANGED` and the new fee, never charged the new fee silently; a **replay** of an already-committed payment still returns its receipt.
2. Two float top-ups with the same `Idempotency-Key` in parallel → one transaction, one replay, one audit row; a different amount with the same key → `409 IDEMPOTENCY_KEY_REUSED`.
3. A wrong admin PIN on a top-up counts toward the admin's own lockout; 3 wrong → locked, no money issued.
4. Two admins edit the same limit row at once → one wins, the other gets `409 RULE_CHANGED`; the audit log shows exactly one change.
5. A rules edit that would break the money engine (commission above the fee, a min above a max, a negative value, a daily max above the monthly) → `400`, nothing written.

---

## Tasks

### Task 1: The fee the customer saw is the fee charged
**⚙️ extra-high** (money).

**Files:** `server/src/modules/transactions/` (schemas, `transfer.service.ts`, the guard), `docs/api.md`, client `features/transfer/TransferFlow.tsx`, `api/transactions.ts`, i18n. Tests: `server/tests/transactions.feeChanged.test.ts`, `TransferFlow.test.tsx`.

- The 4 money POST bodies get a required `expectedFee` (poisha string, `^\d+$`).
- The check runs **inside the guard** (after the idempotency check under the lock), so a replay never hits it: if the fee computed for this request ≠ `expectedFee` → `409 FEE_CHANGED`, `details: { fee, total }` (strings). Nothing is written, and no PIN attempt is counted (the PIN check happens before the guard — check the order and say what it is; a correct PIN must not be counted as a failure).
- Client: send `preview.fee` as `expectedFee`. On `FEE_CHANGED`: stay on Confirm, show the translated message with the new fee and total, refresh the preview so the card shows the new numbers, **keep the Idempotency-Key** (amount and receiver are unchanged), clear the PIN.
- **Tests (server):** matching fee → 201; different fee → 409 with the new numbers, no transaction, no ledger rows; a replay after a fee change → 200 `replayed` with the original receipt; a missing `expectedFee` → 400; the seed rules still pass every existing money test (update only how they build the body).
- **Tests (client):** the POST body carries `expectedFee`; `FEE_CHANGED` → still on Confirm, new total shown, same key on the next hold, PIN cleared; en/bn.

### Task 2: Rules API — fees, limits and the balance cap
**⚙️ extra-high** (it changes what the money engine charges and allows).

**Files:** `server/src/modules/admin/` (`rules.service.ts`, schemas, routes). Tests: `server/tests/admin.rules.test.ts`.

- `GET /admin/rules` → `{ fees: [{ type, flatFee, percentBp, agentCommissionBp, minAmountForFee }], limits: [{ type, minAmount, maxPerTxn, maxCountDay, maxCountMonth, maxAmountDay, maxAmountMonth }], settings: { customerMaxBalance } }` for SEND_MONEY, CASH_IN, CASH_OUT, PAYMENT (not FLOAT_TOPUP). Money as strings, `null` = no limit.
- `PUT /admin/rules/fees/:type`, `PUT /admin/rules/limits/:type`, `PUT /admin/rules/settings/customer-max-balance`. Body: `{ before: <the row as read>, after: <the new row>, reason (5–200) }`.
  - One transaction: lock the row (`FOR UPDATE`), compare it with `before` → `409 RULE_CHANGED` (`details: { current }`) on any difference; validate `after`; write; audit `FEE_RULE_UPDATED` / `LIMIT_RULE_UPDATED` / `SETTING_UPDATED` with `{ type, before, after, reason }`.
  - **Validation (400 `VALIDATION_ERROR` with the field):** all money ≥ 0 as poisha strings; `percentBp` 0–10000; `agentCommissionBp` only on CASH_OUT and ≤ `percentBp`; `flatFee` and `percentBp` not both set; for limits, where both are set: `minAmount ≤ maxPerTxn ≤ maxAmountDay ≤ maxAmountMonth` and `maxCountDay ≤ maxCountMonth`; `customerMaxBalance` > 0. An unchanged `after` → 200 with no write and no audit row.
- **Tests:** non-admin 403; GET shape; each PUT writes and audits before/after; every validation rule → 400 with no write; a stale `before` → 409 with `current`; **two PUTs in parallel from the same `before`** → one 200, one 409, one audit row (prove it with a mutation: remove the lock or the compare and show the test fail, then restore and check the hash); after a fee change, the next preview and POST use the new fee; a running request keeps what it read (write the test that shows the boundary you implement, and describe it).

### Task 3: Agent float top-up API
**⚙️ extra-high** (an admin creates e-money).

**Files:** `server/src/modules/admin/` (`float.service.ts`, routes), reusing `postTransaction`, `verifyPinWithLockout`, `withKeyLock`. Tests: `server/tests/admin.float.test.ts`.

- `POST /admin/agents/:id/float` with header `Idempotency-Key` (UUID) and body `{ amount (poisha string), pin, note? (≤ 50) }`.
  - Order, as in §8.4: body and key → the target is an `ACTIVE` AGENT (`404 USER_NOT_FOUND`, `422 NOT_AN_AGENT`, `409 USER_STATUS_CHANGED`) → amount from ৳1 to `FLOAT_TOPUP_MAX` (a new `system_settings` row, seed ৳10,00,000; editable through Task 2's settings route) → **the admin's PIN** with the shared lockout → `postTransaction` FLOAT_TOPUP: SYSTEM_FLOAT −amount, agent +amount, `initiatedBy` = the admin, `idempotency_key` scoped to the SYSTEM_FLOAT wallet as for every transaction.
  - The guard re-reads the agent's status under the lock.
  - After commit (not on a replay): audit `FLOAT_TOPPED_UP` `{ agentId, trxId, amount }`.
  - `201 { receipt }`, or `200 { receipt, replayed: true }`.
- **Tests:** non-admin 403; happy path: balances, ledger rows, `initiatedBy`, audit, reconcile ok; the same key twice in parallel → one 201, one 200 replay, one audit row; same key, different amount → 409 `IDEMPOTENCY_KEY_REUSED`; a customer or merchant target → 422; a FROZEN agent → 409; amount 0, negative, over the max, more than 2 decimals' worth → 400/422; a wrong PIN → `INVALID_PIN` with attempts left, 3 wrong → the admin is locked (and login says so), no money issued; no PIN, amount or key in any log line.

### Task 4: Dashboard, transactions, reconcile and the audit user filter (APIs)
**⚙️ high.**

**Files:** `server/src/modules/admin/` (`stats.service.ts`, `transactions.service.ts`, routes), reuse `reconcileLedger()`. Tests: `admin.stats`, `admin.transactions`, `admin.reconcile`.

- `GET /admin/stats` → users by role × status, `pendingKyc`, today's (Dhaka day) count and amount per type, today's fees, all-time fees (`SYSTEM_FEES` balance), e-money issued (`−SYSTEM_FLOAT` balance), total agent float (sum of agent balances). Money as strings.
- `POST /admin/transactions/search` with `{ trxId?, phone?, type?, from?, to?, cursor?, limit? }` (a phone matches either side): newest first, keyset cursor, items `{ trxId, type, status, amount, fee, from: party, to: party, initiatedBy: { id, name, role }, createdAt }`, where a party is `{ userId, name, phone, role }` or `{ system: 'FEES' | 'FLOAT' }`.
- `GET /admin/transactions/:trxId` → the same plus every ledger entry (`wallet`, `amount`, `balanceAfter`), the note and the idempotency key's presence (not its value). `404 TRANSACTION_NOT_FOUND`.
- `POST /admin/reconcile` (it runs a check, so not a cached GET; read-only) → the `reconcileLedger()` report: `ok`, each of the 5 checks with pass/fail and its mismatches. Audit `RECONCILE_RUN` `{ ok }`. Per admin, at most 6 a minute (its own limiter).
- Audit log: `GET /admin/audit-logs` already filters by `actorId` and `targetId`; nothing new on the server.
- **Tests:** non-admin 403 on all; stats numbers against a seeded set of transactions, including the Dhaka-midnight edge; search by trxId, by phone on either side, by type and dates, paging; detail entries sum to 0; reconcile ok on a clean DB, and not ok after a test corrupts a cached balance (the test DB only), with the mismatch listed.

### Task 5: Dashboard and reconcile pages
**⚙️ high.**

**Files:** client `pages/admin/Dashboard.tsx`, `Reconcile.tsx`, `AdminLayout` (menu), `routes/`, i18n. Tests next to them.

- **The admin's `/` and the first menu item become the Dashboard.** Menu order: Dashboard, KYC review, Users, Transactions, Float top-up, Fees & limits, Reconcile, Audit log.
- **Dashboard:** number cards (users by role, pending KYC linking to the queue, today's count and volume, today's fees, all-time fees, e-money issued, agent float) and a small per-type table for today. Money in `font-amount`, Bangla digits in bn. No charts unless one adds something a table doesn't.
- **Reconcile:** a "Run check" button, then the 5 checks as rows with pass/fail (icon plus text) and any mismatches listed; the time it ran. Busy state while running.
- **Tests:** the numbers render from the API (en/bn), the KYC card links to the queue, the menu order and `aria-current`, the admin home redirect, reconcile shows pass and fail reports, the button is disabled while running.

### Task 6: Transactions pages and the audit user filter
**⚙️ high.**

**Files:** client `pages/admin/Transactions.tsx`, `TransactionDetail.tsx`, `AuditLog.tsx`, i18n. Tests next to them.

- **Transactions:** search box (TrxID or phone, debounced, sent as a POST body), type chips, Dhaka date range, DataTable/cards, Load more; `gcTime: 0` for the search (phones in results). Each row links to the detail.
- **Transaction detail:** both parties (masked as on the server), amount, fee, initiator, time, note, and the ledger entries table with each balance after; a link to each user's detail.
- **Audit log:** a "User" filter that picks a user through the existing users search (a small combobox), then filters by that user as actor or target. This closes the 7a carry-over.
- **Tests:** the search sends a POST with the phone in the body, never in the URL; filters and paging; the detail shows the entries summing to zero; the audit user filter sends `targetId`/`actorId`; en/bn.

### Task 7: Float top-up and the rules editor pages
**⚙️ extra-high** (creating money and changing what everyone pays).

**Files:** client `pages/admin/FloatTopUp.tsx`, `Rules.tsx`, `api/admin.ts`, i18n. Tests next to them.

- **Float top-up:** pick an agent (the users search filtered to ACTIVE agents), see the agent's current balance, enter the amount (taka → `takaToPoisha`), an optional note, then **Top up** → a `ConfirmDialog` naming the agent and the amount, with the admin's **PIN** (the 5-box `PinInput`). The Idempotency-Key is made when the dialog opens and kept across a retry; a new amount or agent gets a new key; nothing can be edited while it's sending, and leaving is blocked (`useBlocker`, as in TransferFlow). The PIN is never a mutation variable (`gcTime: 0`, read from a ref). Success → a receipt with the TrxID and the agent's new balance. INVALID_PIN → attempts left, PIN cleared, key kept.
- **Fees & limits:** one card per type with its fee and limit fields (money in taka, converted with `takaToPoisha`; empty = no limit), plus the customer balance cap and the float top-up max. **Save** on a card opens a `ConfirmDialog` that lists each change as before → after and needs a reason. Sends `before` (as loaded) and `after`. `409 RULE_CHANGED` → a toast, and the card reloads with the current values (the typed values are shown beside them so nothing is lost silently). Field errors from the server show on the field.
- **Tests:** top-up: the dialog names the agent and amount; the POST carries the key header and PIN in the body; the same key on a retry after a network error, a new key after changing the amount; INVALID_PIN; Back blocked while sending; the PIN not in the mutation cache. Rules: the diff in the dialog; the body has `before`/`after`/`reason`; 409 reloads and keeps the typed values visible; a 400 marks the field; en/bn.

### Task 8: Design loop, docs and the PR
**⚙️ high.**

- `/design-loop` on every new page and dialog in en and bn at 1280×800, 1024×768, 390×844 and 360×800, with the Phase 7a checks. Seed users only in screenshots. Stub every write in the browser (top-up, rules, reconcile is read-only but writes an audit row: run it at most once).
- Docs: design.md §6.3/§6.4 (editable rules, the float max), §6.7 (7b built), §8.4 (the `FEE_CHANGED` guard step), §9, §10, §11 (the 8-item menu), §14 ("Phase 7 done"), §15 decisions after AU. `docs/api.md` for every new endpoint and error code (`FEE_CHANGED`, `RULE_CHANGED`, `NOT_AN_AGENT`).
- Full checks, then the user's hand test on the laptop and the S24, then a fresh review, then the PR.

**Done when:** an admin can top up Demo Agent, change the Send Money fee and see a customer on Confirm get `FEE_CHANGED` and then pay the new fee, edit a limit, run reconcile (ok), and find all of it in the transactions and the audit log, in both languages, on a laptop and a phone; all tests pass; the PR is reviewed and merged.

## Later
- Phase 8: cap vitest workers in `client/vitest.config.ts` (the laptop has 7.1 GB RAM).
- Phase 9/10: CORP for split-domain images; a nightly reconcile and demo re-seed.
