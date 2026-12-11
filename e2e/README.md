# PocketPay end-to-end tests

Playwright, Chromium only, against a real API and the real client. Design: `docs/design.md` §12.

## Run it locally

Needs: the Docker Postgres up (`docker compose up -d` at the repo root), and `npm ci` done in
`server/` and `client/` (the suite starts both, and borrows the server's `tsc`, `pg` and `tsx` and
the client's `oxlint`).

```sh
cd e2e
npm ci
npx playwright install chromium   # once; the browser goes to ~/.cache/ms-playwright
npm test                          # reset the e2e database, then run every spec in both projects
```

Other commands:

| Command | What it does |
| --- | --- |
| `npm run db:reset` | only the reset (drop, create, migrate, seed) |
| `npx playwright test tests/smoke.spec.ts --project=phone` | one file, one project (after a reset) |
| `npx playwright test --headed` / `--ui` | watch it |
| `npm run test:unit` | the unit tests of the database-name guard and the failure-artifact filter (no database needed) |
| `npm run lint`, `npm run typecheck` | |

`scripts/check-all.sh` at the repo root runs all of these, last.

Projects: `phone` (390×844, touch) and `desktop` (1280×800). One worker, locally and on CI: the specs
share one database and change shared state in turn (see "Writing a spec"). A failed test keeps its trace in `test-results/`
(`npx playwright show-trace <file>`).

## What it touches

- **The database `pocketpay_e2e`** on the Docker Postgres (port 5433). `scripts/db.ts` drops and
  re-creates it on every `npm test`, through the `postgres` maintenance database, then runs
  `prisma migrate deploy` and the seed. `E2E_DATABASE_URL` points it elsewhere; the name must still
  end in `_e2e`.
- **Ports 4100** (the API) and **5273** (Vite). Both must be free: the run never reuses a server
  that is already up.
- **`e2e/.run/`**: the API's and the seed's working directory, so their `uploads/` (seeded KYC
  images, uploads made by the tests) are there. Emptied on every reset.
- `e2e/.run/`, `e2e/test-results/` and `e2e/playwright-report/` are git-ignored.

## What it never touches

- **The dev database `pocketpay` or the test database `pocketpay_test`:** `scripts/e2eDatabase.ts`
  refuses any name that doesn't end in `_e2e`, and any URL that isn't a plain `postgres://` one
  (tested in `scripts/e2eDatabase.test.ts`); the script never runs `prisma migrate reset`.
- **`server/.env`:** the API, the migrations and the seed get an environment built in `config.ts`
  (only `PATH` and `HOME` come from your shell), with throwaway secrets made per run, and
  `DOTENV_PATH` pointing at a file that doesn't exist.
- **`server/uploads/`.**
- **The dev servers on 4000 and 5173:** they can keep running beside the suite.
- **A public artifact with a secret in it.** On CI, when the job fails, only the HTML report's
  `index.html` (the PIN and phone numbers scrubbed from its step titles) and its screenshots are
  uploaded, by `scripts/failureArtifact.ts`, which refuses the lot if any file still holds the PIN,
  a phone number, a JWT or the `pp_rt` cookie. The job log is public too: never print or `expect()`
  a response body that holds a token. Traces, `error-context.md` and the storage-state files never leave the runner
  (docs/design.md §12). For a trace, re-run the failing spec locally.

## Writing a spec

```ts
import { expect, test } from '../fixtures.ts'
import { adminApi, holdToSend } from '../helpers.ts'

test.use({ as: 'rahim' }) // logged in as a seeded demo account: admin, rahim, karim, agent, store, jamal, nusrat

test('…', async ({ page }) => {
  await page.goto('/send-money')
  // …
  await holdToSend(page) // presses the hold button past the app's HOLD_MS
})
```

- `as` logs in through the login form for **each test** and saves that test's own storage state. Don't
  share one state file between tests: the refresh cookie rotates on every page load, and presenting an
  old one ends the session (design §10).
- `adminApi()` is the API as the demo admin, for setup and checks (`await api.post('admin/reconcile')`).
  Dispose it when done.
- After every run, the global teardown checks that the ledger reconciles. A run that breaks it fails.
- **A spec passes alone and in any order.** Check both: `npm test -- --grep <file name>` and
  `npm test -- --shuffle`. So:
  - check money as balance **deltas** (`balanceOf(account)`, the account's own `GET /me`), never as
    absolute numbers: other specs move money in the same database;
  - restore anything shared that you change (a fee, a limit, a freeze) after each test with
    `keepRule(path)` / `keepUnfrozen(account)` at the top of the file. They are `afterEach` hooks:
    Playwright still runs those when a test times out, but not a `finally` in the test body.
  - a spec that uses up seed state says so and runs once per run (`kyc.spec.ts`: Jamal and Nusrat).
- Selectors: roles, labels and accessible names. No CSS classes or test ids.
- No `waitForTimeout`: wait on what the user sees. `holdToSend` is the one exception (a real hold).
- A second person (the admin while a customer pays): `pageAs(browser, baseURL, 'admin')`.
- Mind the admin's rate limit (raised to 1000 a minute under e2e, shared with the admin pages): read
  balances with `balanceOf`, not through the admin.
- The API runs with `E2E_RELAXED_LIMITS=true`: login and OTP allow 1000 per 15 minutes, and the admin
  routes 1000 a minute. Every other rate limit is the real one.
