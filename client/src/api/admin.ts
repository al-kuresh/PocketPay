// /admin/* (docs/api.md and the Phase 7a Task 3-5 report). Every response is Cache-Control: no-store on the server;
// on the client these live only in React Query's memory, never in storage. The full NID is only in KycDetail.
import { api } from './client'
import type { Envelope, KycStatus, Role, TxType, UserStatus } from './types'

export interface Page<T> {
  items: T[]
  nextCursor: string | null
}

export interface KycListItem {
  id: string
  submittedAt: string
  status: KycStatus
  user: { id: string; name: string; phone: string; role: Role; shopName: string | null; nidMasked: string }
}

/** GET /admin/kyc/:id. `images` are signed links that work for 300 s. */
export interface KycDetail {
  id: string
  status: KycStatus
  submittedAt: string
  reviewedAt: string | null
  reason: string | null
  reviewedBy: { id: string; name: string } | null
  isLatest: boolean
  user: {
    id: string
    name: string
    phone: string
    role: Role
    shopName: string | null
    dateOfBirth: string
    nidNumber: string
    status: UserStatus
  }
  images: { nidFront: string; nidBack: string; selfie: string }
  /** The user's other submissions, newest first. */
  history: Array<{ id: string; status: KycStatus; submittedAt: string; reason: string | null }>
}

export type KycDecision = { decision: 'APPROVE' } | { decision: 'REJECT'; reason: string }

export interface AdminUser {
  id: string
  name: string
  phone: string
  role: Role
  status: UserStatus
  shopName: string | null
  nidMasked: string
  kycStatus: KycStatus | null
  lockedUntil: string | null
  createdAt: string
}

export interface AuditItem {
  id: string
  createdAt: string
  action: string
  actor: { id: string; name: string; role: Role } | null
  targetType: string | null
  targetId: string | null
  metadata: unknown
  ip: string | null
}

export interface AdminUserDetail extends AdminUser {
  failedPinAttempts: number
  /** Poisha as a string; null for an admin (no wallet). */
  balance: string | null
  latestKyc: { id: string; status: KycStatus } | null
  recentAudit: AuditItem[]
}

const get = async <T>(url: string, params?: object) => (await api.get<Envelope<T>>(url, { params })).data.data

export const listKyc = (params: { status: KycStatus; cursor?: string; limit?: number }) =>
  get<Page<KycListItem> & { pendingCount: number }>('/admin/kyc', params)

export const getKyc = (id: string) => get<KycDetail>(`/admin/kyc/${encodeURIComponent(id)}`)

export async function reviewKyc(id: string, body: KycDecision) {
  const { data } = await api.patch<Envelope<{ id: string; status: KycStatus; reviewedAt: string; reason: string | null }>>(
    `/admin/kyc/${encodeURIComponent(id)}`,
    body,
  )
  return data.data
}

/** A POST: the search term may be a full NID, which never goes in a URL. */
export async function searchUsers(body: { q?: string; role?: Role; status?: UserStatus; cursor?: string }) {
  const { data } = await api.post<Envelope<Page<AdminUser>>>('/admin/users/search', body)
  return data.data
}

export const getUser = (id: string) => get<AdminUserDetail>(`/admin/users/${encodeURIComponent(id)}`)

export async function changeUserStatus(id: string, body: { action: 'FREEZE' | 'UNFREEZE'; reason: string }) {
  const { data } = await api.patch<Envelope<{ id: string; status: UserStatus }>>(`/admin/users/${encodeURIComponent(id)}/status`, body)
  return data.data
}

export async function unlockUser(id: string) {
  const { data } = await api.post<Envelope<{ id: string; unlocked: boolean }>>(`/admin/users/${encodeURIComponent(id)}/unlock`)
  return data.data
}

/** `actorId` / `targetId`: one user's entries, by them or about them. */
export const listAudit = (params: { action?: string; from?: string; to?: string; actorId?: string; targetId?: string; cursor?: string }) =>
  get<Page<AuditItem>>('/admin/audit-logs', params)

export type StatsTxType = TxType | 'FLOAT_TOPUP'

/** GET /admin/stats. Money is poisha as a string. `today` is the Dhaka day `date`; only COMPLETED transactions. */
export interface AdminStats {
  users: Record<Role, Record<UserStatus, number>>
  pendingKyc: number
  today: { date: string; byType: Record<StatsTxType, { count: number; amount: string }>; fees: string }
  fees: { allTime: string }
  eMoneyIssued: string
  agentFloat: string
}

export const getStats = () => get<AdminStats>('/admin/stats')

/** One of reconcileLedger()'s 5 checks. A mismatch's money fields are signed poisha strings (system wallets go below 0). */
export interface ReconcileCheck {
  name: 'WALLET_BALANCES' | 'LATEST_BALANCE_AFTER' | 'TRANSACTIONS_BALANCED' | 'TOTALS_ZERO' | 'BALANCE_CHAIN'
  ok: boolean
  mismatches: Array<Record<string, string | number>>
}

/** POST /admin/reconcile: read-only (one audit row), at most 6 a minute per admin. */
export interface ReconcileReport {
  ok: boolean
  checkedWallets: number
  checkedTransactions: number
  ledgerTotal: string
  cachedTotal: string
  checks: ReconcileCheck[]
}

export async function runReconcile() {
  const { data } = await api.post<Envelope<ReconcileReport>>('/admin/reconcile')
  return data.data
}

/** A side of a transaction as an admin sees it: the full name and phone, or a system wallet. */
export type TxParty = { userId: string; name: string; phone: string; role: Role } | { system: 'FEES' | 'FLOAT' }

/** An item of POST /admin/transactions/search. */
export interface AdminTx {
  trxId: string
  type: StatsTxType
  status: 'COMPLETED' | 'REVERSED'
  amount: string
  fee: string
  from: TxParty
  to: TxParty
  initiatedBy: { id: string; name: string; role: Role }
  createdAt: string
}

/** GET /admin/transactions/:trxId. Entry amounts and balances are SIGNED poisha strings, in posting order. */
export interface AdminTxDetail extends AdminTx {
  note: string | null
  hasIdempotencyKey: boolean
  entries: Array<{ walletId: string; wallet: TxParty; amount: string; balanceAfter: string }>
}

export interface TxSearch {
  trxId?: string
  phone?: string
  type?: StatsTxType
  from?: string
  to?: string
  cursor?: string
}

/** A POST: the phone is never in a URL. */
export async function searchTransactions(body: TxSearch) {
  const { data } = await api.post<Envelope<Page<AdminTx>>>('/admin/transactions/search', body)
  return data.data
}

export const getTransaction = (trxId: string) => get<AdminTxDetail>(`/admin/transactions/${encodeURIComponent(trxId)}`)
