# Phase 8: Tests and CI

> **For Claude Code:** do the tasks in order. For each task: write the tests (or the failing check) first where behaviour changes, show it failing, implement, show it passing, then run the checks for every package you touched (server: `npm test`, `npm run lint`, `npm run typecheck`; client: `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`; root: `node design/check-tokens.mjs`; e2e: `npm test` in `e2e/` once it exists). Run one test process at a time. Stop and let the user review and commit. Don't commit or push. Never touch the user's dev database (`pocketpay`); tests use `pocketpay_test`, end-to-end tests their own `pocketpay_e2e`. Reports go to `~/Documents/Project/Claude outputs/`, outside the repo.

**Goal:** every push and pull request is checked automatically: lint, typecheck, unit and integration tests with a real Postgres, coverage minimums on the code that handles money and identity, and end-to-end browser tests of the main flows against a real server. The user's end-of-project review then starts from a green, tested build.

**Branch:** `chore/ci`, from `main` (Phase 7b merged).

**Spec:** `docs/design.md` §12 (testing, CI), §13 (git workflow), §14 (Phase 8: "coverage of the critical paths; GitHub Actions green on PRs").

## Global constraints
- **No real secrets anywhere in CI.** CI uses throwaway values set in the workflow (a generated `FILE_URL_SECRET`, test JWT secrets). Nothing from `server/.env` is read or copied.
- **Rate limits stay on in dev and production.** Any switch that loosens them for end-to-end tests is validated by `config/env.ts` and refused when `NODE_ENV=production`.
- **The end-to-end database is disposable and separate:** a script may create, drop and seed only a database whose name ends in `_e2e`; it refuses any other name.
- **Tests stay honest:** no test is deleted, skipped or weakened to make CI green. A flaky test is fixed at its cause (or quarantined with an issue note only if the cause is outside our code, and listed).
- **Packages:** `@vitest/coverage-v8` and `@playwright/test` only, both verified as the official packages before installing (dependency-vetting). Nothing else without asking.
- **The laptop has 7.1 GB RAM:** local client runs cap their workers; CI runners (4 vCPU, 16 GB) may use the default.

## Review focus
1. A CI run against a **fresh** database: migrations from zero, `prisma generate`, then every server test — no dependence on the user's local state or files.
2. A test that passes alone but fails in the full suite (shared state, timing) — the flake job must be able to surface it.
3. The e2e server's loosened limits can't be switched on in production (env validation test).
4. The e2e DB script refuses `pocketpay` and `pocketpay_test`.
5. A coverage minimum that silently stops applying (wrong include path) — the threshold must fail when coverage of the critical files drops.

---

## Tasks

### Task 1: Local test hygiene
**⚙️ high.**
- `client/vitest.config.ts`: cap workers locally (`maxWorkers: 3` unless `process.env.CI`), so plain `npm test` passes on the laptop. Prove it: a full `npm test` run, no flag.
- Check the server's vitest config (pool, file parallelism against one DB) and document why it is set as it is.
- A root `scripts/check-all.sh` that runs every check in order (server, client, tokens; e2e later), one at a time, stopping at the first failure, printing a summary. Make it executable.
- Look for the intermittent server failure seen once in 7a: run the server suite 5 times in a row; report every failure with its full output. Don't fix here unless the cause is obvious and in a test; Task 6 is for that.

### Task 2: GitHub Actions CI
**⚙️ high.**
- `.github/workflows/ci.yml` (create, or extend if it exists — say which), on `push` to any branch and `pull_request` to `main`, with concurrency that cancels superseded runs.
- **server job:** Node from the repo's own version source (`.nvmrc`/`engines`; add one if missing and say so); `npm ci`; a `postgres:16` service with the same user/DB names the tests expect (read them from the test setup, and the `docker/postgres/init` scripts); `prisma generate`; `prisma migrate deploy` on the test DB; lint, typecheck, `npm test`.
- **client job:** `npm ci`, lint, typecheck, `npm test`, `npm run build`.
- **tokens job** (or a step): `node design/check-tokens.mjs`.
- npm caching per package lock. Every job fails on the first failing step.
- Prove it locally as far as possible (`act` is not required): run the exact commands the jobs run in a clean checkout of the branch in a temp folder (`git worktree` or `git clone` of the local repo), against a fresh `pocketpay_test` the steps migrate themselves. Report what can only be proven on GitHub.
- README: a CI badge at the top.

### Task 3: Coverage with minimums on the critical code
**⚙️ high.**
- `@vitest/coverage-v8` in server and client; `npm run test:coverage` in each.
- **Measure first,** then set per-file or per-folder thresholds a little **below today's numbers** (never above what's real), for:
  - server: `modules/ledger`, `modules/transactions`, `modules/auth` (PIN, lockout, sessions), `modules/kyc`, `modules/admin` (rules, float, kyc, users), `lib/storage/local.ts` + `modules/files`, `lib/httpLogger.ts`;
  - client: `lib/money.ts`, `lib/uuid.ts`, `lib/dates.ts`, `features/transfer/`, `pages/admin/FloatTopUp.tsx`, `pages/admin/Rules.tsx`, `api/client.ts`.
