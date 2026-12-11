# PocketPay

[![CI](https://github.com/al-kuresh/PocketPay/actions/workflows/ci.yml/badge.svg)](https://github.com/al-kuresh/PocketPay/actions/workflows/ci.yml)

A mobile-first digital wallet (bKash-style) built as a full-stack, production-grade project.

> 🚧 Work in progress — **Phase 8 (tests and CI) complete**: the mobile web app for customers, agents and merchants, in English and Bangla, with an orange-and-white look and a hand-stitched Kantha detail. Log in (or tap a demo account), register with OTP, NID and photos, see your balance, send money, cash in, cash out and pay a merchant (enter the amount on the keypad → check it on one Confirm screen with your PIN → hold to send → Money sent), browse history and receipts, and change your PIN, photo and language. An admin can review KYC (the full NID next to the 3 images through 5-minute signed links), approve or reject with a reason, search users, freeze or unfreeze them and clear a PIN lock, see a dashboard, search every transaction, top up an agent's float with their PIN, edit fees, limits and the balance cap, and run the ledger check, with every action in the audit log; a rejected user can resubmit. Every push runs the tests on GitHub Actions, browser tests included. Next up: Phase 9 (Docker and production config).

## Features (planned for v1)
- Registration with phone, OTP, 10-digit NID, and NID/selfie photo upload
- Send Money, Cash In, Cash Out, Payment, with fees and limits modelled on bKash
- Double-entry ledger, row locking and idempotency keys, so money is never lost or duplicated
- Customer, Agent, Merchant and Admin roles, plus an admin panel with KYC review
- A phone-first web app in English and Bangla (with Bangla digits)

## Screenshots
_Coming in Phase 11._

## Tech stack
**Frontend:** React · Vite · TypeScript · Tailwind CSS · React Router · TanStack Query · Zustand · i18next (English + Bangla)
**Backend:** Node.js · Express · TypeScript · Zod
**Database:** PostgreSQL · Prisma
**Tooling:** Docker · GitHub Actions · Vitest · Playwright · ESLint · Prettier

## Documentation
- [Design document](docs/design.md)
- [API reference](docs/api.md)
- [Phase 2 plan](docs/plans/2026-11-23-phase-2-repo-setup.md)
- [Phase 3 plan](docs/plans/2026-11-24-phase-3-auth-registration.md)
- [Phase 4 plan](docs/plans/2026-11-24-phase-4-wallet-ledger.md)
- [Phase 5 plan](docs/plans/2026-11-24-phase-5-money-flows.md)
- [Phase 6 plan](docs/plans/2026-11-25-phase-6-frontend.md)
- [ER diagram](docs/diagrams/erd.md)

## Run locally
### Prerequisites
- [Node.js](https://nodejs.org/) 26, the version in `.nvmrc` that CI uses (install via [nvm](https://github.com/nvm-sh/nvm): `nvm install`)
- [Git](https://git-scm.com/)
- [Docker Engine](https://docs.docker.com/engine/install/) + the [Compose plugin](https://docs.docker.com/compose/install/linux/)

### Steps
1. Clone the repo:
   ```bash
   git clone git@github.com:al-kuresh/PocketPay.git && cd PocketPay
   ```
2. Start Postgres (published on `localhost:5433`):
   ```bash
   docker compose up -d
   ```
3. Create the test database (once; a brand-new Docker volume creates it automatically):
   ```bash
   docker compose exec db createdb -U pocketpay pocketpay_test
   ```
4. Configure the API, set a real `JWT_SECRET`, and apply the database migrations:
   ```bash
   cd server && cp .env.example .env
   # replace the JWT_SECRET placeholder in .env with the output of:
   openssl rand -base64 48
   npm ci && npm run db:deploy
   ```
   Then load the system wallets, fee and limit rules and the [demo accounts](#demo-accounts):
   ```bash
   npm run db:seed
   ```
5. Start the API (on `http://localhost:4000`):
   ```bash
   npm run dev
   ```
6. In a second terminal, start the web app (on `http://localhost:5173`):
   ```bash
   cd client && npm ci && npm run dev
   ```
7. Open <http://localhost:5173>. You should see the login page; tap a **Try the demo** button
   (for example **Customer (Rahim)**) to log in to a [demo account](#demo-accounts).

### Running the tests
Every push and pull request runs the same checks on GitHub Actions (the badge above): the
**server**, **client**, **tokens** and **e2e** jobs. Locally, start Postgres first
(`docker compose up -d`, step 2 above); the test database `pocketpay_test` is created by step 3.
The tests never connect to your dev database `pocketpay`, and the e2e suite never reads `server/.env`.

**Server** (API unit and integration tests against `pocketpay_test`, one file at a time):
```bash
cd server
npm test                # the suite
npm run test:coverage   # the suite plus the coverage minimums on the money and identity code
```

**Client** (Vitest + Testing Library + MSW, no database; at most 3 workers locally):
```bash
cd client
npm test
npm run test:coverage
```

**End-to-end** (Playwright, Chromium, phone and desktop sizes). It needs:
- the Docker Postgres up. The suite creates and resets its own database, `pocketpay_e2e`, and refuses
  any name that doesn't end in `_e2e`;
- `npm ci` done in `server/` and `client/`, because the suite starts both (API on 4100, web app on
  5273, so your dev servers on 4000 and 5173 can keep running);
- Chromium, installed once.

```bash
cd e2e
npm ci
npx playwright install chromium   # once; on a fresh Linux machine: npx playwright install --with-deps chromium
npm test                          # reset pocketpay_e2e, then run every spec
```
More (one spec, watching it run, how to write one) in [e2e/README.md](e2e/README.md).

**Everything, in order:** `scripts/check-all.sh` from the repo root runs every check one at a time
(server and client tests with coverage, lint, typecheck, build, design tokens, and last the e2e
suite), stops at the first failure and prints a summary. It takes about 6 minutes. Run it before
you push.

**Hunt for flaky tests.** On GitHub: **Actions → Flake hunt → Run workflow**, choose the branch and
how many runs (1 to 20, default 10), then **Run workflow**. It runs the server suite and the e2e
suite that many times each, carrying on past failures. When it ends, open the run: its summary
page has one table per suite listing every test that failed and in which runs. A red job means at
least one failure. GitHub offers **Run workflow** only for a workflow that is on the default branch,
so the flake hunt can be started once it is merged into `main`; after that, any branch can be picked.

What the tests cover, the coverage minimums and how CI keeps secrets out of its artifacts:
[design.md §12](docs/design.md#12-testing-ci-and-deployment).

### Use it on a phone
The app is designed for a phone. To try it on yours (on the same Wi-Fi as the computer):
1. Start the API as above (step 5).
2. In `client/`, run `npm run dev:phone` instead of `npm run dev`. Vite prints a **Network** URL
   such as `http://192.168.0.12:5173`.
3. Open that URL on the phone in **Samsung Internet** (or Firefox). Chrome's "always use secure
   connections" setting blocks plain-HTTP LAN addresses.

The API needs no extra setup: the dev server forwards `/api` and `/uploads` to it, so the phone
sees a single origin and the login cookie works.

### Try the auth flow with curl
With the API running (step 5). Uses fake data; never upload a real NID. Any three JPEG photos
work (the server only checks they are real images). Full reference: [docs/api.md](docs/api.md).

```bash
API=http://localhost:4000/api/v1

# 1. Request an OTP (in dev the code comes back as devOtp; no SMS is sent)
curl -s -X POST $API/auth/register/request-otp \
  -H 'Content-Type: application/json' -d '{"phone":"01700000000"}'

# 2. Verify it (use the devOtp from step 1) and keep the registration token
REG_TOKEN=$(curl -s -X POST $API/auth/register/verify-otp \
  -H 'Content-Type: application/json' -d '{"phone":"01700000000","code":"<devOtp>"}' \
  | sed -E 's/.*"registrationToken":"([^"]+)".*/\1/')

# 3. Complete registration with 3 photos; the refresh cookie goes into cookies.txt
curl -s -X POST $API/auth/register/complete -H "Authorization: Bearer $REG_TOKEN" \
  -F name="Test User" -F dateOfBirth=1995-06-15 -F nidNumber=1234567890 \
  -F role=CUSTOMER -F pin=48213 -F confirmPin=48213 \
  -F nidFront=@front.jpg -F nidBack=@back.jpg -F selfie=@selfie.jpg \
  -c cookies.txt
# → copy "accessToken" from the response

# 4. Who am I?
curl -s $API/me -H "Authorization: Bearer <accessToken>"

# 5. Refresh (rotates the cookie) and log out
curl -s -X POST $API/auth/refresh -b cookies.txt -c cookies.txt
curl -s -X POST $API/auth/logout -b cookies.txt -c cookies.txt -o /dev/null -w '%{http_code}\n'
```

Uploaded images land in `server/uploads/` (git-ignored). Users can't be deleted (their
documents and audit history must stay), so to run the flow again use another phone and NID,
e.g. `01700000001` / `1234567891`.

### Try it with curl: send money
With the API running and the database seeded (the [demo accounts](#demo-accounts) below).
Money is poisha as a string: `"50000"` is ৳500.00.

```bash
API=http://localhost:4000/api/v1

# 1. Log in as Rahim and keep the access token
TOKEN=$(curl -s -X POST $API/auth/login -H 'Content-Type: application/json' \
  -d '{"phone":"01800000002","pin":"48213"}' \
  | sed -E 's/.*"accessToken":"([^"]+)".*/\1/')

# 2. Who is 01800000003? → { "name": "Karim H***", "role": "CUSTOMER" }
curl -s "$API/wallets/lookup?phone=01800000003" -H "Authorization: Bearer $TOKEN"

# 3. Preview ৳500: fee "500" (৳5), total "50500"
curl -s -X POST $API/transactions/preview -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"type":"SEND_MONEY","receiverPhone":"01800000003","amount":"50000"}'

# 4. Send it. One new Idempotency-Key per transaction → 201 with the receipt
KEY=$(node -p 'crypto.randomUUID()')
curl -s -X POST $API/transactions/send-money -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -H "Idempotency-Key: $KEY" \
  -d '{"receiverPhone":"01800000003","amount":"50000","pin":"48213"}' \
  -w '\nHTTP %{http_code}\n'

# 5. The same request with the same key (a retry) → 200, "replayed": true, money moved once
curl -s -X POST $API/transactions/send-money -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -H "Idempotency-Key: $KEY" \
  -d '{"receiverPhone":"01800000003","amount":"50000","pin":"48213"}' \
  -w '\nHTTP %{http_code}\n'

# 6. History, newest first
curl -s "$API/transactions?limit=5" -H "Authorization: Bearer $TOKEN"
```

Then `npm run ledger:check` (in `server/`) proves the ledger still balances.

### Demo accounts
Created by `npm run db:seed`. All use the PIN **`48213`** and are already `ACTIVE`. The phones and
NIDs are fake.

| Phone | Name | Role | Starting balance |
|---|---|---|---|
| `01800000001` | Demo Admin | ADMIN | no wallet |
| `01800000002` | Rahim Uddin | CUSTOMER | ৳10,000 |
| `01800000003` | Karim Hasan | CUSTOMER | ৳5,000 |
| `01800000004` | Demo Agent | AGENT | ৳85,000 |
| `01800000005` | Demo Store | MERCHANT | ৳0 |

The balances are real ledger history, not edited numbers: the admin tops up the agent's float
by ৳1,00,000, and the agent cashes in ৳10,000 to Rahim and ৳5,000 to Karim.

### Seed and reset
- `npm run db:seed` is safe to run again: it only creates what's missing, and the demo money uses
  fixed idempotency keys, so a second run replays it instead of paying twice. It refuses to run
  with `NODE_ENV=production`, and against any database host except `localhost`, `127.0.0.1` or
  `[::1]` (the demo PIN is public). To seed another host on purpose, list it in
  `DEMO_SEED_ALLOWED_HOSTS` (see `server/.env.example`).
- To start over with an empty database: `npm run db:reset` (it asks for confirmation and
  **deletes all data**), then `npm run db:seed`, because Prisma 7's reset no longer seeds on its
  own. **Run the reset yourself**: Prisma refuses `migrate reset` when an AI agent runs it.

### Useful commands
| Where | Command | What it does |
|---|---|---|
| `server/` | `npm test` | Run the API tests (Vitest) |
| `server/` | `npm run test:coverage` | The same, with the coverage minimums |
| `server/` | `npm run lint` | Lint with ESLint |
| `server/` | `npm run typecheck` | Type-check with `tsc` |
| `server/` | `npm run db:seed` | Create system wallets, rules and demo accounts (safe to re-run) |
| `server/` | `npm run ledger:check` | Prove the ledger balances (exit code 1 if it doesn't) |
| `client/` | `npm run dev` | Start the web app on `http://localhost:5173` |
| `client/` | `npm run dev:phone` | The same, also reachable from a phone on your Wi-Fi |
| `client/` | `npm test` | Run the client tests (Vitest + Testing Library + MSW) |
| `client/` | `npm run test:coverage` | The same, with the coverage minimums |
| `client/` | `npm run typecheck` | Type-check with `tsc` |
| `client/` | `npm run build` | Type-check and build for production |
| `client/` | `npm run lint` | Lint with oxlint |
| `e2e/` | `npm test` | Reset `pocketpay_e2e` and run the browser tests |
| repo root | `scripts/check-all.sh` | Every check, in order, stopping at the first failure |
| repo root | `node design/check-tokens.mjs` | Find any colour, size or spacing that isn't a design token |
| repo root | `docker compose down` | Stop the database (data is kept) |
| repo root | `docker compose down -v` | Stop the database **and delete its data** |
