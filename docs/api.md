# PocketPay API (v1)

Auth, registration and sessions; change PIN and profile photo; wallets, money flows, history and receipts;
KYC status and resubmit; signed KYC image links; the admin KYC review, users and audit log.

Base URL: `http://localhost:4000/api/v1` in local dev. Every example uses **fake data**
(phone `01700000000`, NID `1234567890`). Never send a real NID to a demo server.

## Conventions

**Response shape.** Every JSON response is one of:

```json
{ "success": true, "data": { "…": "…" } }
{ "success": false, "error": { "code": "SOME_CODE", "message": "Human-readable text", "details": {} } }
```

`details` appears only on the codes that say so in the [error-code table](#error-codes).

**Digits.** Phone, NID, PIN and OTP fields accept ASCII digits or Bangla digits (`০১৭…`);
the server converts Bangla to ASCII before validating.

**Tokens.**

| Token | Where it lives | Lifetime | Sent as |
|---|---|---|---|
| Registration token | client memory, during sign-up only | 15 min, single use | `Authorization: Bearer <token>` on `register/complete` |
| Access token | client memory (never localStorage) | 15 min | `Authorization: Bearer <token>` |
| Refresh token | `pp_rt` cookie: `HttpOnly`, `SameSite=Lax`, `Path=/api/v1/auth`, `Secure` in production | 7 days, **rotated on every use** | sent by the browser automatically to `/auth/*` |

The three token types are not interchangeable: a registration token used as an access token
gets `401 UNAUTHENTICATED`.

**Rate limits** (`RateLimit` / `RateLimit-Policy` headers, draft-8):

| Endpoint | Limit | Counted per |
|---|---|---|
| `POST /auth/register/request-otp` | 5 per 15 minutes | client IP |
| `POST /auth/login` | 10 per 15 minutes | client IP |
| `PATCH /auth/pin` | 5 per 15 minutes | **user** |
| the 4 money POSTs | 30 per minute, one budget for all four | **user** |
| `POST /transactions/preview` | 60 per minute, its own budget | **user** |
| `GET /wallets/lookup` | 30 per minute | **user** |
| `POST /kyc/resubmit` | 5 per hour | **user** |
| every `/admin/*` route | 120 per minute, its own budget | **user** (the admin) |
| `GET /files/private/*key` | 300 per minute, its own budget | client IP (no login on this route) |

The PIN-change, money, preview, lookup, resubmit and admin limits count per signed-in user, not per IP: on Bangladeshi mobile
networks many phones share one IP (CGNAT).

Over the limit: `429 RATE_LIMITED`.

## The user object (`PublicUser`)

Returned by registration, login, refresh and `/me`. It never contains the full NID, the PIN
hash or the date of birth.

```json
{
  "id": "6f1c2a7e-3b4d-4e5f-8a9b-0c1d2e3f4a5b",
  "phone": "01700000000",
  "name": "Test User",
  "role": "CUSTOMER",
  "status": "PENDING_KYC",
  "shopName": null,
  "nidMasked": "*******890",
  "profilePhotoUrl": "/uploads/profile/6f1c2a7e-…/1d2e….webp",
  "kycStatus": "PENDING"
}
```

- `role`: `CUSTOMER` · `AGENT` · `MERCHANT` · `ADMIN`
- `status`: `PENDING_KYC` · `ACTIVE` · `FROZEN` · `REJECTED`. Only `ACTIVE` accounts can send or
  receive money.
- `kycStatus`: status of the latest KYC submission (`PENDING` · `APPROVED` · `REJECTED`), or `null`.
- `shopName`: merchants only, otherwise `null`.

---

## Registration (4 steps)

### 1. `POST /auth/register/request-otp`

Sends a 6-digit code to the phone. **Auth:** none. **Rate limit:** 5 / 15 min.

```json
{ "phone": "01700000000" }
```

**200**

```json
{ "success": true, "data": { "expiresInSeconds": 300, "resendInSeconds": 60, "devOtp": "482913" } }
```

`devOtp` is present only when the server runs with `OTP_DEV_ECHO=true` (dev and demo; there is
no real SMS gateway yet).

| Error | When |
|---|---|
| `400 VALIDATION_ERROR` | phone isn't `01XXXXXXXXX` (no `+88`, no spaces) |
| `409 PHONE_TAKEN` | an account already uses this phone |
| `429 OTP_COOLDOWN` | a code was sent less than 60 s ago. `details: { retryAfterSeconds }` |
| `502 OTP_SEND_FAILED` | the code couldn't be sent. Nothing is kept, so **retrying immediately is safe** (no cooldown) |
| `429 RATE_LIMITED` | more than 5 requests in 15 minutes from this IP |

### 2. `POST /auth/register/verify-otp`

Checks the code and returns a registration token. **Auth:** none.

```json
{ "phone": "01700000000", "code": "482913" }
```

**200**

```json
{ "success": true, "data": { "registrationToken": "eyJhbGciOiJIUzI1NiIs…", "expiresInSeconds": 900 } }
```

| Error | When |
|---|---|
| `400 VALIDATION_ERROR` | bad phone, or the code isn't 6 digits |
| `400 OTP_EXPIRED` | no code was requested, it expired (5 min), or a newer code replaced it |
| `400 OTP_INVALID` | wrong code. `details: { attemptsLeft }` |
| `429 OTP_LOCKED` | 5 wrong attempts: request a new code |

### 3 + 4. `POST /auth/register/complete`

Creates the account with identity details, 3 photos and a PIN, and logs the user in.
**Auth:** `Authorization: Bearer <registrationToken>`, checked **before** the upload is read.
**Body:** `multipart/form-data`.

| Field | Rules |
|---|---|
| `name` | 2–60 characters (trimmed) |
| `dateOfBirth` | `YYYY-MM-DD`, a real date, 1900 or later, 18+ by today's date in Asia/Dhaka |
| `nidNumber` | exactly 10 digits, not already registered |
| `role` | `CUSTOMER`, `AGENT` or `MERCHANT` |
| `shopName` | 2–80 characters, **required for `MERCHANT`**, ignored for other roles |
| `pin`, `confirmPin` | 5 digits, equal; not one digit repeated (`11111`) and not a run (`12345`, `54321`) |
| `nidFront`, `nidBack`, `selfie` | files: JPEG, PNG or WebP (checked by content, not file name), max 10 MB each |

```bash
curl -X POST http://localhost:4000/api/v1/auth/register/complete \
  -H "Authorization: Bearer $REG_TOKEN" \
  -F name="Test User" -F dateOfBirth=1995-06-15 -F nidNumber=1234567890 \
  -F role=CUSTOMER -F pin=48213 -F confirmPin=48213 \
  -F nidFront=@front.jpg -F nidBack=@back.jpg -F selfie=@selfie.jpg \
  -c cookies.txt
```

**201**, plus `Set-Cookie: pp_rt=…; Path=/api/v1/auth; HttpOnly; SameSite=Lax`

```json
{ "success": true, "data": { "user": { "…PublicUser…": "" }, "accessToken": "eyJhbGciOiJIUzI1NiIs…" } }
```

The images are re-encoded to WebP (max 1600 px wide, EXIF/GPS stripped) and stored privately;
the selfie also becomes the public 512×512 profile photo. New accounts are `PENDING_KYC`
(except customers when the server runs with `KYC_AUTO_APPROVE=true`, then `ACTIVE`).

| Error | When |
|---|---|
| `401 REGISTRATION_TOKEN_INVALID` | missing, expired, garbage or already-used token. Two submissions with the same token create **one** account; the other gets this (or a 409) |
| `413 FILE_TOO_LARGE` | an image is over 10 MB |
| `400 VALIDATION_ERROR` | a field breaks a rule above (`details: [{ path, message }]`), or the upload itself is malformed: an unknown file field or too many files (`details: { field, reason }`) |
| `400 MISSING_FILE` | one of the 3 images is missing. `details: { field }` |
| `415 UNSUPPORTED_FILE_TYPE` | not JPEG/PNG/WebP (e.g. an iPhone HEIC photo or a renamed `.txt`), damaged, or over 50 megapixels |
| `409 PHONE_TAKEN` / `409 NID_TAKEN` | already registered (also caught if another sign-up wins a race) |
| `502 UPLOAD_FAILED` | the photos couldn't be stored. Nothing was saved and the token is still valid, so **retrying with the same token is safe** |

---

## Sessions

### `POST /auth/login`

**Auth:** none. **Rate limit:** 10 / 15 min.

```json
{ "phone": "01700000000", "pin": "48213" }
```

**200**, plus a new `pp_rt` cookie (a new session)

```json
{ "success": true, "data": { "user": { "…PublicUser…": "" }, "accessToken": "eyJhbGciOiJIUzI1NiIs…" } }
```

`PENDING_KYC` and `REJECTED` users can log in (to see their status); `FROZEN` users can't.

| Error | When |
|---|---|
| `400 VALIDATION_ERROR` | bad phone, or the PIN isn't 5 digits |
| `401 INVALID_CREDENTIALS` | unknown phone or wrong PIN (same message for both). For a wrong PIN, `details: { attemptsLeft }` |
| `423 ACCOUNT_LOCKED` | 3 wrong PINs lock the account for 30 minutes, **even for the right PIN**. `details: { lockedUntil }` (ISO time) |
| `403 ACCOUNT_FROZEN` | right PIN, but an admin froze the account |
| `429 RATE_LIMITED` | more than 10 logins in 15 minutes from this IP |

### `POST /auth/refresh`

Swaps the refresh cookie for a new one (rotation) and returns a new access token. Call it when
an API call returns `401 UNAUTHENTICATED`, or on app start. **Auth:** the `pp_rt` cookie (no body).

**200**, plus a new `pp_rt` cookie (the old one stops working)

```json
{ "success": true, "data": { "user": { "…PublicUser…": "" }, "accessToken": "eyJhbGciOiJIUzI1NiIs…" } }
```

| Error | When | Cookie |
|---|---|---|
| `409 REFRESH_IN_PROGRESS` | another refresh with the same cookie (e.g. a second tab) won a moment ago | **left alone**: the winner already set the new cookie. **Retry the refresh once**; it will use the new cookie |
| `401 REFRESH_TOKEN_INVALID` | no cookie, unknown, expired (7 days), logged out, or reused (below) | **cleared** |
| `403 ACCOUNT_FROZEN` | the account was frozen since login | **cleared** |

**Reuse detection.** Each refresh token works once. Presenting one that was already rotated
means someone kept a copy, so the server revokes **every** token in that session, including
the newest, and the user has to log in again. A 10-second grace window keeps this from firing
on a normal race: a rotated token presented within 10 s of its rotation gets
`409 REFRESH_IN_PROGRESS` instead, and nothing is revoked.

**Client rule:** let only one refresh run at a time; on `409` retry once; on any other refresh
error, go to the login screen.

### `POST /auth/logout`

Ends this session. **Auth:** the `pp_rt` cookie (optional).

**204** (no body). The refresh token is revoked and the cookie cleared. Calling it with no or
an unknown cookie also returns 204. The access token stays valid until it expires (15 min),
so the client drops it from memory.

### `GET /me`

The signed-in user and their wallet. **Auth:** `Authorization: Bearer <accessToken>`.

**200**

```json
{
  "success": true,
  "data": {
    "user": { "…PublicUser…": "" },
    "wallet": { "id": "0b6e4c1a-9d2f-4e3b-8a7c-5f1e2d3c4b5a", "type": "CUSTOMER", "balance": "1000000" }
  }
}
```

- `wallet.balance` is **poisha as a string**: `"1000000"` is ৳10,000.00. Money is always a
  string in JSON, because JavaScript numbers can't hold every amount exactly.
- `wallet.type`: `CUSTOMER` · `AGENT` · `MERCHANT` (the same as the user's role).
- `wallet` is `null` for admins, who have no wallet.

Login, refresh and registration responses don't include the wallet.

| Error | When |
|---|---|
| `401 UNAUTHENTICATED` | missing, expired or invalid access token (a registration token counts as invalid) |

---

## Account

### `PATCH /auth/pin`

Changes the PIN. **Auth:** `Authorization: Bearer <accessToken>`, plus the `pp_rt` cookie,
which the browser sends here on its own. **Rate limit:** 5 / 15 min per user.

```json
{ "currentPin": "48213", "newPin": "73915" }
```

| Field | Rules |
|---|---|
| `currentPin` | 5 digits; checked against the stored PIN under the **same 3-strike lockout as login and money** |
| `newPin` | 5 digits; not one digit repeated (`11111`) and not a run (`12345`, `54321`); different from the current PIN |

**204** (no body). **Every other session of the user is logged out** (their refresh tokens are
revoked, so their next refresh gets `401 REFRESH_TOKEN_INVALID`). The caller's own session,
identified by the `pp_rt` cookie, keeps working. With no cookie, every session ends. Other
devices' access tokens stay valid until they expire (15 min).

| Error | When |
|---|---|
| `400 VALIDATION_ERROR` | a PIN isn't 5 digits, or the new PIN is weak (`details: [{ path, message }]`) |
| `401 UNAUTHENTICATED` | missing, expired or invalid access token |
| `403 INVALID_PIN` | wrong current PIN. `details: { attemptsLeft }`. This counts toward the lockout shared with login and money |
| `423 ACCOUNT_LOCKED` | 3 wrong PINs (here, at login or on a money request) lock the account for 30 minutes, **even for the right PIN**. `details: { lockedUntil }` |
| `422 PIN_UNCHANGED` | the new PIN is the same as the current one. Nothing changed and no session was logged out |
| `429 RATE_LIMITED` | more than 5 changes in 15 minutes |

### `PUT /me/photo`

Replaces the public profile photo. **Auth:** `Authorization: Bearer <accessToken>`, checked
**before** the upload is read. **Body:** `multipart/form-data` with one file field, `photo`:
JPEG, PNG or WebP (checked by content, not file name), max 10 MB.

```bash
curl -X PUT http://localhost:4000/api/v1/me/photo \
  -H "Authorization: Bearer $ACCESS_TOKEN" -F photo=@me.jpg
```

**200**

```json
{ "success": true, "data": { "user": { "…PublicUser…": "", "profilePhotoUrl": "https://…/profile/….webp" } } }
```

The photo is turned upright, re-encoded to a 512×512 WebP with EXIF/GPS stripped, and stored
publicly at a **new URL** (so caches never show the old one). The old photo is deleted. The
private NID and selfie images are never changed.

| Error | When |
|---|---|
| `401 UNAUTHENTICATED` | missing, expired or invalid access token |
| `400 MISSING_FILE` | no `photo` file. `details: { field: "photo" }` |
| `400 VALIDATION_ERROR` | malformed upload: another file field, more than one file, or a text field (`details: { field, reason }`) |
| `413 FILE_TOO_LARGE` | over 10 MB |
| `415 UNSUPPORTED_FILE_TYPE` | not JPEG/PNG/WebP (e.g. a PDF renamed `.jpg`), damaged, or over 50 megapixels |
| `502 UPLOAD_FAILED` | the photo couldn't be stored. Nothing changed; retrying is safe |

---

## KYC

### `GET /kyc`

The caller's latest KYC submission. **Auth:** `Authorization: Bearer <accessToken>`, any role.

**200**: `data` is `null` when there is no submission (admins).

```json
{ "success": true, "data": { "status": "REJECTED", "reason": "The NID photo is blurry. Please retake it in good light.", "submittedAt": "2026-11-19T08:00:00.000Z", "reviewedAt": "2026-11-20T08:00:00.000Z" } }
```

`reason` is the admin's rejection reason (`"auto-approved"` for an auto-approved one, `null` while pending).

### `POST /kyc/resubmit`

A `REJECTED` user sends 3 new images. **Auth:** `Authorization: Bearer <accessToken>`, checked
**before** the upload is read. **Body:** `multipart/form-data` with `nidFront`, `nidBack`, `selfie`:
JPEG, PNG or WebP (checked by content), max 10 MB each, as at registration. **Limit:** 5 an hour per user.

```bash
curl -X POST http://localhost:4000/api/v1/kyc/resubmit \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -F nidFront=@front.jpg -F nidBack=@back.jpg -F selfie=@selfie.jpg
```

**201**

```json
{ "success": true, "data": { "user": { "…PublicUser…": "", "status": "PENDING_KYC", "kycStatus": "PENDING" }, "kyc": { "status": "PENDING", "reason": null, "submittedAt": "…", "reviewedAt": null } } }
```

A new `PENDING` submission; the user becomes `PENDING_KYC` (a customer becomes `ACTIVE` with an
`APPROVED` submission when the server runs with `KYC_AUTO_APPROVE=true`, as at registration). The
selfie's 512×512 copy replaces the profile photo. Earlier submissions and their images are kept
for the admin's history. Two resubmits at once create **one** submission; the other is a 409.

| Error | When |
|---|---|
| `401 UNAUTHENTICATED` | missing, expired or invalid access token |
| `409 KYC_RESUBMIT_NOT_ALLOWED` | the user isn't `REJECTED` (pending, active, frozen, or a parallel resubmit won). Nothing changed |
| `400 MISSING_FILE` | one of the 3 images is missing. `details: { field }` |
| `400 VALIDATION_ERROR` | malformed upload: an unknown file field or too many files (`details: { field, reason }`) |
| `413 FILE_TOO_LARGE` | an image is over 10 MB |
| `415 UNSUPPORTED_FILE_TYPE` | not JPEG/PNG/WebP, damaged, or over 50 megapixels. Nothing changed |
| `502 UPLOAD_FAILED` | the photos couldn't be stored. Nothing changed; retrying is safe |
| `429 RATE_LIMITED` | more than 5 resubmits in an hour |

---

## Money

All endpoints below need `Authorization: Bearer <accessToken>`. Examples use the
[demo accounts](../README.md#demo-accounts): Rahim (`01800000002`, ৳10,000), Karim (`01800000003`),
Demo Agent (`01800000004`), Demo Store (`01800000005`).

**Money is poisha as a string**, in requests and responses: `"50000"` is ৳500.00. A request
`amount` is 1–15 digits and > 0; `"15.50"`, `500` (a number) or `"-5"` → `400 VALIDATION_ERROR`.

**People are shown masked** (`"Karim H***"`), merchants by their **shop name**, and system
wallets as `PocketPay`. A response never contains a full name, an NID or a PIN hash. A **party**:

```json
{ "name": "Karim H***", "phone": "01800000003", "role": "CUSTOMER" }
```

`role` is `CUSTOMER` · `AGENT` · `MERCHANT`, or `SYSTEM` (then `phone` is `null`).

### The 4 money POSTs

| Endpoint | Who may call it | Receiver | Fee (seed) | Who pays it |
|---|---|---|---|---|
| `POST /transactions/send-money` | CUSTOMER | a CUSTOMER | ৳5 above ৳100 | sender |
| `POST /transactions/cash-out` | CUSTOMER | an AGENT | 1.85% (agent gets 0.40% of it) | sender |
| `POST /transactions/payment` | CUSTOMER | a MERCHANT | 0 (configurable) | **merchant**: deducted from its credit |
| `POST /transactions/cash-in` | AGENT | a CUSTOMER | 0 | sender |

**Headers:** `Authorization: Bearer <accessToken>` and **`Idempotency-Key: <UUID>`**.
**Rate limit:** 30 / min per user, shared by the 4 money POSTs (preview has its own 60 / min).

The `Idempotency-Key` is a new UUID for each transaction the user confirms. Sending the same
request again with the same key (a double tap, a timeout, a retry) **doesn't pay twice**: it
returns the original transaction with `200` and `replayed: true`. The same key with a
different amount, type or receiver → `409 IDEMPOTENCY_KEY_REUSED`.

**Body**

| Field | Rules |
|---|---|
| `receiverPhone` | `01XXXXXXXXX` (Bangla digits accepted) |
| `amount` | poisha as a digit string, > 0 |
| `pin` | the user's 5-digit PIN (Bangla digits accepted) |
| `note` | optional, trimmed, 1–50 characters |
| `expectedFee` | **required**: the fee shown on Confirm (the preview's `fee`), poisha digits, may be `"0"` |

Fees and limits can change at any time (an admin edits them), so the client sends the fee the
user saw. If the fee for this request is different now → `409 FEE_CHANGED` with the new
`{ fee, total }`: nothing is charged. Show the new numbers and send again with the new
`expectedFee` and the **same** `Idempotency-Key`.

```bash
curl -s -X POST $API/transactions/send-money \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: 3f8b6c2e-1d4a-4b7e-9c3f-2a1b0c9d8e7f" \
  -d '{"receiverPhone":"01800000003","amount":"50000","pin":"48213","note":"rent","expectedFee":"500"}'
```

**201** a new transaction · **200** the same key again (`"replayed": true`, same receipt)

```json
{
  "success": true,
  "data": {
    "replayed": false,
    "receipt": {
      "trxId": "PP7K2M9QXA",
      "type": "SEND_MONEY",
      "status": "COMPLETED",
      "amount": "50000",
      "fee": "500",
      "note": "rent",
      "createdAt": "2026-11-25T04:12:09.512Z",
      "from": { "name": "Rahim U***", "phone": "01800000002", "role": "CUSTOMER" },
      "to": { "name": "Karim H***", "phone": "01800000003", "role": "CUSTOMER" },
      "mine": { "amount": "-50500", "balanceAfter": "949500" }
    }
  }
}
```

- `amount` is what the receiver is sent; `fee` is the whole fee (on a Cash Out it includes the
  agent's commission).
- `mine` is the **caller's own** ledger entry: signed (`-` out, `+` in) and the balance after it.
  On a Cash Out of ৳1,000 the customer's `mine.amount` is `"-101850"`; on a ৳250 payment with a
  1% merchant fee, the merchant would see `"24750"`.

**Order of checks.** The receiver and the amount are checked **before** the PIN, so a typo in
the phone or the amount never costs a PIN attempt:

1. body and `Idempotency-Key` → `400 VALIDATION_ERROR`, `400 IDEMPOTENCY_KEY_REQUIRED`
2. the caller: role → `403 FORBIDDEN`; status → `403 ACCOUNT_NOT_ACTIVE`
3. the receiver → `404 RECEIVER_NOT_FOUND`, `422 CANNOT_SEND_TO_SELF`, `422 INVALID_RECEIVER`, `422 RECEIVER_NOT_ACTIVE`
4. the amount → `422 AMOUNT_BELOW_MINIMUM`, `422 AMOUNT_ABOVE_MAXIMUM`
5. the PIN → `403 INVALID_PIN`, `423 ACCOUNT_LOCKED` (the same 3-strike lockout as login)
6. under the wallet locks, in this order → `422 INSUFFICIENT_BALANCE` (the sender's own balance,
   first: a sender who can't pay learns nothing about the receiver), `403 ACCOUNT_NOT_ACTIVE` /
   `422 RECEIVER_NOT_ACTIVE` (a freeze since step 2), `422 LIMIT_EXCEEDED` (the caller's own
   limit) or `422 RECEIVER_LIMIT_EXCEEDED` (a Cash In customer's limit), `422 RECEIVER_BALANCE_LIMIT`.
   Before all of these: the fee ≠ `expectedFee` → `409 FEE_CHANGED`. It comes after a correct
   PIN, so it never counts as a wrong PIN.

The fee is computed from the rules as read at step 4: a rules edit that commits after that
doesn't change this request. A replay runs steps 1–5 again, then returns the original
transaction (step 6, the fee check included, is skipped): a replay after a fee change returns
the original receipt. So a
replay after the receiver was frozen gets `422 RECEIVER_NOT_ACTIVE` rather than the receipt.

### `POST /transactions/preview`

The fee and total before the PIN screen. Runs checks 1–4 above (without the `Idempotency-Key`),
then, without locking anything: the sender's balance, both accounts' status and the limits.
It does **not** check the receiver's balance cap: an answer about the cap would tell anyone the
receiver's balance, so only the real POST checks it. **Who:** CUSTOMER or AGENT (for the flows
their role can start). **Rate limit:** 60 / min per user, its own budget. **No `Idempotency-Key`**:
nothing is written.

```json
{ "type": "SEND_MONEY", "receiverPhone": "01800000003", "amount": "50000" }
```

`type`: `SEND_MONEY` · `CASH_OUT` · `PAYMENT` · `CASH_IN`.

**200**

```json
{
  "success": true,
  "data": {
    "type": "SEND_MONEY",
    "amount": "50000",
    "fee": "500",
    "total": "50500",
    "receiver": { "name": "Karim H***", "phone": "01800000003", "role": "CUSTOMER" }
  }
}
```

`total` is what leaves the sender's wallet (on a Payment it equals `amount`: the merchant pays
the fee). A preview is informative only: a parallel request can still change the outcome, and
only the money POST's own checks are binding.

Errors: the same as the money POSTs, except the PIN, `Idempotency-Key` and replay ones,
`RECEIVER_BALANCE_LIMIT` and `RECEIVER_LIMIT_EXCEEDED`. A preview only checks things about the
caller: an answer about the receiver (their balance under the cap, a Cash In customer's limits)
would let anyone probe it. So a preview can pass and the POST still be refused by those two. A
`type` the caller's role can't start (an agent previewing `SEND_MONEY`) → `403 FORBIDDEN`.

### `GET /wallets/lookup?phone=`

Who is behind a phone number, before sending to it. **Who:** an `ACTIVE` CUSTOMER or AGENT (an
account still in KYC, or rejected, can't enumerate who is on PocketPay).
**Rate limit:** 30 / min per user (slows down phone-number enumeration).

```bash
curl -s "$API/wallets/lookup?phone=01800000003" -H "Authorization: Bearer $TOKEN"
```

**200**: only the name and role; the caller already has the phone.

```json
{ "success": true, "data": { "name": "Karim H***", "role": "CUSTOMER" } }
```

A merchant → `{ "name": "Demo Store", "role": "MERCHANT" }` (its shop name).

| Error | When |
|---|---|
| `400 VALIDATION_ERROR` | `phone` missing or not `01XXXXXXXXX` |
| `404 RECEIVER_NOT_FOUND` | no account with this phone, **or an admin's phone** (answered the same) |
| `403 FORBIDDEN` | the caller is a merchant or an admin |
| `403 ACCOUNT_NOT_ACTIVE` | the caller isn't `ACTIVE` (`PENDING_KYC`, `REJECTED`, `FROZEN`). `details: { status }` (the client says "frozen, contact support" for `FROZEN`, "isn't active yet" otherwise) |

### `GET /transactions`

The caller's own history, newest first. **Who:** any signed-in user (an admin, who has no
wallet, gets an empty list).

| Query | Rules |
|---|---|
| `type` | optional: `SEND_MONEY` · `CASH_IN` · `CASH_OUT` · `PAYMENT` · `FLOAT_TOPUP` |
| `from`, `to` | optional `YYYY-MM-DD` dates in **Asia/Dhaka**, both **inclusive** |
| `cursor` | optional: the `nextCursor` of the previous page |
| `limit` | 1–50, default 20 |

```bash
curl -s "$API/transactions?limit=2" -H "Authorization: Bearer $TOKEN"
```

**200**

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "trxId": "PP7K2M9QXA",
        "type": "SEND_MONEY",
        "direction": "OUT",
        "amount": "50500",
        "counterparty": { "name": "Karim H***", "phone": "01800000003", "role": "CUSTOMER" },
        "balanceAfter": "949500",
        "createdAt": "2026-11-25T04:12:09.512Z"
      },
      {
        "trxId": "PPM3W8R2NE",
        "type": "CASH_IN",
        "direction": "IN",
        "amount": "1000000",
        "counterparty": { "name": "Demo A***", "phone": "01800000004", "role": "AGENT" },
        "balanceAfter": "1000000",
        "createdAt": "2026-11-24T10:03:41.118Z"
      }
    ],
    "nextCursor": "17"
  }
}
```

- `amount` is what **the caller's** balance changed by (no sign; `direction` says which way). The
  sender of ৳500 sees `"50500"` (with the fee), the receiver `"50000"`.
- `counterparty` is the other side: for the sender, the receiver; for anyone credited, the
  sender. A float top-up comes from `{ "name": "PocketPay", "phone": null, "role": "SYSTEM" }`.
- **Next page:** pass `nextCursor` back as `cursor`. It is `null` on the last page. Pages are cut
  on the ledger order, so a transaction made while paging never shifts, repeats or skips items.

| Error | When |
|---|---|
| `400 VALIDATION_ERROR` | a bad `type`, `cursor`, `limit` or date (`2026-02-30`, `24-11-2026`) |

### `GET /transactions/:trxId`

One receipt, as the caller sees it (the same shape as `data.receipt` above; `mine` is the
caller's own entry). **Who:** a user whose wallet is part of the transaction.

```bash
curl -s $API/transactions/PP7K2M9QXA -H "Authorization: Bearer $TOKEN"
```

| Error | When |
|---|---|
| `400 VALIDATION_ERROR` | not a trxId (`PP` + 8 of `ABCDEFGHJKMNPQRSTUVWXYZ23456789`) |
| `404 TRANSACTION_NOT_FOUND` | no such transaction, **or the caller's wallet isn't in it**: the answer is the same, so nobody can probe other people's trxIds |

---

## Files

### `GET /files/private/*key?exp=&sig=`

One KYC image, through a signed link from `GET /admin/kyc/:id`. **Auth:** none: the signature is
the permission, because an `<img>` can't send the access token. Mounted only when the server runs
with local storage (`STORAGE_DRIVER=local`); with Cloudinary the admin gets Cloudinary's own
signed URLs instead, and this path is `404 NOT_FOUND`.

The link is `/api/v1/files/private/<key>?exp=<unix seconds>&sig=<base64url HMAC-SHA256(FILE_URL_SECRET, "<key>\n<exp>")>`,
valid for **300 s**. Never build one by hand; use the link the KYC detail gives.

**200**: the image bytes, with `Content-Type: image/webp`, `Cache-Control: private, no-store`,
`X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.

| Error | When |
|---|---|
| `404 NOT_FOUND` | the key isn't `kyc/<uuid>/<kind>-<uuid>.webp`, contains `..`, resolves outside the private folder, or the file is missing. Checked **before** the signature |
| `403 LINK_EXPIRED_OR_INVALID` | `exp` is in the past, missing, repeated or not an integer, or `sig` doesn't match (a changed key, `exp` or `sig`) |
| `429 RATE_LIMITED` | more than 300 requests in a minute from this IP |

The request log drops the query string, so `sig` is never logged.

---

## Admin

Every `/admin/*` route needs an **ADMIN** access token (`Authorization: Bearer <accessToken>`).
No token → `401 UNAUTHENTICATED`; any other role → `403 FORBIDDEN`, with no admin data. Limit:
**120 a minute per admin**, its own budget. Every response, errors included, is sent with
`Cache-Control: no-store`. The examples use the seed's demo people (fake data).

**Common errors** for every route below: `401 UNAUTHENTICATED`, `403 FORBIDDEN`,
`400 VALIDATION_ERROR` (a bad query, body or id: ids are UUIDs), `429 RATE_LIMITED`.

**Paging** (the three lists): `cursor` is the previous page's `nextCursor` (an id), `limit` is
1–50 (default 20). `nextCursor` is `null` on the last page. A row that changes while you page
(say, a submission approved by another admin) never makes another row disappear.

**Audit.** Every write below and every `GET /admin/kyc/:id` writes an audit row. Metadata holds ids,
the action and the reason, never an NID, an image, a URL, a PIN or a token. KYC rows target the
**user** (`targetType: "user"`), with the submission id in the metadata:

| Action | Metadata |
|---|---|
| `KYC_VIEWED` | `{ submissionId, userId }` |
| `KYC_APPROVED` | `{ submissionId, userId }` |
| `KYC_REJECTED` | `{ submissionId, userId, reason }` |
| `USER_FROZEN` / `USER_UNFROZEN` | `{ userId, reason }` |
| `USER_UNLOCKED` | `{ userId }` |
| `KYC_RESUBMITTED` (by the user) | `{ submissionId, autoApproved }` |
| `FLOAT_TOPPED_UP` | `{ agentId, trxId, amount }` (after the commit; never on a replay) |
| `FEE_RULE_UPDATED` / `LIMIT_RULE_UPDATED` / `SETTING_UPDATED` | `{ type, before, after, reason }` (only when something changed) |
| `RECONCILE_RUN` | `{ ok }` |

### `GET /admin/kyc`

The KYC queue.

| Query | Rules |
|---|---|
| `status` | `PENDING` (default) · `APPROVED` · `REJECTED` |
| `cursor`, `limit` | paging, see above |

Order: `PENDING` **oldest first** (who has waited longest), the others newest first.

```bash
curl -s "$API/admin/kyc?status=PENDING&limit=1" -H "Authorization: Bearer $ADMIN_TOKEN"
```

**200**

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "7c9e1f2a-3b4d-4e5f-8a9b-1c2d3e4f5a6b",
        "submittedAt": "2026-11-26T04:00:00.000Z",
        "status": "PENDING",
        "user": { "id": "2b0d6c1e-5f4a-4b3c-9d8e-7f6a5b4c3d2e", "name": "Jamal Uddin", "phone": "01800000006", "role": "AGENT", "shopName": "Jamal Store", "nidMasked": "*******006" }
      }
    ],
    "nextCursor": null,
    "pendingCount": 1
  }
}
```

`pendingCount` is the number of PENDING submissions whatever `status` you asked for (the sidebar
badge reads it with `limit=1`).

### `GET /admin/kyc/:id`

One submission, for review. **The only response with a full NID.** Writes one `KYC_VIEWED` audit row
after the read, so every fetch is on record: the client fetches once per visit (no refetch on window
focus or reconnect) and keeps it in memory only.

```bash
curl -s $API/admin/kyc/7c9e1f2a-3b4d-4e5f-8a9b-1c2d3e4f5a6b -H "Authorization: Bearer $ADMIN_TOKEN"
```

**200**

```json
{
  "success": true,
  "data": {
    "id": "7c9e1f2a-3b4d-4e5f-8a9b-1c2d3e4f5a6b",
    "status": "PENDING",
    "submittedAt": "2026-11-26T04:00:00.000Z",
    "reviewedAt": null,
    "reason": null,
    "reviewedBy": null,
    "isLatest": true,
    "user": {
      "id": "2b0d6c1e-5f4a-4b3c-9d8e-7f6a5b4c3d2e",
      "name": "Jamal Uddin",
      "phone": "01800000006",
      "role": "AGENT",
      "shopName": "Jamal Store",
      "dateOfBirth": "1995-01-01",
      "nidNumber": "9000000006",
      "status": "PENDING_KYC"
    },
    "images": {
      "nidFront": "/api/v1/files/private/kyc/<userId>/nid-front-<uuid>.webp?exp=1764130000&sig=…",
      "nidBack": "/api/v1/files/private/kyc/<userId>/nid-back-<uuid>.webp?exp=1764130000&sig=…",
      "selfie": "/api/v1/files/private/kyc/<userId>/selfie-<uuid>.webp?exp=1764130000&sig=…"
    },
    "history": []
  }
}
```

- `images` are signed per request for **300 s** (with Cloudinary, Cloudinary's signed URLs). They
  are never stored or logged. When one has expired, fetch the detail again.
- `dateOfBirth` is a calendar date (`YYYY-MM-DD`), no time zone.
- `reviewedBy` is `{ id, name }` once decided. `reason` is the rejection reason (or `"auto-approved"`).
- `isLatest`: whether this is the user's newest submission. Only the latest PENDING one can be decided.
- `history` is the user's **other** submissions, newest first: `[{ id, status, submittedAt, reason }]`.

| Error | When |
|---|---|
| `404 KYC_NOT_FOUND` | no such submission |

### `PATCH /admin/kyc/:id`

Approve or reject. **Body:** `{ "decision": "APPROVE" }` or
`{ "decision": "REJECT", "reason": "…" }` (`reason`: 5–200 characters after trimming, shown to the user).

```bash
curl -s -X PATCH $API/admin/kyc/7c9e1f2a-3b4d-4e5f-8a9b-1c2d3e4f5a6b \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"decision":"REJECT","reason":"The NID photo is blurry. Please retake it in good light."}'
```

**200**

```json
{
  "success": true,
  "data": {
    "id": "7c9e1f2a-3b4d-4e5f-8a9b-1c2d3e4f5a6b",
    "status": "REJECTED",
    "reviewedAt": "2026-11-26T06:00:00.000Z",
    "reason": "The NID photo is blurry. Please retake it in good light.",
    "user": { "id": "2b0d6c1e-5f4a-4b3c-9d8e-7f6a5b4c3d2e", "status": "REJECTED" }
  }
}
```

Approve → the submission `APPROVED` (`reason: null`) and the user `ACTIVE`. Reject → `REJECTED` both.
This is the **only** way to approve an account. One transaction with the user's row locked: two
admins deciding at once get one `200` and one `409 KYC_ALREADY_REVIEWED`.

| Error | When |
|---|---|
| `404 KYC_NOT_FOUND` | no such submission |
| `422 CANNOT_MODIFY_ADMIN` | the submission belongs to an admin |
| `409 KYC_ALREADY_REVIEWED` | it isn't PENDING any more (another admin decided first). Checked before `KYC_NOT_LATEST` |
| `409 KYC_NOT_LATEST` | the user has resubmitted since; review the newer one |
| `409 USER_STATUS_CHANGED` | the user isn't `PENDING_KYC` (for example, frozen meanwhile). `details: { status }` |
| `400 VALIDATION_ERROR` | no `decision`, or a REJECT reason under 5 or over 200 characters |

### `POST /admin/users/search`

Search users. Newest first. A `POST` with a JSON body, not a query string, because `q` may be a
full NID and the NID never goes in a URL (hosting access logs keep URLs). It reads and changes
nothing; there is no `GET /admin/users` (`404`).

| Body field | Rules |
|---|---|
| `q` | optional, 1–60 characters (Bangla digits accepted): a **phone prefix**, or **part of a name** (any case), or a **full 10-digit NID** (exact; a 9-digit number matches no NID) |
| `role` | optional: `CUSTOMER` · `AGENT` · `MERCHANT` · `ADMIN` |
| `status` | optional: `PENDING_KYC` · `ACTIVE` · `FROZEN` · `REJECTED` |
| `cursor`, `limit` | paging, see above |

```bash
curl -s -X POST $API/admin/users/search \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"q":"01800000006"}'
```

**200**

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "2b0d6c1e-5f4a-4b3c-9d8e-7f6a5b4c3d2e",
        "name": "Jamal Uddin",
        "phone": "01800000006",
        "role": "AGENT",
        "status": "PENDING_KYC",
        "shopName": "Jamal Store",
        "nidMasked": "*******006",
        "kycStatus": "PENDING",
        "lockedUntil": null,
        "createdAt": "2026-11-26T04:00:00.000Z"
      }
    ],
    "nextCursor": null
  }
}
```

`kycStatus` is the latest submission's status (`null` for an admin). The NID is masked here and on
every admin screen except the KYC review.

### `GET /admin/users/:id`

One user: the list fields above, plus:

```json
{
  "failedPinAttempts": 0,
  "balance": "1125000",
  "latestKyc": { "id": "7c9e1f2a-3b4d-4e5f-8a9b-1c2d3e4f5a6b", "status": "APPROVED" },
  "recentAudit": [
    {
      "id": "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d",
      "createdAt": "2026-11-26T05:00:00.000Z",
      "action": "KYC_APPROVED",
      "actor": { "id": "1f2e3d4c-5b6a-4978-8a6b-5c4d3e2f1a0b", "name": "Demo Admin", "role": "ADMIN" },
      "targetType": "user",
      "targetId": "2b0d6c1e-5f4a-4b3c-9d8e-7f6a5b4c3d2e",
      "metadata": { "submissionId": "7c9e1f2a-3b4d-4e5f-8a9b-1c2d3e4f5a6b", "userId": "2b0d6c1e-5f4a-4b3c-9d8e-7f6a5b4c3d2e" },
      "ip": "127.0.0.1"
    }
  ]
}
```

- `balance` is poisha as a string (`"1125000"` = ৳11,250.00); `null` for an admin (no wallet).
- `latestKyc` is `null` when there is no submission.
- `recentAudit`: the last 10 audit rows **about** this user (`targetId` = the user), newest first,
  in the `GET /admin/audit-logs` item shape.

| Error | When |
|---|---|
| `404 USER_NOT_FOUND` | no such user |

### `PATCH /admin/users/:id/status`

Freeze or unfreeze. **Body:** `{ "action": "FREEZE" | "UNFREEZE", "reason": "…" }` (`reason`
required, 5–200 characters after trimming). There is no `APPROVE` here: approval only happens
through `PATCH /admin/kyc/:id`.

```bash
curl -s -X PATCH $API/admin/users/2b0d6c1e-5f4a-4b3c-9d8e-7f6a5b4c3d2e/status \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"action":"FREEZE","reason":"Reported by the bank"}'
```

**200**

```json
{ "success": true, "data": { "id": "2b0d6c1e-5f4a-4b3c-9d8e-7f6a5b4c3d2e", "status": "FROZEN" } }
```

- `FREEZE` only from `ACTIVE`; `UNFREEZE` only from `FROZEN` (→ `ACTIVE`). One transaction with the
  user's row locked.
- **A freeze ends the user's sessions at once:** every refresh token is revoked, so their next
  refresh is `401 REFRESH_TOKEN_INVALID`; a still-valid access token gets
  `403 ACCOUNT_NOT_ACTIVE` on any money request; login answers `403 ACCOUNT_FROZEN`.

| Error | When |
|---|---|
| `404 USER_NOT_FOUND` | no such user |
| `422 CANNOT_MODIFY_ADMIN` | the target is an admin (yourself included) |
| `409 USER_STATUS_CHANGED` | freeze from anything but `ACTIVE`, or unfreeze from anything but `FROZEN`. `details: { status }` |
| `400 VALIDATION_ERROR` | an unknown `action` (including `APPROVE`), or a missing or short reason |

### `POST /admin/users/:id/unlock`

Clear a PIN lockout. No body.

**200**

```json
{ "success": true, "data": { "id": "2b0d6c1e-5f4a-4b3c-9d8e-7f6a5b4c3d2e", "unlocked": true } }
```

`unlocked: true`: the user was locked (`lockedUntil` in the future); wrong-PIN tries are reset to 0
and the lock removed, and a `USER_UNLOCKED` row is written. `unlocked: false`: they weren't locked
(an expired lock counts as not locked); nothing changed and nothing was audited.

| Error | When |
|---|---|
| `404 USER_NOT_FOUND` | no such user |
| `422 CANNOT_MODIFY_ADMIN` | the target is an admin |

### `GET /admin/audit-logs`

The audit trail, newest first.

| Query | Rules |
|---|---|
| `actorId`, `targetId` | optional user ids |
| `action` | optional, an action name such as `USER_FROZEN` (`^[A-Z_]{1,40}$`) |
| `from`, `to` | optional `YYYY-MM-DD` dates in **Asia/Dhaka**, both **inclusive** |
| `cursor`, `limit` | paging, see above |

```bash
curl -s "$API/admin/audit-logs?action=USER_FROZEN&from=2026-11-26&to=2026-11-26" -H "Authorization: Bearer $ADMIN_TOKEN"
```

**200**

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d",
        "createdAt": "2026-11-26T05:00:00.000Z",
        "action": "USER_FROZEN",
        "actor": { "id": "1f2e3d4c-5b6a-4978-8a6b-5c4d3e2f1a0b", "name": "Demo Admin", "role": "ADMIN" },
        "targetType": "user",
        "targetId": "2b0d6c1e-5f4a-4b3c-9d8e-7f6a5b4c3d2e",
        "metadata": { "userId": "2b0d6c1e-5f4a-4b3c-9d8e-7f6a5b4c3d2e", "reason": "Reported by the bank" },
        "ip": "127.0.0.1"
      }
    ],
    "nextCursor": null
  }
}
```

`actor`, `targetType`, `targetId` and `ip` can be `null` (a row no signed-in user wrote; the admin
panel shows "System"). `metadata` is a JSON object whose keys depend on the action.

### `GET /admin/rules`

The fee and limit rules of the 4 money flows (not `FLOAT_TOPUP`), the customer balance cap and
the most one float top-up may issue.
Money is poisha as a string; basis points (`185` = 1.85%) and counts are numbers; `null` = no limit.

**200**

```json
{
  "success": true,
  "data": {
    "fees": [
      { "type": "SEND_MONEY", "flatFee": "500", "percentBp": 0, "agentCommissionBp": 0, "minAmountForFee": "10000" },
      { "type": "CASH_IN", "flatFee": "0", "percentBp": 0, "agentCommissionBp": 0, "minAmountForFee": "0" },
      { "type": "CASH_OUT", "flatFee": "0", "percentBp": 185, "agentCommissionBp": 40, "minAmountForFee": "0" },
      { "type": "PAYMENT", "flatFee": "0", "percentBp": 0, "agentCommissionBp": 0, "minAmountForFee": "0" }
    ],
    "limits": [
      { "type": "SEND_MONEY", "minAmount": "1000", "maxPerTxn": "5000000", "maxCountDay": 100, "maxCountMonth": 250, "maxAmountDay": "5000000", "maxAmountMonth": "30000000" },
      { "type": "PAYMENT", "minAmount": "100", "maxPerTxn": null, "maxCountDay": null, "maxCountMonth": null, "maxAmountDay": null, "maxAmountMonth": null }
    ],
    "settings": { "customerMaxBalance": "50000000", "floatTopupMax": "100000000" }
  }
}
```

(`limits` has all 4 flows; two are shown.) The fee is charged only when the amount is **above**
`minAmountForFee`.

### `PUT /admin/rules/fees/:type` · `PUT /admin/rules/limits/:type` · `PUT /admin/rules/settings/customer-max-balance` · `PUT /admin/rules/settings/float-topup-max`

`:type` is `SEND_MONEY`, `CASH_IN`, `CASH_OUT` or `PAYMENT`. The body carries the row as it was
loaded, the new row and a reason:

```json
{
  "before": { "flatFee": "500", "percentBp": 0, "agentCommissionBp": 0, "minAmountForFee": "10000" },
  "after": { "flatFee": "800", "percentBp": 0, "agentCommissionBp": 0, "minAmountForFee": "10000" },
  "reason": "Eid promotion, approved by ops."
}
```

`before`/`after` have the fields of the GET rows (a `type` in them is ignored: the path names the
row); for the cap, `{ "customerMaxBalance": "50000000" }`; for the top-up max,
`{ "floatTopupMax": "100000000" }`. `reason` is 5–200 characters.

**200** `{ "changed": true, "current": <the row now> }`. An `after` equal to the current row →
`changed: false`: nothing written, nothing audited. A change writes an audit row
`FEE_RULE_UPDATED` / `LIMIT_RULE_UPDATED` / `SETTING_UPDATED` with `{ type, before, after, reason }`.

The edit runs in one transaction under a row lock: if the row is no longer `before` (another admin
changed it) → **`409 RULE_CHANGED`** with `{ current }`; nothing is overwritten. Two admins saving
the same row at once: one gets `200`, the other `409`.

A change applies to the next money request that reads the rules. A request already past its amount
check keeps the fee and limits it read; the balance cap is read under the wallet locks, so a cap
change applies to any request that hasn't taken them yet.

| Error | When |
|---|---|
| `400 VALIDATION_ERROR` | `[{ path, code, message }]` with `path` such as `after.percentBp` and one of the rules validation codes below; also an unknown or `FLOAT_TOPUP` type, or a bad reason (those issues have no `code`) |
| `409 RULE_CHANGED` | the row isn't `before` any more; `details.current` is the row now |

**Rules validation codes.** Each issue of a rules `400` carries a stable `code`; the client
translates the code and never reads `message`, which is English for developers and may be
reworded. An issue without a code, or with a code the client doesn't know, shows a generic "check
this value".

| `code` | Fields | When |
|---|---|---|
| `NOT_POISHA` | any money field | not a poisha digit string (1–15 digits): `"-5"`, `"5.00"`, `500` |
| `PERCENT_OUT_OF_RANGE` | `percentBp`, `agentCommissionBp` | not a whole number from 0 to 10000 |
| `COUNT_OUT_OF_RANGE` | `maxCountDay`, `maxCountMonth` | not `null` or a whole number from 0 to 2147483647 |
| `COMMISSION_NOT_CASH_OUT` | `agentCommissionBp` | above 0 on a flow other than `CASH_OUT` |
| `COMMISSION_ABOVE_FEE` | `agentCommissionBp` | above `percentBp` |
| `FLAT_AND_PERCENT` | `flatFee` | `flatFee` and `percentBp` both above 0 |
| `ABOVE_HIGHER_LIMIT` | a limit field | above a higher limit that is also set (`minAmount ≤ maxPerTxn ≤ maxAmountDay ≤ maxAmountMonth`, `maxCountDay ≤ maxCountMonth`); the issue's `than` names that field |
| `NOT_POSITIVE` | `customerMaxBalance`, `floatTopupMax` | 0 |

```json
{ "path": "after.maxCountDay", "code": "ABOVE_HIGHER_LIMIT", "than": "maxCountMonth", "message": "Must not be more than maxCountMonth" }
```

### `POST /admin/agents/:id/float`

Tops up an agent's float: SYSTEM_FLOAT −amount, the agent +amount. The one place an admin issues
e-money, so it is confirmed with the **admin's own PIN** and needs an `Idempotency-Key` header (a
UUID), as a money POST.

| Field | Rule |
|---|---|
| `amount` | poisha as a digit string, from `100` (৳1) to `floatTopupMax` (seed ৳10,00,000) |
| `pin` | the admin's own PIN (5 digits). The lockout is shared with login: 3 wrong → `423 ACCOUNT_LOCKED` |
| `note` | optional, 1–50 characters |

Checks, in this order: the body, the key and the id → the agent (`404 USER_NOT_FOUND`,
`422 NOT_AN_AGENT`, `409 USER_STATUS_CHANGED` if not `ACTIVE`) → the amount
(`422 AMOUNT_BELOW_MINIMUM` `{ min }` / `AMOUNT_ABOVE_MAXIMUM` `{ max }`) → the PIN
(`403 INVALID_PIN` `{ attemptsLeft }`). So a wrong agent or amount never costs a PIN attempt. The
agent's status is checked again under the wallet lock: a freeze meanwhile → `409 USER_STATUS_CHANGED`,
nothing issued.

**201** `{ "receipt": <receipt>, "replayed": false }`, or **200** with `"replayed": true` for the same
key again (the original receipt). The same key with a different amount or agent →
`409 IDEMPOTENCY_KEY_REUSED`. The receipt is from `PocketPay` (`role: SYSTEM`) to the agent, and
`mine` is the agent's entry (`amount` gained, `balanceAfter`). `initiatedBy` on the transaction is
the admin. A new top-up (not a replay) writes an audit row `FLOAT_TOPPED_UP` with
`{ agentId, trxId, amount }`.

### `GET /admin/stats`

The dashboard numbers. "Today" is the current Dhaka day (00:00–24:00 +06:00). Money is poisha as
a string.

```json
{
  "success": true,
  "data": {
    "users": {
      "CUSTOMER": { "PENDING_KYC": 1, "ACTIVE": 2, "REJECTED": 0, "FROZEN": 0 },
      "AGENT": { "PENDING_KYC": 0, "ACTIVE": 1, "REJECTED": 0, "FROZEN": 1 },
      "MERCHANT": { "PENDING_KYC": 0, "ACTIVE": 0, "REJECTED": 1, "FROZEN": 0 },
      "ADMIN": { "PENDING_KYC": 0, "ACTIVE": 1, "REJECTED": 0, "FROZEN": 0 }
    },
    "pendingKyc": 1,
    "today": {
      "date": "2026-12-03",
      "byType": {
        "SEND_MONEY": { "count": 1, "amount": "50000" },
        "CASH_IN": { "count": 0, "amount": "0" },
        "CASH_OUT": { "count": 1, "amount": "100000" },
        "PAYMENT": { "count": 0, "amount": "0" },
        "FLOAT_TOPUP": { "count": 1, "amount": "2000000" }
      },
      "fees": "1950"
    },
    "fees": { "allTime": "2450" },
    "eMoneyIssued": "13000000",
    "agentFloat": "12100400"
  }
}
```

| Field | Meaning |
|---|---|
| `users` | every role × status, `0` when there is none |
| `pendingKyc` | KYC submissions waiting for review (the KYC queue) |
| `today.byType` | completed transactions created today, per type: how many and the sum of `amount` (every type is present) |
| `today.fees` / `fees.allTime` | what reached the fee wallet today / ever (`SYSTEM_FEES` balance). A Cash Out fee counts without the agent's commission, so both count the same thing |
| `eMoneyIssued` | −`SYSTEM_FLOAT` balance: all the e-money ever issued by float top-ups |
| `agentFloat` | the sum of every agent's balance |

### `POST /admin/transactions/search`

Every transaction, newest first. A POST so a phone travels in the body, never in a URL (as
`POST /admin/users/search`). Every field is optional:

| Field | Rule |
|---|---|
| `trxId` | an exact trxId (`PP` + 8 characters); malformed → 400 |
| `phone` | `01XXXXXXXXX` (Bangla digits accepted); matches the account on **either** side. An unknown phone → no items |
| `type` | `SEND_MONEY` · `CASH_IN` · `CASH_OUT` · `PAYMENT` · `FLOAT_TOPUP` |
| `from`, `to` | inclusive Dhaka days, `YYYY-MM-DD` |
| `cursor`, `limit` | the previous page's `nextCursor`; 1–50, default 20 |

**200** `{ "items": [<item>], "nextCursor": "<id>" | null }`, where an item is:

```json
{
  "trxId": "PP7KQ3MZ2A",
  "type": "SEND_MONEY",
  "status": "COMPLETED",
  "amount": "50000",
  "fee": "500",
  "from": { "userId": "…", "name": "Rahim Uddin", "phone": "01711111111", "role": "CUSTOMER" },
  "to": { "userId": "…", "name": "Karim Hossain", "phone": "01722222222", "role": "CUSTOMER" },
  "initiatedBy": { "id": "…", "name": "Rahim Uddin", "role": "CUSTOMER" },
  "createdAt": "2026-12-02T04:00:00.000Z"
}
```

A party is a user (the full name and phone: admins only) or a system wallet: `{ "system": "FLOAT" }`
(a float top-up's sender) or `{ "system": "FEES" }`. The idempotency key is never returned.

### `GET /admin/transactions/:trxId`

The item above plus `note`, `hasIdempotencyKey` (whether one exists, never its value) and every
ledger entry in posting order: `entries: [{ walletId, wallet: <party>, amount, balanceAfter }]`
(amounts signed; they sum to 0). Unknown → `404 TRANSACTION_NOT_FOUND`; malformed → 400.

### `POST /admin/reconcile`

Runs the 5 ledger checks (design.md §8.4) on one consistent snapshot. Read-only: the only write is
an audit row `RECONCILE_RUN` with `{ ok }`. A POST because it runs a check: it must never be a
cached or prefetched GET. At most **6 a minute per admin** (on top of the 120 for `/admin/*`),
then `429 RATE_LIMITED`.

```json
{
  "success": true,
  "data": {
    "ok": false,
    "checkedWallets": 3,
    "checkedTransactions": 1,
    "ledgerTotal": "0",
    "cachedTotal": "100",
    "checks": [
      { "name": "WALLET_BALANCES", "ok": false, "mismatches": [{ "walletId": "…", "type": "AGENT", "cached": "5000100", "ledger": "5000000" }] },
      { "name": "LATEST_BALANCE_AFTER", "ok": false, "mismatches": [{ "walletId": "…", "cached": "5000100", "lastBalanceAfter": "5000000" }] },
      { "name": "TRANSACTIONS_BALANCED", "ok": true, "mismatches": [] },
      { "name": "TOTALS_ZERO", "ok": false, "mismatches": [{ "ledgerTotal": "0", "cachedTotal": "100" }] },
      { "name": "BALANCE_CHAIN", "ok": true, "mismatches": [] }
    ]
  }
}
```

| Check | A mismatch |
|---|---|
| `WALLET_BALANCES` | a wallet's cached balance ≠ the sum of its entries: `{ walletId, type, cached, ledger }` |
| `LATEST_BALANCE_AFTER` | a cached balance ≠ its latest entry's `balanceAfter`: `{ walletId, cached, lastBalanceAfter }` |
| `TRANSACTIONS_BALANCED` | a transaction whose entries don't sum to 0, or with fewer than 2: `{ transactionId, trxId, sum, entryCount }` |
| `TOTALS_ZERO` | all entries or all cached balances don't sum to 0: `{ ledgerTotal, cachedTotal }` |
| `BALANCE_CHAIN` | an entry's `balanceAfter` ≠ the previous one's plus its amount: `{ walletId, seq, balanceAfter, expected }` |

---

## Error codes

Every code the auth endpoints return:

| Code | HTTP | Details | Retry? |
|---|---|---|---|
| `VALIDATION_ERROR` | 400 | `[{ path, message }]` (the rules PUTs add a `code`: see the rules validation codes), or `{ field, reason }` for a malformed upload | fix the input |
| `PHONE_TAKEN` | 409 | | no: log in instead |
| `NID_TAKEN` | 409 | | no |
| `OTP_COOLDOWN` | 429 | `{ retryAfterSeconds }` | after the wait |
| `OTP_INVALID` | 400 | `{ attemptsLeft }` | with the right code |
| `OTP_EXPIRED` | 400 | | request a new code |
| `OTP_LOCKED` | 429 | | request a new code |
| `OTP_SEND_FAILED` | 502 | | **yes, immediately** (nothing was kept, no cooldown) |
| `REGISTRATION_TOKEN_INVALID` | 401 | | restart from step 1 |
| `MISSING_FILE` | 400 | `{ field }` | add the file |
| `UPLOAD_FAILED` | 502 | | **yes, with the same token** (nothing was saved) |
| `FILE_TOO_LARGE` | 413 | | with a smaller image |
| `UNSUPPORTED_FILE_TYPE` | 415 | | with a JPEG, PNG or WebP |
| `INVALID_CREDENTIALS` | 401 | `{ attemptsLeft }` for a wrong PIN | with the right PIN |
| `ACCOUNT_LOCKED` | 423 | `{ lockedUntil }` | after `lockedUntil` |
| `INVALID_PIN` | 403 | `{ attemptsLeft }` | `PATCH /auth/pin`: with the right current PIN |
| `PIN_UNCHANGED` | 422 | | `PATCH /auth/pin`: with a different new PIN |
| `ACCOUNT_FROZEN` | 403 | | no: contact support |
| `UNAUTHENTICATED` | 401 | | refresh, then retry |
| `FORBIDDEN` | 403 | | no |
| `REFRESH_TOKEN_INVALID` | 401 | | no: log in again |
| `REFRESH_IN_PROGRESS` | 409 | | **yes, once** (with the new cookie) |
| `RATE_LIMITED` | 429 | | later (see the `RateLimit` header) |

Money codes (the money POSTs, preview, lookup, history and receipts). The auth codes above that
also appear here mean the same: `ACCOUNT_LOCKED` (423, shared lockout with login), `FORBIDDEN`,
`UNAUTHENTICATED`, `VALIDATION_ERROR`, `RATE_LIMITED`.

| Code | HTTP | Details | Retry? |
|---|---|---|---|
| `IDEMPOTENCY_KEY_REQUIRED` | 400 | | add an `Idempotency-Key` header with a UUID |
| `ACCOUNT_NOT_ACTIVE` | 403 | `{ status }` (`PENDING_KYC`, `FROZEN`, `REJECTED`) | no: wait for KYC approval or contact support |
| `INVALID_PIN` | 403 | `{ attemptsLeft }` | with the right PIN (3 wrong PINs → `ACCOUNT_LOCKED`) |
| `RECEIVER_NOT_FOUND` | 404 | | with the right phone |
| `CANNOT_SEND_TO_SELF` | 422 | | no |
| `INVALID_RECEIVER` | 422 | `{ expectedRole }` | to an account of that role |
| `RECEIVER_NOT_ACTIVE` | 422 | | no: the receiver can't take money right now |
| `AMOUNT_BELOW_MINIMUM` | 422 | `{ min }` (poisha) | with a larger amount. Also: a payment whose merchant fee would be ≥ the amount |
| `AMOUNT_ABOVE_MAXIMUM` | 422 | `{ max }` (poisha) | with a smaller amount |
| `LIMIT_EXCEEDED` | 422 | the caller's own limit: `{ period: "DAY"\|"MONTH", kind: "COUNT"\|"AMOUNT", limit, used }`, all strings (poisha for `AMOUNT`) | tomorrow / next month (Asia/Dhaka), or a smaller amount |
| `RECEIVER_LIMIT_EXCEEDED` | 422 | none: the customer's totals aren't the caller's business | no: the receiving customer's own Cash In limit (day or month) is used up |
| `RECEIVER_BALANCE_LIMIT` | 422 | | no: the receiving customer would go over ৳5,00,000 |
| `INSUFFICIENT_BALANCE` | 422 | | no: the wallet doesn't have enough money (amount + fee) |
| `FEE_CHANGED` | 409 | `{ fee, total }` (poisha strings: the fee now and what would leave the wallet) | yes, after showing the new numbers: the same key with the new `expectedFee` |
| `IDEMPOTENCY_KEY_REUSED` | 409 | | no: the key was already used for a different transaction (type, amount or receiver). Use a new key for a new transaction |
| `TRANSACTION_NOT_FOUND` | 404 | | no |
| `WALLET_NOT_FOUND` | 404 | | no (an internal ledger check; not expected from these endpoints) |

Admin, file and KYC codes (`/admin/*`, `/files/private/*` and `/kyc/*`). `FORBIDDEN` (not an admin),
`UNAUTHENTICATED`, `VALIDATION_ERROR` and `RATE_LIMITED` (120 a minute per admin) mean the same as above.

| Code | HTTP | Details | Retry? |
|---|---|---|---|
| `LINK_EXPIRED_OR_INVALID` | 403 | | no: reload the KYC page for fresh links (they last 5 minutes) |
| `KYC_NOT_FOUND` | 404 | | no |
| `KYC_ALREADY_REVIEWED` | 409 | | no: another admin decided first. Reload |
| `KYC_NOT_LATEST` | 409 | | no: the user sent a newer submission. Review that one |
| `USER_STATUS_CHANGED` | 409 | `{ status }` (the user's status now) | no: reload. Also: freeze from anything but `ACTIVE`, unfreeze from anything but `FROZEN` |
| `USER_NOT_FOUND` | 404 | | no |
| `CANNOT_MODIFY_ADMIN` | 422 | | no: admins can't act on admin accounts, their own included |
| `KYC_RESUBMIT_NOT_ALLOWED` | 409 | | no: `POST /kyc/resubmit` is only for a `REJECTED` user |
| `RULE_CHANGED` | 409 | `{ current }` (the row now) | after reloading: send the edit again with the new `before` |
| `NOT_AN_AGENT` | 422 | | no: float goes only to an agent account |

A float top-up can also return the money codes `IDEMPOTENCY_KEY_REQUIRED`, `IDEMPOTENCY_KEY_REUSED`,
`INVALID_PIN`, `ACCOUNT_LOCKED`, `AMOUNT_BELOW_MINIMUM` and `AMOUNT_ABOVE_MAXIMUM`. `GET /admin/transactions/:trxId`
returns the money code `TRANSACTION_NOT_FOUND` for an unknown trxId.

Every `/admin/*` response, errors included, is sent with `Cache-Control: no-store`.

Codes any endpoint can return:

| Code | HTTP | When |
|---|---|---|
| `INVALID_JSON` | 400 | the JSON body doesn't parse |
| `PAYLOAD_TOO_LARGE` | 413 | a JSON body over 100 KB |
| `NOT_FOUND` | 404 | unknown route |
| `INTERNAL_ERROR` | 500 | a server bug; the message is generic in production |

---

## Coming next

Nothing: every endpoint in [design.md §9](design.md#9-api-v1) is built.