- Prove a threshold works: temporarily delete one test file covering the ledger, show `test:coverage` fail, restore.
- CI runs coverage (replacing the plain test step) and uploads the HTML report as an artifact; the job summary shows the table.
- Report the numbers per area; list the least-covered critical files with what's uncovered (no new tests required here unless a critical branch is uncovered and cheap to test — then add it, test first).

### Task 4: End-to-end infrastructure
**⚙️ extra-high** (touches env validation and rate limits).
- A new `e2e/` package (own `package.json`, `@playwright/test`, Chromium only), like `client/` and `server/`.
- `e2e/scripts/db.ts` (or `.sh`): drop/create **`pocketpay_e2e`** only (refuses any name not ending in `_e2e` — tested), `prisma migrate deploy`, then the seed.
- The server under e2e: started by Playwright's `webServer` with an explicit e2e config: the e2e `DATABASE_URL`, `STORAGE_DRIVER=local` into a temp uploads dir, a throwaway `FILE_URL_SECRET`, and a **validated** switch (e.g. `E2E_RELAXED_LIMITS=true`) that raises the login/OTP limits so the suite's many logins pass. `config/env.ts` refuses that switch when `NODE_ENV=production` — test that in the server suite (test first).
- The client under e2e: Vite with the API proxy, as in dev.
- Two Playwright projects: **phone** (390×844, touch) and **desktop** (1280×800).
- Helpers: log in as a demo account (through the UI once, then reuse storage state per role), `holdToSend(page)` (pointer down, wait past `HOLD_MS`, up), an API client for setup and checks (admin token), and `afterAll` → `POST /admin/reconcile` must be `ok`.
- One smoke spec: the login page loads in both projects and a demo customer reaches Home. Show it failing first (no app running / wrong URL), then passing.
- `npm test` in `e2e/` does: reset the e2e DB → run Playwright. Document how to run it locally in `e2e/README.md`.

### Task 5: End-to-end specs
**⚙️ high.** Each spec independent (its own data, or reset between files), stable selectors (roles and labels, never CSS classes), both projects unless noted.
1. **Send money:** Karim → Rahim ৳500: keypad, Confirm (fee ৳5), PIN, hold to send; a short tap sends nothing; Sent screen; balances move by exactly the receipt's amounts (checked through the API).
2. **FEE_CHANGED:** customer on Confirm; the admin API changes the Send Money fee; hold → refused with the new fee and total; hold again → paid at the new fee; restore the fee.
3. **Agent cash in** to a customer.
4. **KYC:** admin approves Jamal; Nusrat resubmits 3 images (generated test images), admin rejects with a reason, she sees it, resubmits, admin approves, she can send money.
5. **Float top-up:** wrong PIN → attempts left; right PIN → receipt; dashboard e-money issued up by the amount; the transaction detail sums to ৳0.
6. **Freeze:** admin freezes Karim; his money action fails; unfreeze; it works.
7. **Rules:** admin edits a limit; an invalid edit shows the field error; a stale `before` (second tab/page) shows the conflict.
8. **Language:** switch to বাংলা on Home and Confirm; Bangla digits; no horizontal overflow at 360 wide (phone project at 360×800 for this spec).
- `afterAll` in every file (or a global teardown): reconcile is `ok`.
- Run the whole suite 3 times in a row locally; it must pass all 3.

### Task 6: E2E in CI, and the flake hunt
**⚙️ high** (raise to extra-high in the session if a real flake needs debugging).
- CI job **e2e**: Postgres service, install Playwright's Chromium with deps, run `e2e/` `npm test`; on failure upload the Playwright report, traces and screenshots as artifacts.
- A second workflow `flake-hunt.yml`, **manual trigger only** (`workflow_dispatch` with a `runs` input, default 10): runs the server suite and the e2e suite N times each, continuing past failures, and writes a summary of which tests failed in which runs.
- Run the flake hunt's logic locally where practical (5 server runs, 3 e2e runs). Any test that fails intermittently: find the cause, fix it (test first where possible), and list it. The 7a intermittent server failure is the first suspect.

### Task 7: Docs and the PR
**⚙️ high.**
- design.md §12 (CI jobs, coverage minimums and their numbers, e2e setup and specs, the flake hunt), §14 (Phase 8 done), §15 decisions (next letters after BD): worker cap; coverage thresholds set below measured; e2e DB name guard; relaxed limits validated off in production; Chromium-only e2e; flake-hunt as manual workflow.
- README: the badge, "Running the tests" (server, client, e2e, `scripts/check-all.sh`).
- **For the user (in the report):** how to turn on branch protection for `main` on GitHub (require the CI checks to pass before merging), step by step — the user does this in GitHub settings.
- Full checks via `scripts/check-all.sh`, then the PR (the user opens it), and its CI run must be green.

**Done when:** the PR's CI run is green with all jobs (server, client, tokens, coverage, e2e); coverage minimums are enforced; the e2e suite covers the 8 flows on phone and desktop; the flake hunt has been run at least once on GitHub; branch protection is on.
