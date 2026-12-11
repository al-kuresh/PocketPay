import { readFileSync } from 'node:fs'
import path from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { request, type APIRequestContext, type APIResponse, type Page } from '@playwright/test'
import { API_URL, CLIENT_DIR } from './config.ts'
import { ACCOUNTS, DEMO_PIN, test, type Account } from './fixtures.ts'

// The app's own hold time, read from its source rather than copied, so a change there reaches the
// suite. Not imported: the file is a React component. Throws if the line ever changes shape.
const holdSource = readFileSync(path.join(CLIENT_DIR, 'src/components/ui/HoldToSendButton.tsx'), 'utf8')
const holdMatch = /^export const HOLD_MS = (\d+)$/m.exec(holdSource)
if (!holdMatch?.[1]) throw new Error('HOLD_MS not found in HoldToSendButton.tsx')
export const HOLD_MS = Number(holdMatch[1])

/** Press and hold the page's hold button ("Hold to send …", "Hold to cash in …", …) past HOLD_MS, then let go. */
export async function holdToSend(page: Page) {
  await page.getByRole('button', { name: /^Hold to / }).hover()
  await page.mouse.down()
  await page.waitForTimeout(HOLD_MS + 300) // a real hold: the app times it with a real timer
  await page.mouse.up()
}

/**
 * The API as a demo account (straight to the e2e API, not through Vite), for setting up and checking
 * state. Paths are relative to /api/v1/, e.g. `api.post('admin/reconcile')`. Dispose it when done.
 */
export async function apiAs(account: Account): Promise<APIRequestContext> {
  const baseURL = `${API_URL}/api/v1/`
  const anonymous = await request.newContext({ baseURL })
  try {
    const res = await anonymous.post('auth/login', { data: { phone: ACCOUNTS[account], pin: DEMO_PIN } })
    if (!res.ok()) throw new Error(`Login as ${account} failed: HTTP ${res.status()}`)
    const { data } = (await res.json()) as { data: { accessToken: string } }
    return await request.newContext({ baseURL, extraHTTPHeaders: { Authorization: `Bearer ${data.accessToken}` } })
  } finally {
    await anonymous.dispose()
  }
}

/** The API as the demo admin (see apiAs). */
export const adminApi = () => apiAs('admin')

/** A small solid-colour PNG, made here: the suite never ships or uploads a real photo. */
export function testPng(rgb: [number, number, number], size = 64): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.writeUInt8(8, 8) // bit depth
  header.writeUInt8(2, 9) // truecolour RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, Buffer.from(rgb))]) // filter 0, then the pixels
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: size }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** The `data` of a JSON API response; a non-2xx throws with the path, status and error code only (no body). */
export async function dataOf<T>(res: APIResponse): Promise<T> {
  if (!res.ok()) {
    const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null
    throw new Error(`${new URL(res.url()).pathname}: HTTP ${res.status()} ${body?.error?.code ?? ''}`.trim())
  }
  return ((await res.json()) as { data: T }).data
}

// User ids don't change within a run (one database per run), so each is looked up once.
const userIds = new Map<Account, string>()

/** A demo account's user id, found by its full phone number (a body, never a URL: §9). */
export async function userIdOf(api: APIRequestContext, account: Account): Promise<string> {
  const known = userIds.get(account)
  if (known) return known
  const { items } = await dataOf<{ items: { id: string; phone: string }[] }>(
    await api.post('admin/users/search', { data: { q: ACCOUNTS[account] } }),
  )
  const user = items.find((u) => u.phone === ACCOUNTS[account])
  if (!user) throw new Error(`No user for the demo account ${account}`)
  userIds.set(account, user.id)
  return user.id
}

/** A demo account's status (ACTIVE, FROZEN, …), as the admin sees it. */
export async function statusOf(api: APIRequestContext, account: Account): Promise<string> {
  return (await dataOf<{ status: string }>(await api.get(`admin/users/${await userIdOf(api, account)}`))).status
}

/**
 * A demo account's wallet balance in poisha, from its own GET /me: not through the admin, whose API
 * has one per-minute budget (1000 under E2E_RELAXED_LIMITS) that the suite's admin pages and checks share.
 */
export async function balanceOf(account: Account): Promise<bigint> {
  const api = await apiAs(account)
  try {
    const { wallet } = await dataOf<{ wallet: { balance: string } | null }>(await api.get('me'))
    if (!wallet) throw new Error(`${account} has no wallet`)
    return BigInt(wallet.balance)
  } finally {
    await api.dispose()
  }
}

/** Restores the user's status to ACTIVE if a spec froze it. A no-op when it is already active. */
export async function unfreeze(api: APIRequestContext, account: Account) {
  if ((await statusOf(api, account)) !== 'FROZEN') return
  await dataOf(await api.patch(`admin/users/${await userIdOf(api, account)}/status`, { data: { action: 'UNFREEZE', reason: 'e2e: restore after the spec' } }))
}

/** A rule row as GET /admin/rules shows it: poisha strings, basis points and counts, null = no limit. */
export type RuleRow = Record<string, string | number | null>
type RulePath = `fees/${string}` | `limits/${string}`

/** The current row behind PUT /admin/rules/<path>, e.g. `fees/SEND_MONEY`. */
export async function ruleAt(api: APIRequestContext, path: RulePath): Promise<RuleRow> {
  const rules = await dataOf<{ fees: RuleRow[]; limits: RuleRow[] }>(await api.get('admin/rules'))
  const [table, type] = path.split('/') as ['fees' | 'limits', string]
  const found = rules[table].find((r) => r.type === type)
  if (!found) throw new Error(`No rule at ${path}`)
  const { type: _type, ...row } = found
  return row
}

/** PUT a rule from `before` to `after`, as an admin edit (409 RULE_CHANGED if `before` is stale). */
export async function putRule(api: APIRequestContext, path: RulePath, before: RuleRow, after: RuleRow, reason: string) {
  return dataOf(await api.put(`admin/rules/${path}`, { data: { before, after, reason } }))
}

/** Puts a rule back to `original`, whatever a spec left it as. A no-op when it already is. */
export async function restoreRule(api: APIRequestContext, path: RulePath, original: RuleRow) {
  const now = await ruleAt(api, path)
  if (JSON.stringify(now) !== JSON.stringify(original)) await putRule(api, path, now, original, 'e2e: restore after the spec')
}

// Restores run in afterEach, not in a `finally` in the test: when a test times out, Playwright abandons
// its body (the `finally` never runs), but still runs afterEach hooks, with their own time budget.

/** Each test in the file: the rule at `path` is snapshotted before it and put back after it, pass, fail or timeout. */
export function keepRule(path: RulePath) {
  let original: RuleRow | undefined
  test.beforeEach(async () => {
    const api = await adminApi()
    try {
      original = await ruleAt(api, path)
    } finally {
      await api.dispose()
    }
  })
  test.afterEach(async () => {
    if (!original) return
    const api = await adminApi()
    try {
      await restoreRule(api, path, original)
    } finally {
      await api.dispose()
    }
  })
}

/** Each test in the file: `account` is unfrozen after it, pass, fail or timeout. */
export function keepUnfrozen(account: Account) {
  test.afterEach(async () => {
    const api = await adminApi()
    try {
      await unfreeze(api, account)
    } finally {
      await api.dispose()
    }
  })
}
