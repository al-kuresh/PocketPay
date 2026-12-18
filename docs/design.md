# PocketPay — Design Document

> A bKash-style mobile wallet, built as a full-stack, production-grade portfolio project.
> Status: **v2 — Approved 2026-11-23** · Last updated: 2026-11-23
> v2 changes: NID at registration, image uploads, orange & white palette, fees and limits modelled on bKash.

---

## 1. Why this project exists

PocketPay is a portfolio project for getting a **junior software engineer / trainee / intern role in Bangladesh**.
It should show a recruiter or interviewer three things:

1. **Full-stack skill.** A React frontend, a Node/Express API and a PostgreSQL database, all deployed with a live link.
2. **Engineering maturity.** Clean structure, validation, tests, CI, Docker, environment config and a good README.
3. **Correct handling of money.** That's the part most student "bKash clones" get wrong, and the part fintech interviewers ask about.

It's also a learning project. Every file is added one at a time with an explanation of what it does and why it exists.

### What success looks like
- A live URL where a visitor can log in with demo accounts and send money, cash in, cash out and pay a merchant.
- An admin panel that shows users, transactions, KYC and system balances.
- A GitHub repo with a clear README, an architecture diagram, an ER diagram, passing CI and a clean commit/PR history.
- The developer can explain every design decision in an interview.

---

## 2. Goals, non-goals and anti-goals

### Goals
- A mobile-first web app that looks and feels like a phone wallet app in the browser.
- Four roles: **Customer, Agent, Merchant, Admin**.
- Core money flows: **Send Money, Cash In, Cash Out, Payment**, plus an admin **agent float top-up**.
- Transaction history, receipts, fees and limits.
- Money is never created or lost by a bug or by two requests arriving at once.
- Deployed to the internet with a demo dataset.

### Non-goals (v1)
- Real money, real banks or a real SMS gateway.
- Real NID verification against the government Election Commission database. v1 checks the format, checks the number is unique, and has an admin review the uploaded images.
- A native Android/iOS app (React Native is a possible v2).
- Mobile recharge, Add Money from a bank, QR payments, bill pay, Priyo Agent discount, savings or loans (v2 candidates).
- Multiple currencies (BDT only).

### Anti-goals (these would make it a failure even if it "works")
- A balance column updated directly with no record of why it changed.
- Money stored as floating-point numbers (`0.1 + 0.2 ≠ 0.3`).
- Secrets (`.env`, DB passwords, JWT keys) committed to GitHub.
- A UI that only looks right on a desktop.
- Copying bKash's name, logo or brand colours. PocketPay has its own orange & white brand.
- Real personal data in the demo. Seed data is fake: fake names, fake phone numbers, fake NID numbers and placeholder images. The live demo shows a warning: "Do not upload a real NID".

---

## 3. Constraints

| Constraint | Effect on the design |
|---|---|
| Solo developer, learning while building | Simple structure that's easy to follow; no microservices. |
| Zorin OS (Ubuntu-based Linux), VS Code + Claude Code | Postgres runs in Docker Engine + the Compose plugin, published on host port 5433 so it can't clash with an apt-installed PostgreSQL. `.gitattributes` still forces LF, so Windows contributors can't introduce CRLF. |
| Free hosting | Must run on free tiers (see §12). Cold starts are acceptable. |
| Recruiters spend about 2 minutes | Demo login buttons on the login page; a README with screenshots and a GIF. |
| BD market | TypeScript + React + Node + SQL, the keywords that show up most in BD job posts. |

---

## 4. Approaches considered

| Option | Stack | Trade-off | Decision |
|---|---|---|---|
| **A** | React + Vite + TS · Node + Express + TS · PostgreSQL + Prisma | Strong JS-market fit, and Postgres handles money transactions safely. Express needs our own structure. | ✅ **Chosen** |
| B | MERN (MongoDB) | Most keyword matches, but a weaker fit for money (multi-document transactions, no strict schema). | ❌ Saved for the next project (Research Paper & Project Management System) |
| C | Django REST + React | Already on the CV, so the fastest to build, but it adds no new skill. | ❌ |

**Frontend form:** a mobile-first responsive web app, chosen over React Native. Reason: one codebase, the admin panel lives in the same app, and recruiters can open a link without installing anything. React Native stays a v2 option.

---

## 5. Users and roles

| Role | How the account is created | What they can do |
|---|---|---|
| **Customer** | Self-registers: phone + OTP, NID + photos, PIN | Send Money, Cash Out (at an agent), Payment (to a merchant), view history |
| **Agent** | Same registration, picks "Agent" | Cash In to customers, receive Cash Outs, earn commission, view history |
| **Merchant** | Same registration, picks "Merchant" (+ shop name) | Receive Payments, view history |
| **Admin** | Created only by the seed script (never through the API) | Review KYC (NID + photos), approve or freeze users, top up agent float, edit fees and limits, view all transactions, run reconciliation |

Account status: `PENDING_KYC → ACTIVE ⇄ FROZEN`, plus `REJECTED`.
- A new account can log in and see its dashboard, but it **can't move money until an admin approves its KYC**.
- Only `ACTIVE` accounts can move money.
- For the live demo, a `KYC_AUTO_APPROVE=true` setting lets a recruiter who registers a new customer account start using it immediately. Agents and merchants always need manual approval. The seeded demo accounts are already approved.

---

## 6. Features in v1

### 6.1 Auth
- Registration is a 4-step wizard:
  1. **Phone** → mock OTP
  2. **Verify OTP** → the server returns a short-lived registration token (15 min)
  3. **Identity:** full name, date of birth (must be 18+), **10-digit NID number**, role (Customer / Agent / Merchant), shop name for merchants
  4. **Photos + PIN:** NID front, NID back and a selfie (used as the profile photo), then set and confirm a 5-digit PIN

  Step 4 sends everything as one `multipart/form-data` request. The user and wallet are created with status `PENDING_KYC`.
- Validation:
  - BD phone: `^01[3-9]\d{8}$`
  - NID: `^\d{10}$`, unique across all users
  - PIN: 5 digits, not all the same digit (e.g. 11111) and not a simple sequence (12345)
- The NID number is **masked everywhere** (e.g. `*******123`) except on the admin KYC review screen.
- **OTP is mocked:** in dev/demo mode the OTP is logged and returned in the API response. The code sits behind an `OtpProvider` interface, so a real SMS provider can be plugged in later.
- Login: phone + PIN, which returns an access token and a refresh token.
- PIN lockout: 3 wrong attempts locks login for 30 minutes (configurable).
- Change PIN and log out (revokes the refresh token).

### 6.2 Wallet and dashboard
- Balance (hidden until tapped, like real wallet apps), quick-action grid and recent transactions.
- Receiver lookup by phone shows the receiver's partially masked name before you confirm, e.g. "Rahim U***".

### 6.3 Money flows
Every flow uses the same steps in the UI: **Enter details → Preview (fee + total) → Confirm with PIN → Receipt**.

Seeded fees are **modelled on bKash's published charges** (checked on 2026-11-23). PocketPay is not bKash, and every value is editable from the admin panel.

| Flow | Who → Who | Fee (seed default) | Notes |
|---|---|---|---|
| Send Money | Customer → Customer | Free up to ৳100; **৳5** per transaction above ৳100 | Can't send to yourself or to a non-customer |
| Cash In | Agent → Customer | Free | Agent needs enough e-money float |
| Cash Out | Customer → Agent | **1.85%** (৳18.50 per ৳1,000) | The agent's commission is 0.40% of the amount (my assumption; I couldn't find a public rate). The rest is platform revenue |
| Payment | Customer → Merchant | Free for the customer | Merchant fee configurable, default 0. It is **deducted from the merchant's credit**: the customer pays the price only. A payment whose fee would be ≥ the amount is refused (`AMOUNT_BELOW_MINIMUM`) |
| Float Top-up | System → Agent | Free | Admin only, with the admin's own PIN; represents the agent buying e-money. At most `FLOAT_TOPUP_MAX` per top-up (seed ৳10,00,000) |

**The fees are editable at runtime** (Phase 7b, admin → Fees & limits). A change applies to the next request that reads the rules; a request already running keeps the fee it read. A customer on Confirm never pays a fee they didn't see: every money POST carries the fee shown (`expectedFee`), and a different fee now is refused with `409 FEE_CHANGED` (§8.4).

### 6.4 Limits (seed defaults, modelled on bKash's published customer limits)

| Type | Count / day | Count / month | Min per trx | Max per trx | Max / day | Max / month |
|---|---|---|---|---|---|---|
| Send Money | 100 | 250 | ৳10 | ৳50,000 | ৳50,000 | ৳3,00,000 |
| Cash In | 100 | 250 | ৳50 | ৳50,000 | ৳50,000 | ৳3,00,000 |
| Cash Out | 100 | 250 | ৳50 | ৳30,000 | ৳30,000 | ৳2,00,000 |
| Payment | no limit | no limit | ৳1 | no limit | no limit | no limit |

- **Maximum wallet balance for customers: ৳5,00,000.** Any incoming Send Money or Cash In that would push a customer above this is rejected. Agent, merchant and system wallets have no cap.
- "No limit" is stored as `NULL` in `limit_rules`.
- **Limits, the balance cap and `FLOAT_TOPUP_MAX` are editable at runtime** (Phase 7b). The cap and the top-up max are `system_settings` rows (`CUSTOMER_MAX_BALANCE`, `FLOAT_TOPUP_MAX`). An edit applies to the next request that reads it. Limits are read before the PIN, so a running request keeps the limits it read; the cap is read in the guard under the wallet locks, so a cap edit applies to any request that hasn't taken them yet.
- "Day" and "month" use the **Asia/Dhaka** time zone.
- **Daily and monthly limits count against the customer in every flow:** the sending customer for Send Money, Cash Out and Payment, and the **receiving customer** for Cash In. Agents and merchants have no period limits.
- Limits count the transaction **amount** (what the receiver is sent), not amount + fee, over the customer's `COMPLETED` transactions of the same type.
- The receiver's balance cap is checked separately, and only when the receiver is a customer.

### 6.5 History and receipts
- Paginated list with filters (type, date range); each entry shows sign, amount, counterparty and time.
- Receipt page: TrxID (e.g. `PP7K2M9QXA`), date and time, parties, amount, fee, balance after, status.

### 6.6 KYC and image uploads
- KYC happens **at registration**. Every account uploads 3 images:
  - NID front
  - NID back
  - selfie (also used as the profile photo)
- The admin KYC screen shows the NID number, name and date of birth next to the 3 images. The admin can **approve** (status becomes `ACTIVE`) or **reject** with a reason (status becomes `REJECTED`).
- **Resubmit (built in Phase 7a):** a `REJECTED` user's Home banner shows the admin's reason and a "Resubmit documents" button → `/kyc/resubmit`: the same 3 image pickers as registration (shrunk on the phone, with the "Do not upload a real NID" banner) and one "Send for review" button.
  - `POST /kyc/resubmit` (5 an hour per user) accepts only a `REJECTED` user (`409 KYC_RESUBMIT_NOT_ALLOWED` otherwise, checked once before the upload and again under the user's row lock). The images are processed and uploaded first; then one transaction writes 3 new documents and a new `PENDING` submission, sets the user `PENDING_KYC` (a customer goes straight to `ACTIVE` with an `APPROVED` submission when `KYC_AUTO_APPROVE` is on, the registration rule), makes the new selfie's copy the profile photo and audits `KYC_RESUBMITTED`. If the transaction fails, the new objects are deleted (best effort).
  - Old submissions and their images are kept: the admin sees them as "Earlier submissions" with their reasons.
  - Two resubmits at once make one submission; the other is a 409.
  - On success the client stores the returned user, refetches `/me` and `/kyc`, and goes home, where the banner now says "Under review". Anyone who isn't `REJECTED` landing on `/kyc/resubmit` is sent home.
- Users can change their **profile photo** later from the Profile page. NID images can't be changed after approval.
- **Upload rules:**
  - JPEG, PNG or WebP only, checked by the file's real content (magic bytes), not just its name
  - max 10 MB per image. The app first shrinks photos on the phone (longest side 1600px, JPEG), so a camera photo usually uploads well under 1 MB
  - resized to at most 1600px wide and re-encoded to WebP on the server, which also strips EXIF metadata such as GPS location
- **Storage:** Cloudinary.
  - NID images and selfies are stored as **private (authenticated) assets**. The API gives the admin a short-lived signed URL (5 minutes) when they open a KYC review.
  - **Local storage** (dev and the demo without Cloudinary, `STORAGE_DRIVER=local`): the same 5-minute links, signed by the API itself with an HMAC (`FILE_URL_SECRET`) and served by `GET /api/v1/files/private/*` (§10).
  - The profile photo is served as a separate public copy: a 512×512 WebP crop of the selfie.
  - The database stores only the asset id and metadata, never the image itself.

### 6.7 Admin panel

**Built in Phase 7a:**
- **KYC queue:** Pending (oldest first) · Approved · Rejected, with "Load more"; the pending count is a badge on the menu.
- **KYC review:** the full NID (only here), date of birth and age, phone, role, shop name, account status; the 3 images through 5-minute signed links, each shown whole and openable full size; earlier submissions with their reasons. **Approve** or **Reject with a reason** (5–200 characters, 3 quick reasons), only on the user's latest `PENDING` submission, each through a confirm dialog naming the person. Approval happens only here. Two admins at once: one wins, the other gets a 409 and the page reloads.
- **Users:** search by phone prefix, name or full 10-digit NID, filter by role and status. **User detail:** masked NID, balance, KYC status (a link to the review), wrong PIN tries, the PIN lock, and the last 10 audit rows about the user. **Freeze / Unfreeze** with a required reason (a freeze ends the user's sessions at once, §10); **Clear PIN lock** while the user is locked.
- **Audit log:** every row, filtered by action and Dhaka date range, with who, what, the target and the metadata.
- Every admin write and every KYC view is in the audit log.

**Built in Phase 7b:**
- **Dashboard** (the admin's home): users by role and status, pending KYC (linking to the queue), today's count and volume (Asia/Dhaka; the volume leaves out float top-ups, which create e-money rather than move it), today's fees, all-time fees, e-money issued and total agent float, plus a per-type table for today.
- **Transactions:** search by TrxID or a full phone on either side, type chips and a Dhaka date range, sent as a POST body (a phone never goes in a URL); a table from `xl` (8 columns don't fit 1024px), cards below. **Transaction detail:** both parties, amount, fee, initiator, time, note, and every ledger entry with its balance after (they sum to 0).
- **Float top-up:** pick an active agent, see their balance, enter the amount (and a note), then a confirm dialog naming the agent and the amount, with the admin's own PIN. The Idempotency-Key is made when the dialog opens and kept across a retry.
- **Fees & limits:** one card per flow (fees and limits are separate forms), plus the customer balance cap and the float top-up max. Save opens a dialog listing each change as before → after, with a reason. A concurrent edit is refused with `409 RULE_CHANGED`; the form reloads and shows what was typed beside the new values.
- **Reconcile:** "Run check" runs `reconcileLedger()` (§8.4) on demand and shows the 5 checks with pass/fail and every mismatch. Read-only on the ledger; each run is audited (`RECONCILE_RUN`).
- **Audit log:** a user filter (pick a user, then "about them" or "by them").
- Every 7b write is audited with its before/after values: `FLOAT_TOPPED_UP`, `FEE_RULE_UPDATED`, `LIMIT_RULE_UPDATED`, `SETTING_UPDATED`, `RECONCILE_RUN`.

---

## 7. Architecture

### 7.1 Big picture

```
 Browser (phone-sized)                    Server                          Database
┌──────────────────────┐  HTTPS/JSON  ┌────────────────────────┐   SQL   ┌──────────────┐
│ React + Vite + TS    │ ───────────▶ │ Node + Express + TS    │ ──────▶ │ PostgreSQL   │
│ Tailwind, React Router│ ◀─────────── │ routes → controllers   │ ◀────── │ (via Prisma) │
│ TanStack Query, Zustand│  access JWT │ → services → Prisma    │         └──────────────┘
└──────────────────────┘  + refresh   └────────────────────────┘
                          cookie
```

**Layers in the API.** Each layer has one job:
- **Route:** URL + middleware (auth, role, validation, rate limit).
- **Controller:** reads the request, calls a service, sends the response. No business logic.
- **Service:** business rules (fees, limits, ledger) and DB transactions.
- **Prisma:** data access.

Why: logic in services can be unit-tested without HTTP, and controllers stay thin. This is the most common "clean Express" structure interviewers expect.

### 7.2 Repository layout

```
PocketPay/
├── client/                      # React frontend
│   ├── src/
│   │   ├── main.tsx             # app entry
│   │   ├── App.tsx              # providers + router
│   │   ├── routes/              # route tree, role guards
│   │   ├── pages/
│   │   │   ├── auth/            # Login, Register wizard (Phone, Otp, Identity, PhotosAndPin), KycPending
│   │   │   ├── customer/        # Home, SendMoney, CashOut, Payment, History, Receipt, Profile
│   │   │   ├── agent/           # AgentHome, CashIn, History
│   │   │   ├── merchant/        # MerchantHome, History
│   │   │   └── admin/           # Dashboard, Users, Kyc, Transactions, Fees, Audit
│   │   ├── components/
│   │   │   ├── ui/              # Button, Input, PinInput, ImageUpload, Card, Modal, Toast...
│   │   │   └── layout/          # MobileShell, BottomNav, AdminLayout
│   │   ├── features/            # flow logic shared by pages (e.g. transfer stepper)
│   │   ├── api/                 # axios instance + one file per API module
│   │   ├── stores/              # Zustand: auth session
│   │   ├── hooks/
│   │   └── lib/                 # money formatting, phone helpers, constants
│   ├── index.html
│   ├── vite.config.ts
│   ├── tailwind config / postcss config
│   └── package.json
├── server/                      # Express API
│   ├── src/
│   │   ├── server.ts            # starts HTTP server
│   │   ├── app.ts               # builds Express app (middleware + routes) — imported by tests
│   │   ├── config/env.ts        # reads + validates env vars with Zod
│   │   ├── lib/                 # prisma client, logger, otp provider, storage (Cloudinary) provider
│   │   ├── middlewares/         # auth, requireRole, validate, rateLimit, upload (multer), errorHandler, notFound
│   │   ├── modules/
│   │   │   ├── auth/            # *.routes.ts, *.controller.ts, *.service.ts, *.schema.ts
│   │   │   ├── users/
│   │   │   ├── ledger/          # the money engine: postTransaction + reconciliation
│   │   │   ├── wallets/
│   │   │   ├── transactions/    # the money flows (Phase 5), built on ledger/
│   │   │   ├── kyc/
│   │   │   └── admin/
│   │   ├── db/seed.ts           # seed functions: system wallets, fees, limits, demo users + money
│   │   ├── scripts/             # ledger-check.ts (npm run ledger:check)
│   │   └── utils/               # money (poisha), trxId generator, AppError, time (Asia/Dhaka)
│   ├── prisma/
│   │   ├── schema.prisma
│   │   ├── migrations/
│   │   └── seed.ts              # entry point for npm run db:seed (calls src/db/seed.ts)
│   ├── tests/                   # integration tests (Vitest + Supertest)
│   ├── Dockerfile
│   └── package.json
├── e2e/                         # Playwright end-to-end tests (own package.json; README.md)
├── docs/
│   ├── design.md                # this file
│   ├── api.md                   # endpoint reference
│   └── diagrams/                # ERD + architecture images
├── .github/workflows/
│   ├── ci.yml                   # lint, typecheck, tests, coverage, build, e2e on every push/PR
│   └── flake-hunt.yml           # manual: each suite N times, a table of what failed when
├── docker-compose.yml           # local Postgres (+ API later)
├── .gitignore
├── .gitattributes               # consistent LF line endings on every OS
├── .editorconfig
└── README.md
```

`client/`, `server/` and `e2e/` each have their own `package.json`. That's simple to understand, and each can be deployed on its own.

### 7.3 Main libraries
(Use the latest stable versions at setup time.)

| Area | Choice | Why |
|---|---|---|
| Frontend build | Vite + React + TypeScript | Fast, and the current standard |
| Styling | Tailwind CSS | Quick mobile-first layouts; common in BD job posts |
| Routing | React Router | Standard |
| Server state | TanStack Query | Caching, loading/error states, refetch after a transaction |
| Client state | Zustand | Tiny store for the auth session |
| Forms | React Hook Form + Zod | Same Zod validation style as the backend |
| HTTP | Axios | Interceptor handles the automatic token refresh |
| API | Express + TypeScript | Most common Node framework |
| Validation | Zod | One schema validates input and gives TS types |
| ORM | Prisma | Migrations, type safety, readable schema |
| Auth | jsonwebtoken + bcryptjs (PIN hashing) | Standard; bcryptjs is pure JS, so no native build step |
| Security | helmet, cors, express-rate-limit, cookie-parser | Standard hardening |
| Uploads | multer (memory storage) + file-type + sharp + Cloudinary SDK | Receive, verify, resize, store images |
| Logging | pino | Structured logs |
| Tests | Vitest + Supertest | Fast, TS-native |
| Lint/format | ESLint (server, TS 6) · oxlint (client, TS 7 — typescript-eslint doesn't support TS 7 yet) · Prettier | Clean diffs |

---

## 8. Data model and the money engine

### 8.1 Money rule
**All money is stored as integer poisha (`BIGINT`).** ৳1 = 100 poisha.
Percentage fees are calculated in integer maths, in basis points (1 bp = 0.01%), and rounded half-up to the nearest poisha.
The API sends amounts as **strings** (e.g. `"150050"` = ৳1,500.50), because JavaScript numbers and Prisma `BigInt` don't serialise to JSON safely. The frontend formats them for display.

### 8.2 Tables

| Table | Key columns | Purpose |
|---|---|---|
| `users` | id (uuid), phone (unique), **nid_number (unique, 10 digits)**, name, date_of_birth, shop_name (merchants), pin_hash, role, status, failed_pin_attempts, locked_until, profile_photo_key, created_at, updated_at | One row per person (and admin) |
| `user_documents` | id, user_id, kind (`NID_FRONT/NID_BACK/SELFIE/PROFILE`), storage_key (Cloudinary public_id), access (`PRIVATE/PUBLIC`), mime, size_bytes, width, height, created_at | Metadata for uploaded images |
| `wallets` | id, user_id (unique; NULL for system wallets), type (`CUSTOMER/AGENT/MERCHANT/SYSTEM_FEES/SYSTEM_FLOAT`), balance (BIGINT, cached), created_at. No `version` column: concurrency is handled by row locks (§8.4), not optimistic versioning | Holds each account's balance |
| `transactions` | id, trx_id (unique, human-readable), type, status (`COMPLETED/REVERSED`), amount, fee, from_wallet_id, to_wallet_id, initiated_by (→ users: who pressed confirm, e.g. the agent for a Cash In, the admin for a Float Top-up), idempotency_key, note, created_at | One row per business event |
| `ledger_entries` | id, seq (BIGINT, auto-increment, unique), transaction_id, wallet_id, amount (signed BIGINT: − debit / + credit; never 0), balance_after, created_at. `seq` is the true order of a wallet's entries: Postgres assigns it at insert, under the wallet lock. `created_at` can't be trusted for that order: Prisma stamps `@default(now())` from the **app server's clock** when it builds the insert (not Postgres's `now()`), so it has millisecond ties, can step back when the clock is corrected, and isn't shared between API instances | The source of truth; each transaction's entries sum to **0** |
| `fee_rules` | type, flat_fee, percent_bp (basis points), agent_commission_bp, min_amount_for_fee | Configurable fees |
| `limit_rules` | type, min_amount, max_per_txn, max_count_day, max_count_month, max_amount_day, max_amount_month (NULL = no limit) | Configurable limits |
| `system_settings` | key, value | e.g. `CUSTOMER_MAX_BALANCE = 50000000` (poisha). `KYC_AUTO_APPROVE` is an env var, not a row here: it's a deployment choice (demo vs. real), not something an admin toggles |
| `kyc_submissions` | id, user_id, nid_front_id, nid_back_id, selfie_id (→ user_documents), status (`PENDING/APPROVED/REJECTED`), reviewed_by, reason, submitted_at, reviewed_at | KYC review queue (one row per attempt) |
| `otp_codes` | id, phone, code_hash, purpose, expires_at, attempts, verified_at, consumed_at, created_at | Registration OTPs |
| `refresh_tokens` | id, user_id, token_hash, family (one login session), expires_at, revoked_at, replaced_by, user_agent, ip, created_at | Refresh-token rotation and logout |
| `audit_logs` | id, actor_id, action, target_type, target_id, metadata (JSON), ip, created_at | Who did what and when |

Unique constraint: `(from_wallet_id, idempotency_key)` on `transactions`.
Indexes: `transactions(created_at)`, `transactions(from_wallet_id, created_at)`, `transactions(to_wallet_id, created_at)`, `ledger_entries(wallet_id, seq)`, `ledger_entries(wallet_id, created_at)`, `ledger_entries(transaction_id)`.
ER diagram of every table: [diagrams/erd.md](diagrams/erd.md).

### 8.3 Ledger examples (double-entry)

**Send Money ৳500, fee ৳5:**

| Wallet | Entry |
|---|---|
| Sender | −50,500 |
| Receiver | +50,000 |
| SYSTEM_FEES | +500 |
| **Sum** | **0** ✅ |

**Cash Out ৳1,000 (fee 1.85% = ৳18.50; agent commission 0.40% = ৳4):**

| Wallet | Entry |
|---|---|
| Customer | −101,850 |
| Agent | +100,400 |
| SYSTEM_FEES | +1,450 |
| **Sum** | **0** ✅ |

**Float top-up ৳50,000 to an agent:** SYSTEM_FLOAT −5,000,000 and Agent +5,000,000.
SYSTEM_FLOAT is allowed to go negative: it represents e-money issued against real cash held by the company.

### 8.4 How one transfer runs (the important part)
Money moves only through **`postTransaction`** (`server/src/modules/ledger/ledger.service.ts`), the
one function that writes `transactions`, `ledger_entries` or `wallets.balance` (the only other
write is creating a wallet with balance 0). It is pure accounting: it knows nothing about fees,
limits, PINs or roles. Each money flow (Phase 5) does its business checks and hands it the
postings (e.g. the rows in §8.3).

**In the flow, before `postTransaction`** (implemented in Phase 5, `server/src/modules/transactions/transfer.service.ts`). The order matters: the receiver and the amount are checked **before** the PIN, so a typo in either never costs a PIN attempt.
1. **Request checks, in this order:**
   1. the body (Zod) and the `Idempotency-Key` header (a UUID), in the HTTP layer
   2. the initiator: the role the flow needs (403 `FORBIDDEN`) and status `ACTIVE` (403 `ACCOUNT_NOT_ACTIVE`)
   3. the receiver: exists and isn't an admin (404 `RECEIVER_NOT_FOUND`), isn't the initiator, has the role the flow needs, is `ACTIVE`
   4. the amount bounds from `limit_rules`, the fee from `fee_rules` (a payment whose merchant fee ≥ the amount → 422 `AMOUNT_BELOW_MINIMUM`), then the postings
2. **Then the PIN**, with the lockout shared with login (§10). A wrong PIN counts an attempt and may lock the account.

The fee and limit rules are read once, in step 1.4: a request keeps the rules it read even if an admin edits them while it runs (Phase 7b). The fee the user saw is checked later, in the guard (step 7).

**In `postTransaction`:**

3. **Validate the postings before touching the DB:** at least 2; one per wallet; `from` ≠ `to`; both `from` and `to` have a posting; `from` is debited (its posting is negative) and `to` is credited (positive), so the money moves the way the transaction row says; no posting is 0; they **sum to 0**; amount > 0; fee ≥ 0; idempotency key 1–100 characters; note ≤ 50. A violation is a bug in the calling code, so it is a plain error (500), not a user-facing code.
4. Open **one PostgreSQL transaction** (READ COMMITTED; the row locks make SERIALIZABLE unnecessary). If any later step fails, nothing is saved.
5. **Lock every posting wallet in one query:**
   ```sql
   SELECT id, type::text AS type, balance FROM wallets
   WHERE id = ANY($ids::uuid[]) ORDER BY id FOR NO KEY UPDATE
   ```
   - `ORDER BY id`: every transaction takes its locks in the same global order, so two opposite transfers (A→B and B→A) can't deadlock. A control test locks "from, then to" instead and deadlocks (`40P01`).
   - `FOR NO KEY UPDATE`, not `FOR UPDATE`: it's the lock a plain `UPDATE` takes, so money operations on the same wallet still run one at a time, but it doesn't block other sessions' foreign-key checks (`FOR KEY SHARE`) on that wallet, e.g. another transaction inserting a row that references it.
   - Prisma's query API has no row locks, so this uses `tx.$queryRaw` inside `prisma.$transaction`. A wallet that isn't found → `404 WALLET_NOT_FOUND`.
6. **Idempotency, checked after the lock:** if a transaction with this `(from_wallet, idempotency_key)` exists with the same type, amount and receiver, return it (a replay). With any difference → `409 IDEMPOTENCY_KEY_REUSED`. Checking under the lock means a parallel duplicate waits on the "from" wallet, then sees the committed row: 5 identical requests at once give 1 transaction and 4 replays. The client generates one UUID per confirm screen, so a double tap or a network retry is safe. The unique index on `(from_wallet_id, idempotency_key)` is the backstop. A replay returns **before** the guard (step 7), so a used-up limit can't block it. The flow's own checks (steps 1–2) do run again on a replay: a replay after the receiver was frozen returns `RECEIVER_NOT_ACTIVE`, not the original receipt.
7. **The guard hook:** the flow's `guard` callback runs here, under the locks and before anything is written, with the locked balances (a read-only copy: the rows are frozen, so a guard can't change what the balance check sees). Phase 5's guard (`makeTransferGuard`, implemented) does, in order, with the transaction client for every read: (0) **the fee the user saw** (Phase 7b): if the fee computed for this request ≠ the body's `expectedFee` → `409 FEE_CHANGED` with `{ fee, total }`, nothing written. It sits **after the replay check** so a replay of a payment already committed still returns its receipt (with its original fee) even if the fee changed since, and **after the PIN** so a correct PIN is never counted as a failure (it resets the counter and is then refused with `FEE_CHANGED`); a wrong PIN with a changed fee is `INVALID_PIN`; (a) the **sender's own balance** on the locked row (`INSUFFICIENT_BALANCE`), first, so a sender who can't pay learns nothing about the receiver's balance from the cap; step 8 stays as the backstop; (b) re-reads **both users' status**, so a freeze after the pre-checks, or under a still-valid access token, is caught (`ACCOUNT_NOT_ACTIVE` / `RECEIVER_NOT_ACTIVE`); (c) the customer's **period limits** (`limit_rules`: today's and this month's completed transactions, Asia/Dhaka time, on the side the flow table says). The window's "now" is the app's clock, read here, just before the insert: Prisma fills `created_at` (`@default(now())`) from the app's clock, not the database's, so this is the day the row lands in. An earlier "now" could only widen a window (they have no upper bound), never let a limit be passed; (d) for a customer receiver, the ৳5,00,000 **balance cap on the locked balance**. The preview **only checks things about the caller**, on unlocked reads: (a), (b), and (c) when the limits are the caller's own. It skips (d) and the receiving customer's Cash In limits, so it can't be used to probe a receiver's balance or Cash In totals. When a limit that belongs to the receiver (Cash In) stops the real POST, the error is `422 RECEIVER_LIMIT_EXCEEDED` with no details; the caller's own limit gives `LIMIT_EXCEEDED` with its period, limit and amount used. Only here are these checks binding: the customer's wallet is locked, so parallel requests can't both pass (10 parallel sends with `maxCountDay = 3` → exactly 3 succeed). Roles are checked in step 1; they don't change. Throwing aborts everything.
8. **Balance check:** each wallet's balance plus its posting must stay ≥ 0, except `SYSTEM_FLOAT` → otherwise `422 INSUFFICIENT_BALANCE`.
9. Insert the `transactions` row and its `ledger_entries` (each with `balance_after`), and set each wallet's cached `balance` to the computed value.
10. **Commit.** The deferred zero-sum trigger (§8.5) checks the entries here. If the random `trx_id` already exists, the whole transaction is retried with a new one (up to 3 attempts).

**In the flow, after commit:** return the receipt (`201`, or `200` with `replayed: true` for a replay). There is **no audit row per money movement**: the `transactions` row is already the immutable record of who, what and when (`initiated_by`, `created_at`, guard 9 in §8.5). The audit log records the *security* events of money requests: `TRANSACTION_PIN_FAILED` and `ACCOUNT_LOCKED`.

**Reconciliation** (`reconcileLedger()`, run by `npm run ledger:check`; an admin button in Phase 7). Five SQL checks, all in **one `REPEATABLE READ` transaction**, so they read the same snapshot and the report is consistent even while money is moving:
1. Every wallet's cached `balance` equals the sum of its entries (a wallet with no entries must be 0).
2. Every wallet's latest entry (highest `seq`) has `balance_after` equal to its `balance`.
3. Every transaction's entries sum to 0, and there are at least 2 of them (this also catches a transaction with no entries).
4. The sum of all entries is 0, and so is the sum of all cached balances (the float's negative balance is the e-money it issued).
5. Every entry's `balance_after` equals the previous entry's `balance_after` (by `seq`; 0 before a wallet's first entry) plus its own amount. Checks 1 and 2 only see the end of the chain: a cached balance that was edited and later edited back leaves wrong running balances in the middle, which only this check finds. One bad entry is reported twice: itself, and the entry after it.

The report is `ok` only when all five pass. Every mismatch is listed, and the script exits with code 1.

### 8.5 Database guards
Application code is the first line of defence; these are the last. There are 9, as raw SQL in three
migrations (Prisma can't express them, and leaves them alone in later migrations). A violated
check or trigger reaches the app as Prisma error `P2039`.

In `…_ledger_core` (7 guards):
1. `wallets_balance_non_negative` (CHECK): only `SYSTEM_FLOAT` may go below 0. Catches a bug in the balance check.
2. `wallets_owner_matches_type` (CHECK): user wallets have a `user_id`, system wallets don't. No ownerless customer wallet, no user-owned fee wallet.
3. `wallets_system_type_key` (partial unique index, `WHERE user_id IS NULL`): exactly one wallet per system type, so fees and float can't split across two rows.
4. `transactions_amount_positive` (CHECK `amount > 0`): a zero or negative amount would be meaningless or reverse the direction.
5. `transactions_fee_non_negative` (CHECK `fee >= 0`): a negative fee would pay the user out of the fee wallet.
6. `ledger_entries_no_update_delete` (trigger, `BEFORE UPDATE OR DELETE`): the ledger is append-only, so history can't be rewritten. Mistakes are fixed with a new transaction. (`TRUNCATE`, used by the tests, still works.)
7. `ledger_entries_sum_zero` (constraint trigger, `DEFERRABLE INITIALLY DEFERRED`): each transaction's entries sum to 0, checked at COMMIT once all of them are inserted. This is the double-entry rule, enforced by the database.

In `…_ledger_entry_amount_nonzero`:

8. `ledger_entries_amount_nonzero` (CHECK `amount <> 0`): a zero entry moves nothing, and a transaction made of a single 0 entry would pass the zero-sum trigger.

In `…_transactions_status_only`:

9. `transactions_status_only` (trigger, `BEFORE UPDATE`): on a posted transaction only `status` may change (e.g. to `REVERSED` later). The idempotency replay trusts the stored type, amount and receiver, and receipts and limit sums trust the rest, so any other edit would silently rewrite history. (A transaction with ledger entries also can't be deleted: the entries' foreign key is `RESTRICT`.)

(The migration's own comments number these differently: they count both transaction checks as one item, and their item 7 is a one-off backfill of wallets for existing users, not a guard.)

---

## 9. API (v1)

Base path `/api/v1`. Responses use this shape:
- Success: `{ "success": true, "data": ... }`
- Error: `{ "success": false, "error": { "code", "message", "details?" } }`

| Method & path | Who | Purpose |
|---|---|---|
| GET `/health` | public | Uptime check |
| POST `/auth/register/request-otp` | public | Send (mock) OTP |
| POST `/auth/register/verify-otp` | public | Verify OTP → short-lived registration token |
| POST `/auth/register/complete` | registration token | `multipart/form-data`: name, DOB, NID, role, shop name, PIN, `nidFront`, `nidBack`, `selfie` → creates the user (`PENDING_KYC`) and logs them in |
| POST `/auth/login` | public | Phone + PIN → tokens |
| POST `/auth/refresh` | cookie | Rotate the refresh token, issue a new access token |
| POST `/auth/logout` | user | Revoke the refresh token |
| PATCH `/auth/pin` | user | Change PIN |
| GET `/me` | user | Profile (masked NID, photo URL, KYC status) + wallet summary |
| PUT `/me/photo` | user | `multipart/form-data`: replace the profile photo |
| GET `/wallets/lookup?phone=` | active customer, agent | Masked name (or a merchant's shop name) and role of a receiver |
| POST `/transactions/preview` | customer, agent | Fee, total, balance and limit check before confirming (not the receiver's cap) |
| POST `/transactions/send-money` | customer | — |
| POST `/transactions/cash-out` | customer | — |
| POST `/transactions/payment` | customer | — |
| POST `/transactions/cash-in` | agent | — |
| GET `/transactions` | user | Own history (type, from, to, cursor, limit) |
| GET `/transactions/:trxId` | user | Own receipt |
| GET `/kyc` | user | Own latest KYC submission: status, rejection reason, dates (`null` for admins) |
| POST `/kyc/resubmit` | rejected user | `multipart/form-data`: new NID front, back, selfie → a new `PENDING` submission (5 an hour) |
| GET `/files/private/*key?exp=&sig=` | signed link | One private KYC image (local storage only; the signature is the permission) |
| GET `/admin/kyc?status&cursor&limit` | admin | KYC queue (+ `pendingCount`) |
| GET `/admin/kyc/:id` | admin | One review: the full NID, 5-minute signed image links, earlier submissions. Audited (`KYC_VIEWED`), `no-store` |
| PATCH `/admin/kyc/:id` | admin | `APPROVE`, or `REJECT` with a reason (the only way to approve) |
| POST `/admin/users/search` | admin | Search users: `q`, `role`, `status`, `cursor`, `limit` in a JSON body (`q` may be a full NID, which never goes in a URL) |
| GET `/admin/users/:id` | admin | One user: balance, wrong PIN tries, latest KYC, last 10 audit rows |
| PATCH `/admin/users/:id/status` | admin | `FREEZE` or `UNFREEZE` with a reason |
| POST `/admin/users/:id/unlock` | admin | Clear a PIN lockout |
| GET `/admin/audit-logs?actorId&targetId&action&from&to&cursor&limit` | admin | Audit trail |
| GET `/admin/stats` | admin | Dashboard numbers (7b) |
| POST `/admin/transactions/search` · GET `/admin/transactions/:trxId` | admin | All transactions: search (`trxId`, `phone` on either side, `type`, `from`, `to` in a JSON body) and one with its ledger entries (7b, see AV) |
| POST `/admin/agents/:id/float` | admin | Float top-up with the admin's PIN and an `Idempotency-Key` (7b) |
| GET `/admin/rules` · PUT `/admin/rules/fees/:type` · `/limits/:type` · `/settings/customer-max-balance` · `/settings/float-topup-max` | admin | Edit fees, limits and settings (7b) |
| POST `/admin/reconcile` | admin | Ledger check, audited, 6 a minute per admin (7b, see AV) |

Every `/admin/*` route is `requireAuth` → `requireRole('ADMIN')`, rate limited per admin, and answered with `Cache-Control: no-store`.

**Client routes added in 7a:** `/kyc/resubmit` (a rejected user), `/admin/kyc`, `/admin/kyc/:id`, `/admin/users`, `/admin/users/:id`, `/admin/audit` (admins only; anyone else on `/admin/*` goes to `/`).

**Client routes added in 7b:** `/admin` (the Dashboard, an admin's home: their `/` goes here), `/admin/transactions`, `/admin/transactions/:trxId`, `/admin/float`, `/admin/rules`, `/admin/reconcile`.

**7b endpoints, in short** (full shapes and every error code in `docs/api.md`): `GET /admin/stats`; `POST /admin/transactions/search` and `GET /admin/transactions/:trxId` (`404 TRANSACTION_NOT_FOUND`); `POST /admin/agents/:id/float` (`Idempotency-Key`, the admin's PIN; `404 USER_NOT_FOUND`, `422 NOT_AN_AGENT`, `409 USER_STATUS_CHANGED`, the money codes); `GET /admin/rules` and the 4 PUTs (`{ before, after, reason }`; `409 RULE_CHANGED`, `400 VALIDATION_ERROR` with a stable `code` per issue); `POST /admin/reconcile`. The 4 money POSTs now carry `expectedFee` (`409 FEE_CHANGED`).

The 4 money POSTs require an `Idempotency-Key` header (a UUID): `201` for a new transaction, `200` with `replayed: true` for a replay. Full request and response examples: `docs/api.md`.

---

## 10. Security

- **PIN** is hashed with bcrypt and never logged or returned. Lockout after 3 failures, for 30 minutes.
  - **One lockout for login and money requests:** the same `failed_pin_attempts` / `locked_until` columns, so 3 wrong PINs on money requests lock login too, and the other way round.
  - **PIN checks are serialized per user with a row lock.** `verifyPinWithLockout` runs in one DB transaction with `SELECT … FROM users … FOR NO KEY UPDATE`, re-reads `failed_pin_attempts` and `locked_until` under that lock (never trusting the user object it was given), and does the bcrypt compare while holding it. Parallel wrong guesses still compare at most 3 PINs; parallel right PINs all pass; a crash rolls the whole check back. The audit row and the error come **after** the commit, because throwing inside would roll back the counter.
  - **One user's PIN checks queue in memory first.** `withKeyLock(user.id, …)` (`server/src/lib/keyedMutex.ts`) runs them one at a time per user before they open the DB transaction, so a waiting request holds no pool connection and one user's parallel requests can't take the pool from everyone else. Login and money requests share the queue. It is per process, so the row lock stays: it is what keeps the check correct across API instances.
- **Access token:** JWT, 15-minute life, kept **in memory** on the client (not in localStorage).
- Access tokens are stateless (15 min). Every money endpoint (Phase 5) re-reads the user's status inside its DB transaction, so a frozen account can't move money even with a valid access token.
- **Refresh token:** random value, stored **hashed** in the DB, 7-day life, **rotated** on every use, sent as an `httpOnly; Secure; SameSite` cookie. Presenting an already-rotated token more than 10 seconds after its rotation revokes the whole session (within 10 seconds it's treated as a concurrent refresh from a second tab: that request gets 409 `REFRESH_IN_PROGRESS`, its cookie is left alone, and the client retries once with the new cookie — the Phase 6 client does this).
- **Hardening:**
  - `helmet` headers.
  - Strict CORS (only the frontend origin).
  - Rate limits on auth and money endpoints. Money POSTs, preview and the receiver lookup are limited **per user**, each with its own budget (money POSTs 30 a minute, shared by the four; preview 60; lookup 30; they run after `requireAuth`), which is safe behind CGNAT. Login and OTP run before anyone is known, so they stay per IP.
  - **`E2E_RELAXED_LIMITS` (end-to-end tests only):** `true` raises the login and OTP limits from 10 and 5 to 1000 per 15 minutes per IP, because the browser suite logs in through the UI once per test, from one IP, and the admin limit from 120 to 1000 a minute, because one admin drives every admin page and check of the suite (up to 111 a minute was measured against the real 120) (§12). Off by default; `config/env.ts` refuses to start with it unless `NODE_ENV` is explicitly `development` or `test` (fail closed: an unset `NODE_ENV` defaults to development, so a production deploy that forgets it is refused too). Every other limit is unchanged. Only the e2e API sets it (`e2e/config.ts`); it is not in `.env.example`.
  - Request body size limit.
  - Zod validation on every input.
  - Prisma parameterised queries (no SQL injection).
- **Authorization:** `requireRole()` middleware; users can only read their own transactions. A receipt for a transaction the caller's wallet has no entry in is `404 TRANSACTION_NOT_FOUND`, exactly like an unknown id, so nobody can probe other people's trxIds.
- **Secrets:** only in `.env` (git-ignored); `.env.example` is committed with placeholder values.
- **Uploads:**
  - file type, size (10 MB per image) and count limits enforced in multer (in memory, never written to disk)
  - real content checked with `file-type`
  - re-encoded with `sharp`, which strips EXIF
  - KYC images stored privately; only admins get signed, short-lived URLs
- **Signed KYC image links (local storage):** `/api/v1/files/private/<key>?exp=<unix s>&sig=<base64url HMAC-SHA256(FILE_URL_SECRET, "<key>\n<exp>")>`, valid 300 s, made per request and never stored, logged or audited. The route needs no login (an `<img>` can't send the access token): the signature is the permission. The key must match `kyc/<uuid>/<kind>-<uuid>.webp` and resolve inside `uploads/private`, else 404 (before the signature is checked); an expired or wrong signature is `403 LINK_EXPIRED_OR_INVALID` (compared with `timingSafeEqual`). Served `private, no-store`, `nosniff`, `Referrer-Policy: no-referrer`. `FILE_URL_SECRET` (at least 32 characters, `openssl rand -base64 48`) is required when `STORAGE_DRIVER=local`; without it the server won't start. The request log drops query strings, so `sig` never reaches a log. The client keeps the KYC detail in memory only (`gcTime: 0`) and never refetches it on focus or reconnect.
- **Signed-file route limit:** `/api/v1/files/private/*` needs no login, so it has its own **per-IP** limit, **300 a minute** (a KYC review loads 3 images; an image-error retry a few more). Guessing a signature isn't feasible, so this is about load: each request costs a regex, an HMAC and maybe a disk read.
- **Admin routes:** their own rate limit, **120 a minute per admin**; `Cache-Control: no-store` on every `/admin/*` response, errors included (full phones and the full NID must not sit in a browser or proxy cache). Admins can't act on admins, themselves included (`422 CANNOT_MODIFY_ADMIN`). Every status change locks the user's row and changes state only from the expected one, else `409`.
- **A freeze ends the user's sessions at once:** the same transaction revokes every refresh token, so their next refresh is `401`; a still-valid access token can't move money (the money guard re-reads the status, `403 ACCOUNT_NOT_ACTIVE`), and login answers `403 ACCOUNT_FROZEN`. The access token itself lives out its 15 minutes for read-only pages.
- **KYC views are audited:** every `GET /admin/kyc/:id` writes a `KYC_VIEWED` row (`{ submissionId, userId }`, targeting the user). Audit metadata never holds an NID, image, URL, PIN or token.
- **Split-domain deploy (for Phase 9/10):** Helmet sends `Cross-Origin-Resource-Policy: same-origin` on every response, `/files` included. Today the client builds relative image links, served from the page's own origin (the Vite proxy in dev), so it passes. If the API ends up on its own domain with the client elsewhere, `/api/v1/files/*` needs `Cross-Origin-Resource-Policy: cross-origin` (or `same-site`), or the images won't load. Decide with the cookie question below.
- **NID privacy:** masked in every response except admin KYC review; never written to logs and **never in a URL**. Hosting access logs (Vercel, Render, Railway) record full URLs outside anything this code can redact, so a request that may carry an NID sends it in a body: the admin users search is `POST /admin/users/search`, not `GET ?q=`. The client keeps search results in memory only while Users is open (`gcTime: 0`), as it does the KYC detail.
- **Phone numbers in logs:** the request log records the method and the path **without the query string** (no `req.query`), because `GET /wallets/lookup?phone=` would otherwise log a full phone number. Header redaction covers authorization, cookies and, since Phase 7b, the `Idempotency-Key` (it had been logged on every money POST since Phase 5; a test proves no PIN, amount or key reaches a log line).
- **Receiver privacy:** the receiver lookup requires an `ACTIVE` caller, so an account still in KYC or rejected can't enumerate who is on PocketPay. A receiver's balance never shows through the cap: the preview doesn't check the cap, and the guard checks the sender's own balance before it (§8.4). A Cash In customer's limits don't show either: the preview only checks things about the caller, and the POST's `RECEIVER_LIMIT_EXCEEDED` carries no details.
- **Audit log:** logins, failed PINs, admin actions (including every time an admin views a KYC record), KYC resubmits, and failed PINs and lockouts on money requests. Not every money movement: the `transactions` row is that record (§8.4).
- **Cross-site cookies:** if the frontend and API end up on different domains, the cookie needs `SameSite=None; Secure`. The alternative is serving the API behind the frontend's domain. Decide at deploy time (§12).

---

## 11. Frontend design

- **Mobile-first:** designed at about 390px wide. On a desktop the app sits in a centred phone-width frame; the admin panel uses a wider layout.
- **Brand:** an original name and logo in a **professional orange & white** palette:

  | Token | Hex | Use |
  |---|---|---|
  | `primary` | `#EA580C` | Brand colour: icons and large text on white |
  | `primary-dark` | `#C2410C` | App bar, the Home pocket block, the Sent block, primary buttons (white text: 5.2:1 contrast, passes WCAG AA), links, active tab, focus ring; also the `theme-color` |
  | `primary-darker` | `#9A3412` | Button hover/pressed |
  | `primary-light` | `#F97316` | Illustrations (never behind small text) |
  | `primary-50` | `#FFF7ED` | Soft tinted backgrounds: selected rows, info boxes, the hold-to-send button |
  | `thread` | `#FED7AA` | The Kantha stitch on `primary-dark`: the Home pocket, the Sent ring (decorative, no contrast minimum) |
  | `thread-dark` | `#FDBA74` | The stitch on white or `primary-50`: the hold-to-send button |
  | `thread-muted` | `#CBD5E1` | The stitch as a receipt tear line on a white card |
  | `canvas` | `#F8FAFC` | Page background behind the phone frame |
  | `surface` | `#FFFFFF` | Main background and cards |
  | `surface-sunken` | `#F1F5F9` | Loading skeletons, disabled fields, keypad keys |
  | `text` | `#0F172A` | Main text |
  | `text-muted` | `#64748B` | Secondary text (use `text` on `primary-50` backgrounds) |
  | `border` | `#E2E8F0` | Dividers and card outlines |
  | `border-strong` | `#8091A7` | Input and control outlines (3.2:1, WCAG 1.4.11) |
  | `success` / `warning` | `#16A34A` / `#D97706` | Status icons, fills and badge backgrounds only (fail AA as small text) |
  | `success-dark` | `#15803D` | Money-in amounts and success text (5.0:1) |
  | `warning-dark` | `#B45309` | Pending-KYC and warning text (5.0:1) |
  | `danger` | `#DC2626` | Errors and money-out amounts (4.8:1, fine as text) |
  | `container-phone` | `420px` | Max width of the phone-width app frame (`max-w-phone`) |
  | `ease-out-quint` | `cubic-bezier(0.22, 1, 0.36, 1)` | Easing for hover/press (150ms) and reveals (200ms) |
  | `font-display` / `font-sans` | Anek Bangla / Hind Siliguri | Titles and amounts / everything else (§11.3) |
  | `text-hero` | `4rem` (64px) | The keypad amount and the Sent amount |

  White text on plain `#EA580C` is only 3.6:1 contrast, so every orange surface that carries white text (app bar, home hero, buttons) is `primary-dark`.
- **Detailed UI rules:** `design/TASTE.md` (source of truth for visual decisions).
- **Customer home:** a flat `primary-dark` block with the greeting and the stitched pocket holding the balance (tap to reveal), the white action panel overlapping its lower edge (Send Money, Cash Out, Payment, History), recent transactions and a bottom nav (Home · History · Profile).
- **Transfer flow:** Enter (the receiver card, the amount on an on-screen `৳` keypad with quick chips, the fee from preview) → **Confirm** (one screen: the receipt-style card with receiver, amount, fee, note, the stitched tear line and the total, then the PIN and hold to send) → **Sent** (share, or copy the TrxID; on plain http, where neither API exists, an `execCommand('copy')` fallback, and failing that a toast showing the TrxID). Details in §11.3.
- **Login page:** "Try demo" cards for Customer, Agent, Merchant and Admin: the role as an Anek Bangla title, the seeded number underneath.
- **Registration wizard:**
  - a progress bar (4 steps)
  - camera/gallery image picker with preview, retake and a size check before upload
  - a "Do not upload a real NID" banner on the live demo
- **KYC pending screen:** a friendly "Your account is under review" page; money actions are disabled until approval.
- **KYC rejected:** Home's banner shows the admin's reason and a "Resubmit documents" button to the Resubmit page (§6.6); money actions stay disabled.
- **Admin panel (Phase 7a):** the same tokens, fonts, buttons, chips and toast in a wider layout; detailed rules in `design/TASTE.md` ("Admin panel").
  - **From `lg` (1024px):** a 240px white sidebar (PocketPay; the 8-item menu: Dashboard, KYC review with the pending-count badge, Users, Transactions, Float top-up, Fees & limits, Reconcile, Audit log; the language pill, the admin's name and Log out at the bottom), sticky at full height. Content on `canvas`, up to 1200px (`max-w-admin`), with the page title on top.
  - **Below `lg`:** the `primary-dark` app bar with the title and a menu button, **sticky** (on a phone the menu button is the only way to the other pages); the menu opens in a sheet from the left that traps focus.
  - **Tables from `lg`, cards below** (one `DataTable`): `text-sm` rows, a sticky header, label/value lines on the cards.
  - Status badges by meaning, always with text. Every decision (approve, reject, freeze, unfreeze) goes through a `ConfirmDialog` that names the person.
  - **KYC images are always shown whole:** `object-contain` on `surface-sunken` in a fixed box (3:2 tiles; full size 3:4 on a phone, 3:2 from `lg`), never cropped, so a portrait selfie and a landscape card both show completely.
  - No stitch in the admin panel.
- **States everywhere:** loading skeletons, empty states, translated errors (a toast for a failed action, and the generic error toast for any uncaught error or rejected promise; an inline alert that stays on screen when a page's data fails to load), and money actions disabled, not hidden, while KYC is pending or rejected.
- **Accessibility basics:** labels on inputs, visible focus, enough colour contrast.
- **Home hero:** a `primary-dark` block with `rounded-b-3xl` corners holds the greeting and the stitched pocket with the balance (white text at 5.2:1, so the small labels are fine). No gradients anywhere.

### 11.1 Language and font

- **English and Bangla**, switched by a single pill in the header (and on Profile) that names the other language in that language ("বাংলা" while in English, "English" while in Bangla), with `lang` set to it. Every user-facing string goes through i18next, with a key in both `en.json` and `bn.json`; a test fails the suite when a Bangla key is missing.
- **Bangla digits in Bangla mode:** amounts, counts and dates use `bn-BD` (`৳৯,৩৯৫.০০`, `২৫ নভে, ২০২৬`), with the same lakh grouping as English (`en-IN`). Inputs accept both digit sets. Phone numbers and TrxIDs stay in ASCII digits.
- **API errors are mapped to translated messages** (`errors.<CODE>`); an unknown code shows a generic message, never the server's `message`.
- `<html lang>` follows the language. The choice is the only thing kept in `localStorage` (`pocketpay.lang`).
- **Fonts:** Anek Bangla and Hind Siliguri, both self-hosted through Fontsource and both covering Latin, Bangla and `৳`, so English and বাংলা share one look (§11.3).
- **Dates:** receipts show the full date and time; history and recent rows show a relative date, always in Dhaka time (`formatWhen`): "7:42 pm" today, "Yesterday" / "গতকাল" (from `Intl.RelativeTimeFormat`, so no extra strings), "23 Nov" this year, "31 Dec 2025" before that. A row just after Dhaka midnight is "today" even when the UTC date says otherwise.

### 11.2 Client architecture

- **Stack:** React 19, Vite, Tailwind v4 (all visual values in the `@theme` block of `client/src/index.css`), React Router, TanStack Query (server state), Zustand (session and language), axios, react-hook-form + zod, lucide-react icons.
- **Session in memory:** the access token and user live only in a Zustand store, never in `localStorage` or `sessionStorage`. On start, the app calls `POST /auth/refresh` (the httpOnly cookie) to restore the session; until it settles, guarded pages show a skeleton. The session's user is kept in sync with every `GET /me`, so a KYC approval enables the money actions without a new login.
- **Single-flight refresh:** a `401 UNAUTHENTICATED` starts one shared refresh, and every waiting request is retried once with the new token. A `409 REFRESH_IN_PROGRESS` is retried once after about 300 ms; any other refresh failure clears the session (→ `/login`). Login, registration and refresh requests are never refreshed.
- **Idempotency key per payment:** a v4 UUID (from `crypto.getRandomValues`: `crypto.randomUUID` only exists in secure contexts, and `dev:phone` is plain http) is created when Confirm first opens and sent as `Idempotency-Key` on every attempt, so a double hold or a network retry replays instead of paying twice. It is kept across retries, Back and return, and a changed note; only a different receiver or amount gets a new key. Back and every edit are disabled while the POST is pending.
- **Money in the client:** amounts stay poisha strings; maths uses `BigInt`. One display helper (`formatTaka`) and one input parser (`takaToPoisha`, at most 2 decimals, no floats).
- **Cache cleared on logout:** when the session becomes anonymous (logout or a failed refresh), the TanStack Query cache is cleared, so the next person on the same phone never sees the previous user's balance or history.
- **Retries:** a query retries once, and only on a network error or a 5xx; a mutation never retries on its own.
- **Routes and roles:** `/` is each role's home; a page of another role, or a money route for a non-ACTIVE user, redirects to `/`. Login and the homes are in the main bundle; registration, history, receipts, profile and the money flows are code-split (`React.lazy`) and show the same skeleton while their chunk loads.

### 11.3 The Kantha look (Phase 6b)

The approved direction is the canvas "PocketPay redesign: Kantha direction" (screenshots in `design/references/kantha-*.png`); `design/TASTE.md` holds the working rules.

- **Colour:** orange and white. `primary-dark` carries the app bar, the Home pocket block, the Sent block and primary buttons. The stitch uses the three `thread` tokens (§11 table). No gradients anywhere.
- **Fonts:** self-hosted through Fontsource, bundled by Vite (no font CDN):
  - **Anek Bangla** (`@fontsource-variable/anek-bangla/wdth.css`, variable weight and width) for titles and amounts (`font-display`). Hero amounts use `font-amount`: Anek Bangla at its narrow width (`font-stretch: 80%`) with `tabular-nums`. Titles stay at normal width with no letter spacing; Anek's own word space is narrow (0.17 em at semibold against Hind Siliguri's 0.24 em), so titles read tighter than body text by design.
  - **Hind Siliguri** (`@fontsource/hind-siliguri`, 400/500/600) for everything else (`font-sans`, the page default).
- **The Kantha running stitch** is the one signature detail: an SVG stroke with round caps and a `7 9` dash, drawn only by `components/ui/Stitch.tsx` (`rect`, `line`, `circle`, always `aria-hidden`). It appears in exactly four places: the **Home pocket** around the balance, the **hold-to-send button**, the **receipt tear lines** (Confirm, Sent, the receipt page), and the **ring on the Sent screen**. Nowhere else.
- **Hold to send** (`HoldToSendButton`) replaces the send tap on Confirm:
  - one constant, `HOLD_MS = 1200` (1.2 s), drives both the timer and the fill's CSS transition (`--hold-ms`);
  - pointer down captures the pointer (a finger sliding off doesn't cancel); letting go, `pointercancel` or blur resets;
  - **Enter or Space held** does the same for keyboard users;
  - `navigator.vibrate(30)` when the hold completes, where the browser has it;
  - no long-press menu: the context menu is prevented, plus `callout-none`, `select-none` and `touch-none`;
  - **only a completed hold submits**; a short press sends nothing. Under reduced motion the fill doesn't sweep: it fills in four still steps over the hold (`steps(4)` over `HOLD_MS`, set with `!important` so the global reduced-motion reset doesn't cut it to 0.01 ms), and the hold time still applies. While the POST is pending (`aria-busy`) the fill is full at once;
  - the label names the flow and the total ("Hold to send ৳505.00", "Hold to cash out …").
- **Idempotency-Key rules are unchanged** by the redesign (§11.2): one key per payment, made when Confirm opens, replayed on retry; only a new receiver or amount gets a new key. The key lives only in the flow's React state (never in storage), so while the POST is pending the flow can't be left: route changes (the phone's back gesture, the browser's Back) are blocked with React Router's `useBlocker`, and a blocked attempt does nothing; a `beforeunload` guard asks before the tab closes or reloads, removed as soon as the payment settles.
- **The PIN is never a mutation variable:** `send.mutate()` takes nothing; `mutationFn` reads the PIN captured at submit time, cleared in `onSettled`, and the mutation has `gcTime: 0`. The MutationCache never holds it.
- **Sent screen:** no app bar; a `primary-dark` block with the stitched ring, a white disc where the tick draws itself, "Money sent", the amount (`font-amount text-hero`) rising into place, and "to Karim H\*\*\* · 01800000003". Under it, the receipt card overlaps the block, then Share and Done. "Money sent" is the title for all four flows. The tick and the rise are the one signature moment; both stop under reduced motion.
- **`ReceiptCard`** (`features/transfer/ReceiptCard.tsx`) is shared by the Sent screen and the receipt page (`/transactions/:trxId`): TrxID, time, fee, "Total paid" signed and red (or "Received +…" in green for money in), the tear line with a notch at each edge, and the **New balance** from `mine.balanceAfter` as the card's hero. Share keeps its fallbacks.
- **Screen transitions:** React's `<ViewTransition>`, in the stable build of React 19.3.1 (exported under its plain name). One shared name, `amount`, wraps the keypad amount and Confirm's total, so the amount morphs from the keypad to Confirm only (Chromium: a 250 ms `::view-transition-group(amount)`). The step changes (Next → Confirm, success → Sent, Back) run in `startTransition`. The Sent amount has no `<ViewTransition>`: it lands with its own rise, the signature moment (decision AH). Into Sent, Chromium runs no view transition at all: the screen switches and the amount rises. Browsers without the API just switch screens. Under `prefers-reduced-motion` the view-transition pseudo-elements get `animation: none`, so nothing moves.
- **Pocket tilt** (`usePocketTilt`): the Home pocket tilts with the phone (`DeviceOrientationEvent`), at most ±6°, only in a secure context (plain-http LAN stays flat), only with reduced motion off (turning it on while Home is open flattens the pocket at once and stops the tilt), and it never asks for permission on load (iOS sends no events without a tap, so the pocket stays flat there).
- **Language toggle:** one pill, not two buttons (§11.1).
- **PIN input:** five boxes in a full-width 5-column grid over one invisible `type="password"` input, so paste and the phone's number pad work and the PIN is never React state. Confirm adds a lock icon beside the label (`lock`).
- **Type scale:** at most four sizes and two weights per screen. The keypad keys are `font-display text-xl font-semibold`; the canvas's larger keys would be a fifth size on the amount screen.

---

## 12. Testing, CI and deployment

Five layers, each run the same way on the laptop (`scripts/check-all.sh`) and on GitHub (CI): server and client unit and integration tests with coverage minimums on the critical code, the design-token check, and end-to-end browser tests against a real API, client and database. A manual workflow repeats the suites to catch flaky tests.

**Server and client tests**
- Unit tests: fee calculation, limit checks, money formatting, trxId generator.
- Integration tests (Supertest + a real Postgres test DB in Docker, `pocketpay_test`; `tests/global-setup.ts` runs `prisma migrate deploy` and refuses a `DATABASE_URL` that doesn't name `pocketpay_test`):
  - auth flow
  - each money flow
  - insufficient balance
  - limit exceeded
  - wrong PIN / lockout
  - registration: duplicate NID or phone, under-18 date of birth, wrong file type, file too large (storage is mocked in tests)
  - customer balance cap
  - idempotent retry returns the same transaction
  - **concurrency test:** fire 20 parallel transfers from one wallet, then check the balance is never negative and reconciliation passes
- **Image storage has three drivers:** tests inject a `MemoryStorage` (nothing leaves the process), local dev uses `LocalStorage` (`STORAGE_DRIVER=local`, files under `server/uploads/`, git-ignored), and production uses Cloudinary (`STORAGE_DRIVER=cloudinary`).
- **The server suite runs one file at a time** (`fileParallelism: false` in `server/vitest.config.ts`): every file shares the one test database and `resetDb()` truncates it before each test, so two files at once would wipe each other's rows. The concurrency tests make their own parallel requests inside one file.
- **The client suite runs at most 3 workers on the laptop** (`maxWorkers` in `client/vite.config.ts`, unless `CI` is set): with one worker per core (16) the 7.1 GB laptop ran out of memory. CI runners (16 GB) use Vitest's default. A test (`vite.config.test.ts`) pins both branches (§15 BE).

**Coverage.** `npm run test:coverage` (server and client; CI and `scripts/check-all.sh` run it in place of `npm test`) runs the whole suite with `@vitest/coverage-v8` and fails if the code that moves money or checks identity loses coverage. Minimums are set per area, on the area's files together (statements / branches / functions / lines, %):

| Package | Area | Minimum |
| --- | --- | --- |
| server (`vitest.config.ts`) | `modules/ledger` | 97 / 95 / 99 / 99 |
| | `modules/transactions` | 99 / 99 / 99 / 99 |
| | `modules/auth` | 97 / 95 / 99 / 98 |
| | `modules/kyc` | 99 / 84 / 99 / 99 |
| | `modules/admin` | 98 / 97 / 99 / 99 |
| | `modules/files` | 99 / 99 / 99 / 99 |
| | `lib/storage/local.ts` | 96 / 99 / 99 / 96 |
| | `lib/httpLogger.ts` | 99 / 99 / 99 / 99 |
| client (`vite.config.ts`) | `lib/money.ts` | 99 / 99 / 99 / 99 |
| | `lib/uuid.ts` | 99 / 99 / 99 / 99 |
| | `lib/dates.ts` | 95 / 94 / 99 / 99 |
| | `features/transfer/` | 97 / 89 / 97 / 98 |
| | `pages/admin/FloatTopUp.tsx` | 95 / 87 / 99 / 99 |
| | `pages/admin/Rules.tsx` | 95 / 90 / 96 / 96 |
| | `api/client.ts` | 99 / 80 / 99 / 99 |

Each is the number measured when it was set, rounded down, minus 1: an honest refactor that moves a line or two still passes, while losing a test file does not (deleting `ledger.service.test.ts` drops the ledger to 79% of statements and fails the run). A minimum is never set above what is measured; raise it when coverage rises (§15 BF). A glob that matches no file would pass silently (Vitest reports nothing for it), so a test in each package (`tests/unit/coverage.config.test.ts`, `vite.config.test.ts`) fails if any glob stops matching a source file. An area with no branches (`modules/files`, `httpLogger.ts`, `uuid.ts`) passes its branch minimum trivially. CI writes the table to the job summary and uploads the HTML report as the `server-coverage` / `client-coverage` artifact.

**End-to-end tests** (`e2e/`, Playwright, Chromium only). Its own package (`@playwright/test` only; it borrows the server's `tsc`, `pg` and `tsx` and the client's `oxlint`). `npm test` in `e2e/` resets the e2e database, then runs Playwright, which starts its own API (port 4100) and Vite (port 5273, its `/api` proxy pointed there by `API_PROXY_TARGET`), so the dev servers on 4000/5173 can stay up. Two projects: **phone** (390×844, touch, mobile) and **desktop** (1280×800). **One worker, locally and on CI:** the specs share one database and change shared state in turn (the Send Money fee, a freeze, a limit), so two at once would see each other's changes; it also keeps the laptop (7.1 GB) to one browser (§15 BI).
- **Its own database, disposable:** `pocketpay_e2e` on the Docker Postgres. `e2e/scripts/db.ts` drops and re-creates it through the `postgres` maintenance database, runs `prisma migrate deploy`, then the seed. It refuses any name that isn't lowercase `[a-z0-9_]`, at most 63 characters, ending in `_e2e` (so never `pocketpay` or `pocketpay_test`), and any URL but a plain `postgres://`/`postgresql://` one with no query string (pg would take the database from `?db=` on a `socket:` URL), with a unit test; it never runs `prisma migrate reset` (§15 BG).
- **Never `server/.env`:** the API, the migrations and the seed get an environment built from scratch (`e2e/config.ts`: only `PATH` and `HOME` from the shell), with throwaway `JWT_SECRET` and `FILE_URL_SECRET` made per run, `STORAGE_DRIVER=local`, `NODE_ENV=development` (so the rate limits are on) and `E2E_RELAXED_LIMITS=true` (§10, §15 BH). `DOTENV_PATH` names a missing file, so `dotenv/config` loads nothing. The API and the seed run in `e2e/.run/` (git-ignored, emptied on every reset; with the server's own tsconfig), so their `uploads/` is there, not in `server/uploads/`.
- **Sessions:** each test that needs a logged-in user logs in through the form and saves its own storage state (`test.use({ as: 'rahim' })`). One state shared by several tests would not survive: the refresh cookie rotates on every page load and an old one presented again ends the session (§10, §15 BL).
- **Helpers:** `holdToSend(page)` presses the hold button past `HOLD_MS`, read from `HoldToSendButton.tsx` (the suite's only fixed wait: the app times the hold with a real timer); `pageAs(browser, baseURL, account)` is a second person in a browser of their own (the admin beside a customer); `apiAs(account)` / `adminApi()` is the API as a demo account, for setup and checks; `balanceOf(account)` reads that account's own `GET /me` (not the admin's API, whose budget the admin pages share); `ruleAt`/`putRule`/`restoreRule` change a rule, `keepRule(path)` and `keepUnfrozen(account)` put shared state back after each test; `testPng()` makes the KYC test images at run time (no real photo, no binary in the repo).
- **The rules every spec follows:** it passes alone (`npm test -- --grep <file>`) and in any order (`--shuffle`); money is checked as balance **deltas**, never absolute numbers, so a spec doesn't depend on what another moved; anything it changes in shared state (a fee, a limit, a freeze) is restored in an `afterEach` hook (`keepRule`, `keepUnfrozen`), pass, fail or timeout (a `finally` in the test body does not run when a test times out); a spec that uses up seed state says so; selectors are roles, labels and accessible names; no fixed sleeps but the hold.
- **The specs** (`e2e/tests/`, both projects unless noted):

| Spec | What it proves |
| --- | --- |
| `smoke` | the login page loads; a demo customer logs in and reaches Home; a saved session opens Home |
| `send-money` | Karim → Rahim ৳500 on the keypad; Confirm shows the ৳5 fee; a short tap sends nothing (no request); the hold sends exactly one; Sent screen; Karim −(amount + fee) and Rahim +amount, exactly the receipt's numbers |
| `fee-changed` | the admin raises the Send Money fee while Rahim is on Confirm: the hold is refused with the new fee and total, the PIN is cleared, nothing moves; the next hold pays at the new fee; the fee is restored |
| `cash-in` | the agent cashes in ৳1,000 to Rahim, free: agent −৳1,000, Rahim +৳1,000 |
| `kyc` (phone only: uses up the seed's two open cases) | the admin approves Jamal through the review page; Nusrat sees the seed's reason, resubmits three generated images, is rejected with a new reason she then sees, resubmits, is approved, and sends money |
| `float-top-up` | a wrong admin PIN is refused with the attempts left and issues nothing; the right one tops the agent up; the dashboard's e-money issued rises by exactly the amount; the transaction's ledger entries sum to ৳0 |
| `freeze` | the admin freezes Karim while he is on Confirm: his payment is refused (`ACCOUNT_NOT_ACTIVE`, status `FROZEN`) with "Your account is frozen. Please contact support." and nothing moves; his sessions end; unfrozen, he logs in and pays; unfrozen again after the test (`keepUnfrozen`) |
| `rules` | on the Cash Out limits: an edit shows before → after and is saved; a daily count above the monthly one gets the server's field error and saves nothing; a page loaded before another admin's save gets the conflict, reloads the current values and shows what was typed; restored after each |
| `language` (phone only, at 360×800) | বাংলা switched on Home carries to Confirm; amounts in Bangla digits; nothing scrolls sideways at 360 px |

- **After every run** a global teardown calls `POST /admin/reconcile`; the run fails unless the ledger reconciles.
- A full run is 25 passed and 3 skipped (the phone-only specs in the desktop project), in about 2 minutes, peaking under 1 GB of memory.

**`scripts/check-all.sh`** runs every check above, one at a time (the laptop has 7.1 GB), stopping at the first failure and printing a summary: server coverage, lint, typecheck; client coverage, lint, typecheck, build; the design-token check; the `flake-summary.mjs` self-check; the workflow guard; the e2e unit tests, lint, typecheck, and last the e2e suite. `scripts/check-all.test.sh` checks its order and that it stops at the first failure.

**CI** (GitHub Actions, `.github/workflows/ci.yml`, on every push and every PR to `main`; superseded runs of a ref are cancelled; `permissions: contents: read`, checkout without persisted credentials; Node from `.nvmrc`; npm cache per lockfile; no repository secrets: the database credentials and test secrets are throwaway values in the workflow and the test configs). Four jobs, each failing on its first failing step:
- **server:** a `postgres:16-alpine` service (`POSTGRES_DB: pocketpay_test`, same user and port as `docker-compose.yml`), `npm ci`, `prisma generate`, `prisma migrate deploy` on the fresh database, lint, typecheck, test with coverage; the coverage table goes to the job summary and the report to an artifact.
- **client:** `npm ci`, lint, typecheck, test with coverage (Vitest's default workers), build; coverage table and artifact as above.
- **tokens:** `design/check-tokens.mjs`, the self-checks of `check-all.sh` and `flake-summary.mjs`, and the workflow guard (`scripts/workflow-guard.test.mjs`): in every workflow, no `run:` step may start in a folder before `actions/checkout` has created it, unless it runs in the workspace root (`.` or `/`); and a step after checkout whose condition can run after a failed checkout (`always()`, `!cancelled()`, `cancelled()`, `failure()`) must also require the checkout's success (`steps.checkout.outcome == 'success'`), or it runs on a checkout that never happened (the flake hunt's table did, after a bad `runs` input). Every checkout in both workflows has `id: checkout`. A job's `defaults.run.working-directory` applies to the steps before checkout too, and GitHub fails such a step ("No such file or directory"); the flake hunt's server job did. The guard reads the workflows with its own narrow YAML reader (no package): it understands block-style YAML only and refuses anything else, so it can't pass on a file it misread.
- **e2e:** a Postgres service, `npm ci` in server, client and e2e, `npx playwright install --with-deps chromium`, the e2e unit tests, lint and typecheck (Playwright strips types without checking them), then `npm test` in `e2e/` against `pocketpay_e2e`, which the reset script creates through its `_e2e` guard (`E2E_DATABASE_URL`). One worker, a 20-minute global timeout (Playwright) and a 30-minute job timeout.
- **The e2e failure artifact** (on failure only, kept 7 days; §15 BJ). The repo is public, so anyone signed in to GitHub can download artifacts, and a failing run leaves files that hold secrets. Checked on a deliberately failing run: the storage-state files (`test-results/*/<role>.json`) hold the `pp_rt` refresh cookie; the traces (`trace.zip`, and the report's copies in `playwright-report/data/*.zip`) hold JWTs and cookies in their network log and a copy of `fixtures.ts` with the PIN; `error-context.md` (and its copy `data/*.md`) shows a typed PIN in clear in its page snapshot; and the HTML report's own embedded data titles fill steps with their value (`Fill "48213"`). So `e2e/scripts/failureArtifact.ts` stages an allow-list only: the report's `index.html`, with the PIN and every full phone number (`01` + 9 digits; the demo ones are public, but no full phone goes in an artifact) masked with `•` in its embedded data, and its screenshots (`data/<sha1>.png`, where a typed PIN shows as dots; the only numbers on screen are the seeded demo accounts, which the login page lists to everyone). It then scans every staged file, decoding the report's data, for the PIN, a phone number, a JWT and `pp_rt`, and on any hit stages nothing and fails the step, so nothing is uploaded. No traces in CI artifacts; re-run a failing spec locally for its trace. The job log is public too: no spec prints a response body that holds a token.

**Flake hunt** (`.github/workflows/flake-hunt.yml`, manual only: Actions → Flake hunt → Run workflow, offered by GitHub only once the file is on `main`, with `runs`, 1–20, default 10, checked before anything runs; §15 BK). Two jobs, named `flake-hunt (server)` and `flake-hunt (e2e)` so they never pass for CI's required checks, each with its own Postgres: the server suite N times and the e2e suite N times (each run from a fresh reset), each carrying on past failures and writing a JSON report and the exit code per run. `scripts/flake-summary.mjs` turns them into a table in the run's summary: every test that failed, the runs it failed in, and how many; a run that crashed before writing its report (or cut it off), a run that exited non-zero with every test passed (Vitest's unhandled errors are not in its report), a test file that failed to load and an e2e run-level error (the reconcile teardown, a web server) are listed too. A job with any failure ends red; the table is written even when the job hits its timeout. No artifacts; the input reaches the scripts through `env`, never pasted into them. Locally in Phase 8, before the workflow existed: the server suite 5 times in Task 1 and 5 times in Task 6, the e2e suite 3 times in Task 5 and 3 in Task 6; no intermittent failure.

**Open items for later phases** (found while building Phase 8; not fixed in it):
- Phase 9:
  - The e2e API listens on all interfaces, like the dev API. Bind it to `127.0.0.1` (a `HOST` setting).
  - `e2e/scripts/db.ts` drops and creates the e2e database as the Postgres superuser. Give it a role with `CREATEDB` only (a Docker init change).
  - `ConsoleOtpProvider` prints the OTP outside production. No e2e spec requests an OTP, but one that did would put the code in the public CI log. Print it only in `development`.
  - `Cross-Origin-Resource-Policy` for split-domain images (§10): `/api/v1/files/*` needs `cross-origin` or `same-site` if the API and the client end up on different domains.
  - The zip reader in `e2e/scripts/failureArtifact.ts` has no output size cap. Its input is the runner's own report and it fails closed, but a cap is cheap.
- Later: `modules/me/photo.service.ts` (the profile photo change) has no coverage minimum. Measured 84.8% statements, 71.4% branches. Add tests for its uncovered branches, then a minimum.

**Docker**
- `docker-compose.yml` runs Postgres locally.
- The API has a `Dockerfile` for production.

**Deployment** (proposal; check free-tier terms at Phase 10):
- Frontend → Vercel
- API → Render or Railway
- Postgres → Neon or Supabase
- Images → Cloudinary (free tier)
- Migrations run on deploy; the seed script creates the demo data.
- Free API hosts may sleep when idle, so the README warns that the first request can take a few seconds.

**Production notes**
- Rate limits use an in-memory store: counters reset on restart and aren't shared across instances. With more than one instance, use a shared store (Phase 9).
- Bangladeshi mobile networks use CGNAT (many users share one IP). The money and lookup limits are already per user (Phase 5), so this now applies **only to the login/OTP limits**, which run before anyone is known. Before real use, key those by IP + phone with a more generous per-IP limit (Phase 9).
- **Limit windows and `created_at` use the app server's clock** (Prisma stamps `created_at`; the guard reads the same clock for the Dhaka day and month). With more than one API instance, keep their clocks synced (NTP).
- **Every PIN check holds a pool connection during bcrypt** (70–100 ms), because it runs under the user's row lock (§10). One user's parallel requests queue in memory and hold at most one connection (per API instance), but a burst of logins or money requests from **many** users can still take all of the pool's connections (about 10), and other requests then wait (up to `maxWait`, 5 s, before failing). Before real use, watch the pool size under load and consider a per-phone login limit (Phase 9).
- **`SYSTEM_FEES` is one hot row.** Every fee-bearing transfer (Send Money above ৳100, Cash Out) posts to it, so `postTransaction` locks it, which serializes those transfers platform-wide, guard queries included. Fine at demo scale. v2 options: split the fees wallet into several shards (pick one per transfer; reconciliation sums them), or collect fees asynchronously (post the fee to a per-transfer pending entry and sweep it into `SYSTEM_FEES` in batches).

---

## 13. Git workflow

- `main` always works and deploys. Each phase is done on a branch: `feat/auth`, `feat/ledger`, `chore/ci`, and so on.
- Commit style is Conventional Commits: `feat:`, `fix:`, `chore:`, `docs:`, `test:`, `refactor:`.
- Each phase ends with a **pull request** into `main`: a short description, screenshots for UI changes, and a green CI run. Then merge.
- Never commit `.env`, `node_modules` or build output.

---

## 14. Build phases

| # | Phase | Status | Done when… |
|---|---|---|---|
| 1 | Design doc + ER diagram | Done | This doc is approved and committed; the ERD is in `docs/diagrams/` |
| 2 | Repo setup | Done | client + server scaffolded; TS, ESLint, Prettier; Docker Postgres runs; `/health` returns OK; README skeleton |
| 3 | Auth + registration + uploads | Done | 4-step registration with NID + 3 image uploads to Cloudinary, login, refresh, logout, PIN lockout, role guard; tests pass |
| 4 | Wallet + ledger | Done | Prisma schema migrated; seed creates system wallets, admin and demo users; ledger service + reconciliation; tests pass |
| 5 | Money flows | Done | Send Money, Cash In, Cash Out, Payment, preview, idempotency, limits, fees; concurrency test passes |
| 6 | Frontend screens | Done | All customer, agent and merchant screens connected to the API; works on phone-sized screens; Profile screen with change PIN (PATCH /auth/pin) and change profile photo (PUT /me/photo), including their API endpoints |
| 7 | Admin panel + KYC review | Done | All admin pages working; KYC review with signed image URLs, approve/reject/resubmit end-to-end |
| 8 | Tests + CI | Done | Coverage of the critical paths; GitHub Actions green on PRs. Coverage minimums on the money and identity code, 8 end-to-end flows plus a smoke spec on phone and desktop (2 phone-only), a manual flake hunt (§12) |
| 9 | Docker + production config |  | API Dockerfile; env validation; production logging; CORS/cookies set for the real domains |
| 10 | Deploy |  | Live frontend + API + DB; demo accounts work on the live link |
| 11 | README polish |  | Screenshots/GIF, architecture + ERD images, "how money is kept safe" section, setup steps, live link |

---

## 15. Decisions

**Agreed in review (2026-11-23):**
1. Money stored as integer poisha; amounts sent as strings in JSON.
2. Double-entry ledger, plus a cached balance updated in the same DB transaction.
3. Row locks taken in ascending wallet-id order, using raw SQL inside a Prisma transaction.
4. Mock OTP behind an interface; no real SMS in v1.
5. The admin exists only through the seed script.
6. **Registration requires a 10-digit NID along with the phone number.**
7. **Image upload in v1:** NID front, NID back and selfie at registration, plus a changeable profile photo.
8. **Fees and limits modelled on bKash's published values** (§6.3–6.4).
9. **Professional orange & white colour palette** (§11).
10. Access token in memory + rotating refresh token in an httpOnly cookie.
11. TanStack Query + Zustand on the frontend.
12. Separate `client/` and `server/` packages (no monorepo tooling).
13. Agent commission comes out of the cash-out fee.
14. Demo login buttons on the login page for recruiters.

**New calls I made for the v2 changes (please check):**
- A. Accounts start as `PENDING_KYC`: they can log in but can't move money until an admin approves. `KYC_AUTO_APPROVE` applies to customers only on the live demo.
- B. Only 10-digit NIDs are accepted, as requested. Older 13- and 17-digit NIDs are rejected.
- C. Users must be 18 or older.
- D. Images are stored in Cloudinary. KYC images are private with 5-minute signed URLs; the profile photo is public.
- E. Images: 10 MB max (shrunk on the phone before upload), JPEG/PNG/WebP, re-encoded to WebP and EXIF stripped.
- F. Agent commission is 0.40% of the cash-out amount (my assumption; no public figure found).
- G. Customer wallet balance is capped at ৳5,00,000, as bKash does.
- H. "Priyo Agent" discounted cash-out (bKash charges ৳13.95 per ৳1,000 up to ৳50,000 a month) is left for v2.

**Phase 4 build (2026-11-24):**
- I. **Row locks + DB guards instead of optimistic versioning.** `wallets.version` is dropped. Wallets are locked with `SELECT … ORDER BY id FOR NO KEY UPDATE` (§8.4), so concurrent operations on a wallet wait instead of failing and retrying. The database guards in §8.5 refuse negative, unbalanced or edited ledger data even if the code has a bug.

**Phase 5 build (2026-11-25):**
- J. **Limits count against the customer in every flow:** the sender for Send Money, Cash Out and Payment, the receiving customer for Cash In. Agents and merchants have no period limits. Limits count the amount, not amount + fee (§6.4).
- K. **The receiver must be ACTIVE.** Checked before the PIN and re-read inside the guard: a frozen or pending account can't receive money.
- L. **One PIN lockout for login and money:** the same counter, 3 attempts, 30 minutes.
- M. **No audit row per money movement.** The `transactions` row is the immutable record; the audit log keeps the security events (failed PINs, lockouts).
- N. **Merchants are shown by shop name**, unmasked, because it is a public business name. People are shown by masked name ("Rahim U***"), system wallets as "PocketPay".
- O. **PIN checks are serialized per user with a row lock instead of an attempt claim.** The first version claimed one of the 3 attempts before bcrypt; more than 3 parallel requests with the right PIN then got `423 ACCOUNT_LOCKED` naming a lock that didn't exist. The row lock keeps "at most 3 compares" for parallel guesses and lets parallel right PINs all pass (§10).
- P. **Money and lookup rate limits are per user**, not per IP, because of CGNAT (§10, §12). Login and OTP stay per IP.
- Q. **The preview only checks things about the caller.** It already skipped the receiver's cap; it now also skips a Cash In customer's limits, and the POST refuses those with `RECEIVER_LIMIT_EXCEEDED` and no details. Before, `LIMIT_EXCEEDED { used }` told any agent a customer's Cash In totals (§8.4, §10).
- R. **One user's PIN checks queue in memory before the row lock**, so their waiting requests hold no DB connection (§10).

**Phase 6 build (2026-11-25):**
- S. **One pull request for the whole phase**, **no mockups** (the design came from `design/TASTE.md` and a screenshot-and-measure design loop), and **English + Bangla** from the start.
- T. **The live demo shows the OTP on screen** whenever the server sends `devOtp` (not only in dev builds), because the demo has no SMS gateway.
- U. **The phone's own numeric keypad** (`inputMode="decimal"`) for amounts instead of an on-screen keypad. The PIN is five boxes over one hidden password input, so the PIN is never React state.
- V. **Registration token in React state only**, never storage or the URL: a reload restarts registration.
- W. **History filters by type and Dhaka date range, with a "Load more" button** (keyset cursor). The type list shows only the types the user's role can be part of.
- X. **OTP "Resend"** waits for the server's `resendInSeconds`, and restarts its countdown from `retryAfterSeconds` on `OTP_COOLDOWN`.
- Y. **Change photo uploads as soon as a photo is picked**; Change PIN is its own page and logs out the user's other devices (the server revokes their sessions).
- Z. **A page's load error is an inline alert, not a toast** (§11), so a failed balance or list doesn't vanish after a few seconds.

**Phase 6b, the Kantha redesign (2026-11-26):**
- AA. **Hold to send instead of a tap** on Confirm (§11.3): a 1.2 s hold by touch, mouse or Enter/Space, and only a completed hold submits. A money action now takes a deliberate gesture, so a stray tap can't pay. The Idempotency-Key rules are unchanged. This also replaces U's phone keypad with an on-screen `৳` keypad (a physical keyboard still types).
- AB. **"Money sent" is the Sent title for all four flows** (it was "Successful"). The person on that screen has always sent money, so it is true for Cash Out, Payment and Cash In too.
- AC. **"Total paid" is signed and red** (`−৳505.00`), where the canvas shows a plain `৳505.00`; money in reads **"Received +৳…" in green**. It follows the sign rule (the sign carries the meaning, colour backs it up), and red can't sit on the orange hero.
- AD. **`<ViewTransition>` instead of CSS-only transitions**, because it is in the stable React 19.3.1 build. It gives a real shared amount from the keypad to Confirm (Sent uses the rise instead, see AH); browsers without the View Transitions API just switch screens, and reduced motion turns it off.
- AE. **Fontsource Anek Bangla + Hind Siliguri replace Noto Sans Bengali.** Both cover Latin and Bangla, so English and বাংলা share one look; Anek's width axis gives the narrow amounts. The cost is that an English-only visit now downloads fonts too.
- AF. **A global `jest.advanceTimersByTime` shim in `client/src/test/setup.ts`.** Testing Library moves fake timers only through a global `jest` (its `asyncWrapper` and `waitFor` look for one), and vitest has none. Without it, every user-event call in the hold tests waited forever on a frozen clock. With the shim the clock moves only when a test moves it, so the hold boundary is exact (1199 ms sends nothing, 1200 ms sends). It has no effect while timers are real.
- AG. **History filters are chips that scroll sideways** (a fieldset of radio chips): a customer's five types don't fit at 390px. The canvas has no History screen.
- AH. **The amount doesn't morph into Sent; it rises instead.** When the morph ran, the Sent amount was still invisible (the rise holds it at `opacity: 0` for its 500 ms delay), so Confirm's total flew up and faded into nothing, then the amount rose on its own. The two cancel out, so one had to go, and the rise is TASTE's one signature moment. The numbers differ too (৳505.00 total → ৳500.00 sent), so a morph between them read oddly anyway.
- AI. **Preview has its own rate limit, 60 a minute per user**, though the Phase 6b plan said "no server changes". The keypad's fee line calls preview on every settled amount (after a 500 ms settle, cached for 60 s), so sharing the money POSTs' 30 a minute was too tight: a few edited amounts could use up the budget the payment itself needs. The trade-off is accepted on purpose: a preview returns the receiver's name, masked, the same as the lookup, so one account can now resolve up to 30 (lookup) + 60 (preview) = 90 numbers a minute, up from 30 + 30 shared with sends. It is masked names only, per user, after `requireAuth`. To be revisited in Phase 9's rate-limit review.
- AJ. **Hold to send works with TalkBack; no separate tap path for screen readers.** TalkBack's double tap and hold sends: tested on an S24 Ultra in Samsung Internet on 2026-11-26. So the button keeps no `onClick`, and a screen-reader user sends with the same deliberate gesture as everyone else.

**Phase 7a, admin KYC review, users and the audit log (2026-11-27):**
- AK. **Approval only through KYC review.** `PATCH /admin/users/:id/status` takes `FREEZE` and `UNFREEZE` only; an account becomes `ACTIVE` from `PENDING_KYC` only by approving its latest `PENDING` submission (`PATCH /admin/kyc/:id`). One path means an approval always has a reviewed submission, a reviewer and an audit row behind it.
- AL. **A freeze revokes every refresh token** in the same transaction, so the frozen user is out within one access-token life (≤ 15 minutes, read-only) and can't move money at all (the money guard re-reads the status). Access tokens stay stateless; no per-request status lookup was added.
- AM. **Local storage signs its own links with an HMAC** (`FILE_URL_SECRET`, 300 s, `/api/v1/files/private/*`) instead of `501 Not implemented`. Dev and a Cloudinary-less demo can show KYC images with the same rules as Cloudinary's signed URLs. Cloudinary is unchanged.
- AN. **Two new demo KYC accounts:** Jamal Uddin (`01800000006`, AGENT, one `PENDING` submission) and Nusrat Jahan (`01800000007`, CUSTOMER, `REJECTED` with "The NID photo is blurry…"), PIN `48213`, no money. The other 4 demo users get an `APPROVED` submission, only if they have none yet (the seed stays re-runnable). The live demo's queue will get used up by visitors; a scheduled re-seed of these two is a Phase 10 question.
- AO. **KYC audit rows target the user** (`targetType: 'user'`, `targetId: userId`), with the submission id in the metadata, so "the last 10 audit rows about this user" includes KYC views and decisions.
- AP. **The freeze ∥ unfreeze test asserts a serial outcome, not "at most one change".** With a correct lock, an unfreeze that waits behind a freeze legitimately succeeds afterwards (two serial changes), so the plan's wording couldn't hold. The test accepts only "freeze only → FROZEN" or "freeze then unfreeze → ACTIVE", with matching audit rows. Because an unfreeze can never win against an `ACTIVE` row, that test can't catch a missing lock, so a **freeze ∥ freeze** test (10 rounds, one 200 and one 409 each) was added, and it does.
- AQ. **No refetch on window focus or reconnect for the KYC detail.** Each fetch writes a `KYC_VIEWED` row, so a refetch on every tab switch or reconnect would record views nobody made. An expired link is still handled: the first image error refetches the detail once per visit.
- AR. **Testing Library waits 3 s, not 1 s** (`asyncUtilTimeout: 3000` in `client/src/test/setup.ts`). Under load (the GNOME file indexer plus 25 test files) the default 1 s `waitFor` timed out in random, unrelated tests. 3 s still fails a hung test quickly; a test that passes doesn't wait longer.
- AS. **KYC images are shown whole, never cropped:** `object-contain` on `surface-sunken` in a fixed box: 3:2 tiles with padding (a rounded `overflow-hidden` tile cut the image's corners), and full size 3:4 on a phone (a portrait selfie gets twice the room of 3:2) and 3:2 from `lg`. On a short screen the full-size box shrinks and the image still fits.
- AT. **The admin app bar is sticky on phones**, unlike the customer app bar: the admin has no bottom nav, so the menu button must stay in reach on a long page (the KYC review is about 1,640px tall at 390px).
- AU. **The users search is `POST /admin/users/search`, not `GET /admin/users?q=`** (Phase 7a review, R1). The 7a plan both banned the full NID from URLs and specified an exact-NID match in `?q=`; the URL rule wins. Hosting access logs keep full URLs, beyond the app's own query-string-free request log. The search reads and changes nothing, so a POST is not RESTful in the strict sense; that is the accepted cost. All fields moved to the body (not only an NID-shaped `q`), so there is one way to search and the client can't pick the wrong one. The client query uses `gcTime: 0`, so results that an NID matched leave the cache when the admin leaves Users. `GET /admin/users/:id` is unchanged (an id, not an NID).
- AV. **Two 7b admin endpoints are POSTs, not the GETs first listed in §9** (Phase 7b plan). The transactions search is `POST /admin/transactions/search`, for the same reason as AU: a phone may be in it, and a phone never goes in a URL. The reconcile is `POST /admin/reconcile`: it is read-only on the ledger, but it runs a full-ledger check and audits it (`RECONCILE_RUN`), so it must never be a GET that a browser, proxy or prefetch could repeat or cache. It has its own limit, 6 a minute per admin.

**Phase 7b, admin money: dashboard, transactions, float top-up, fees and limits, reconcile (2026-12-09):**
- AW. **The fee the customer saw is the fee charged: `expectedFee` and `409 FEE_CHANGED`.** Rules change at runtime now, so every money POST carries the fee shown on Confirm (poisha string, required). The check is the guard's first step: after the PIN, so a correct PIN is never counted as a failure (the counter resets, then `FEE_CHANGED`); after the replay check, so a replay of a committed payment still returns its original receipt. The client stays on Confirm with the new fee and total, keeps the Idempotency-Key (amount and receiver are unchanged) and clears the PIN.
- AX. **The float top-up is confirmed with a dialog plus the admin's own PIN**, not hold to send: the admin creates e-money, so it takes the PIN with the same lockout as everyone (3 wrong → the admin is locked, login too). The Idempotency-Key is made when the dialog opens, kept across a retry, and new for a new agent or amount.
- AY. **The top-up's audit row is written after the commit, not in the ledger transaction** (`FLOAT_TOPPED_UP`, never on a replay). Accepted gap: a crash between the commit and the audit write leaves a top-up with no audit row; the `transactions` row still records the admin (`initiated_by`) and the time. Closing it needs `postTransaction` to take an in-transaction hook; marked `shortcut:` in `float.service.ts`.
- AZ. **Rule edits are compare-and-set on `{ before, after }`** under a `FOR UPDATE` row lock: any difference from `before` → `409 RULE_CHANGED` with the current row, so nothing is overwritten silently. An unchanged `after` writes and audits nothing. The parallel-edit test is **deterministic**: it holds a `FOR SHARE` lock on the row, fires both PUTs, waits until both are blocked, then releases. Removing the `FOR UPDATE` or the compare makes it fail every time (a timing-only version passed without the lock).
- BA. **A fee or limit change applies to the next request; a running request keeps what it read; the cap is read under the lock.** Fees and limits are read once before the PIN (and the fee the user saw is checked, AW). The customer balance cap is read in the guard under the wallet locks, so a cap edit applies to any request that hasn't taken them. Both boundaries have a test that holds the wallet lock while an edit commits.
- BB. **The dashboard's "Volume today" leaves out float top-ups**: a top-up creates e-money, it isn't money users moved. The count and the per-type table still include them.
- BC. **Rules validation issues carry a stable `code`** (`NOT_POISHA`, `PERCENT_OUT_OF_RANGE`, `COUNT_OUT_OF_RANGE`, `COMMISSION_NOT_CASH_OUT`, `COMMISSION_ABOVE_FEE`, `FLAT_AND_PERCENT`, `ABOVE_HIGHER_LIMIT` with `than`, `NOT_POSITIVE`; `docs/api.md`). The client translates the code and never reads the English `message`, so rewording a message can't silently turn a translated error into "Check this value". An unknown code shows that generic text.
- BD. **The Transactions table starts at `xl` (1280px), not `lg`.** Its 8 columns need about 850px; at 1024 the content column is 705px and the table ran out of its card. Below `xl` it is the card list; every other admin table keeps `lg`.

**Phase 8, tests and CI (2026-12-12):**
- BE. **The client suite runs at most 3 workers on the laptop, the default on CI** (`maxWorkers: process.env.CI ? undefined : 3`). With one worker per core (16) the 7.1 GB laptop ran out of memory; GitHub's 16 GB runners don't need the cap, and GitHub always sets `CI`. A test pins both branches. The server suite was already one file at a time, for its shared database (§12).
- BF. **Coverage minimums sit just below what was measured, with a guard on their globs.** Each is floor(measured) − 1 per metric, on an area's files together, never above the real number: losing a test file fails the run, while a refactor that moves a line or two doesn't. Vitest passes a threshold glob that matches no file without a word, so a minimum could stop applying after a rename; a test in each package fails when any glob stops matching a source file. Raise a minimum when coverage rises.
- BG. **The e2e reset only touches a database whose name ends in `_e2e`.** It drops and re-creates the database on every run, so the guard is in the script, not in a convention: lowercase `[a-z0-9_]`, at most 63 characters (Postgres truncates longer names), a plain `postgres://` URL with no query string (a `?db=` would connect elsewhere). `pocketpay` and `pocketpay_test` are refused. Unit-tested.
- BH. **`E2E_RELAXED_LIMITS` raises the login, OTP and admin limits, and `config/env.ts` refuses it unless the raw `NODE_ENV` is `development` or `test`.** The suite logs in through the form for every test, so the real limits would refuse it. Checking the raw value matters: an unset `NODE_ENV` defaults to development in the app, and a production host with no `NODE_ENV` must still refuse the switch. Every other limit is unchanged, and the e2e API runs with `NODE_ENV=development` so the real limiters stay in the path.
- BI. **One Playwright worker on CI too**, not the default. The specs share one database and change shared state in turn (a fee, a freeze, a limit), so parallel workers would see each other's changes. Cost: about 2 minutes per run.
- BJ. **The e2e failure artifact is an allow-list, scrubbed and then scanned**, because the repo is public and any signed-in GitHub user can download artifacts. Traces, storage state and `error-context.md` hold tokens, cookies or the typed PIN, so they never leave the runner; only the HTML report (PIN and phone numbers masked) and its screenshots are uploaded, and only if a scan finds none of the PIN, a phone, a JWT or `pp_rt`. Kept 7 days. For a trace, re-run the spec locally.
- BK. **The flake hunt is a manual workflow, not part of CI.** Ten runs of both suites take about 30 minutes with the two jobs in parallel (about 50 runner-minutes, estimated from local run times); on every push that would slow every PR for a question asked now and then. `runs` is limited to 1–20 and reaches the script through `env`.
- BL. **One UI login per test, not one saved session per role.** The refresh cookie rotates on every page load, and a rotated cookie presented again more than 10 s later revokes the whole session family (§10), so a session shared between tests logs the later ones out. Each test logs in through the form and keeps its own storage state. Cost: about 1 s per test, which the relaxed login limit (BH) allows.

## 16. Left to the builder
- Exact component styling within the §11 palette (decided in Phase 6).
- Exact pagination size, toast library and icon set.
- Final hosting choice between equivalent free tiers (Phase 10).
