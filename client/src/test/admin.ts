// Fake admin API data for the admin page tests. Demo people only (the seed's Jamal Uddin and Nusrat Jahan).
import type { AdminStats, AdminTx, AdminTxDetail, AdminUser, AdminUserDetail, AuditItem, KycDetail, KycListItem, ReconcileCheck, ReconcileReport, Rules } from '../api/admin'
import type { Receipt } from '../api/types'
import { testUser } from './server'

export const JAMAL_ID = '2b0d6c1e-5f4a-4b3c-9d8e-7f6a5b4c3d2e'
export const SUBMISSION_ID = '7c9e1f2a-3b4d-4e5f-8a9b-1c2d3e4f5a6b'

/** Sign in as the demo admin. */
export const adminUser = () => testUser({ role: 'ADMIN', name: 'Demo Admin', phone: '01800000001', nidMasked: '*******001' })

export const kycItem = (overrides: Partial<KycListItem> = {}): KycListItem => ({
  id: SUBMISSION_ID,
  submittedAt: '2026-11-26T04:00:00.000Z',
  status: 'PENDING',
  user: { id: JAMAL_ID, name: 'Jamal Uddin', phone: '01800000006', role: 'AGENT', shopName: 'Jamal Store', nidMasked: '*******006' },
  ...overrides,
})

/** `n` changes the signed links, as a refetch does. */
export const kycDetail = (overrides: Partial<KycDetail> = {}, n = 1): KycDetail => ({
  id: SUBMISSION_ID,
  status: 'PENDING',
  submittedAt: '2026-11-26T04:00:00.000Z',
  reviewedAt: null,
  reason: null,
  reviewedBy: null,
  isLatest: true,
  user: {
    id: JAMAL_ID,
    name: 'Jamal Uddin',
    phone: '01800000006',
    role: 'AGENT',
    shopName: 'Jamal Store',
    dateOfBirth: '1990-01-15',
    nidNumber: '9000000006',
    status: 'PENDING_KYC',
  },
  images: {
    nidFront: `/api/v1/files/private/kyc/front.webp?exp=${n}&sig=fake-front-${n}`,
    nidBack: `/api/v1/files/private/kyc/back.webp?exp=${n}&sig=fake-back-${n}`,
    selfie: `/api/v1/files/private/kyc/selfie.webp?exp=${n}&sig=fake-selfie-${n}`,
  },
  history: [],
  ...overrides,
})

export const userRow = (overrides: Partial<AdminUser> = {}): AdminUser => ({
  id: JAMAL_ID,
  name: 'Jamal Uddin',
  phone: '01800000006',
  role: 'AGENT',
  status: 'ACTIVE',
  shopName: 'Jamal Store',
  nidMasked: '*******006',
  kycStatus: 'APPROVED',
  lockedUntil: null,
  createdAt: '2026-11-20T06:00:00.000Z',
  ...overrides,
})

export const auditItem = (overrides: Partial<AuditItem> = {}): AuditItem => ({
  id: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d',
  createdAt: '2026-11-26T05:00:00.000Z',
  action: 'USER_FROZEN',
  actor: { id: '1f2e3d4c-5b6a-4978-8a6b-5c4d3e2f1a0b', name: 'Demo Admin', role: 'ADMIN' },
  targetType: 'user',
  targetId: JAMAL_ID,
  metadata: { userId: JAMAL_ID, reason: 'Suspicious activity reported' },
  ip: '127.0.0.1',
  ...overrides,
})

export const userDetail = (overrides: Partial<AdminUserDetail> = {}): AdminUserDetail => ({
  ...userRow(),
  failedPinAttempts: 0,
  balance: '1234550',
  latestKyc: { id: SUBMISSION_ID, status: 'APPROVED' },
  recentAudit: [auditItem({ action: 'KYC_APPROVED', metadata: { submissionId: SUBMISSION_ID, userId: JAMAL_ID } })],
  ...overrides,
})

/** GET /admin/stats (fake numbers). Today's volume (the 4 user flows, not the float top-up): 850000 = ৳8,500.00; count 7. */
export const stats = (overrides: Partial<AdminStats> = {}): AdminStats => ({
  users: {
    CUSTOMER: { PENDING_KYC: 1, ACTIVE: 5, REJECTED: 1, FROZEN: 0 },
    AGENT: { PENDING_KYC: 0, ACTIVE: 2, REJECTED: 0, FROZEN: 1 },
    MERCHANT: { PENDING_KYC: 0, ACTIVE: 1, REJECTED: 0, FROZEN: 0 },
    ADMIN: { PENDING_KYC: 0, ACTIVE: 1, REJECTED: 0, FROZEN: 0 },
  },
  pendingKyc: 2,
  today: {
    date: '2026-12-03',
    byType: {
      SEND_MONEY: { count: 3, amount: '150000' },
      CASH_IN: { count: 1, amount: '500000' },
      CASH_OUT: { count: 2, amount: '200000' },
      PAYMENT: { count: 0, amount: '0' },
      FLOAT_TOPUP: { count: 1, amount: '10000000' },
    },
    fees: '4250',
  },
  fees: { allTime: '123450' },
  eMoneyIssued: '25000000',
  agentFloat: '24000000',
  ...overrides,
})

const check = (name: ReconcileCheck['name'], mismatches: ReconcileCheck['mismatches'] = []): ReconcileCheck => ({ name, ok: mismatches.length === 0, mismatches })

/** POST /admin/reconcile on a clean ledger. */
export const reconcileOk = (): ReconcileReport => ({
  ok: true,
  checkedWallets: 12,
  checkedTransactions: 40,
  ledgerTotal: '0',
  cachedTotal: '0',
  checks: [check('WALLET_BALANCES'), check('LATEST_BALANCE_AFTER'), check('TRANSACTIONS_BALANCED'), check('TOTALS_ZERO'), check('BALANCE_CHAIN')],
})

/** The Task 4 corruption case: one agent's cached balance 100 poisha too high. */
export const reconcileBroken = (): ReconcileReport => ({
  ...reconcileOk(),
  ok: false,
  cachedTotal: '100',
  checks: [
    check('WALLET_BALANCES', [{ walletId: 'a1b2c3d4-0000-4000-8000-000000000001', type: 'AGENT', cached: '5000100', ledger: '5000000' }]),
    check('LATEST_BALANCE_AFTER', [{ walletId: 'a1b2c3d4-0000-4000-8000-000000000001', cached: '5000100', lastBalanceAfter: '5000000' }]),
    check('TRANSACTIONS_BALANCED'),
    check('TOTALS_ZERO', [{ ledgerTotal: '0', cachedTotal: '100' }]),
    check('BALANCE_CHAIN'),
  ],
})

export const NUSRAT_ID = '3d4e5f6a-7b8c-4d9e-8f0a-1b2c3d4e5f6a'
export const TRX_ID = 'PP7K2M9QXA'

/** A ৳500 Send Money from Nusrat Jahan to Jamal Uddin, fee ৳5 (fake). */
export const txItem = (overrides: Partial<AdminTx> = {}): AdminTx => ({
  trxId: TRX_ID,
  type: 'SEND_MONEY',
  status: 'COMPLETED',
  amount: '50000',
  fee: '500',
  from: { userId: NUSRAT_ID, name: 'Nusrat Jahan', phone: '01800000007', role: 'CUSTOMER' },
  to: { userId: JAMAL_ID, name: 'Jamal Uddin', phone: '01800000006', role: 'CUSTOMER' },
  initiatedBy: { id: NUSRAT_ID, name: 'Nusrat Jahan', role: 'CUSTOMER' },
  createdAt: '2026-12-03T05:00:00.000Z',
  ...overrides,
})

/** txItem's detail: the 3 entries sum to 0 (−50500 + 50000 + 500). */
export const txDetail = (overrides: Partial<AdminTxDetail> = {}): AdminTxDetail => ({
  ...txItem(),
  note: 'Rent for December',
  hasIdempotencyKey: true,
  entries: [
    { walletId: 'w-nusrat', wallet: txItem().from, amount: '-50500', balanceAfter: '100000' },
    { walletId: 'w-jamal', wallet: txItem().to, amount: '50000', balanceAfter: '250000' },
    { walletId: 'w-fees', wallet: { system: 'FEES' }, amount: '500', balanceAfter: '123450' },
  ],
  ...overrides,
})

/** GET /admin/rules (fake numbers): Send Money ৳5 flat above ৳101; Cash Out 1.85% with a 1% agent share. */
export const rules = (): Rules => ({
  fees: [
    { type: 'SEND_MONEY', flatFee: '500', percentBp: 0, agentCommissionBp: 0, minAmountForFee: '10100' },
    { type: 'CASH_IN', flatFee: '0', percentBp: 0, agentCommissionBp: 0, minAmountForFee: '0' },
    { type: 'CASH_OUT', flatFee: '0', percentBp: 185, agentCommissionBp: 100, minAmountForFee: '0' },
    { type: 'PAYMENT', flatFee: '0', percentBp: 0, agentCommissionBp: 0, minAmountForFee: '0' },
  ],
  limits: [
    { type: 'SEND_MONEY', minAmount: '1000', maxPerTxn: '2500000', maxCountDay: 50, maxCountMonth: null, maxAmountDay: '5000000', maxAmountMonth: '20000000' },
    { type: 'CASH_IN', minAmount: '5000', maxPerTxn: '3000000', maxCountDay: null, maxCountMonth: null, maxAmountDay: null, maxAmountMonth: null },
    { type: 'CASH_OUT', minAmount: '5000', maxPerTxn: '2500000', maxCountDay: 10, maxCountMonth: 100, maxAmountDay: '5000000', maxAmountMonth: '20000000' },
    { type: 'PAYMENT', minAmount: '100', maxPerTxn: null, maxCountDay: null, maxCountMonth: null, maxAmountDay: null, maxAmountMonth: null },
  ],
  settings: { customerMaxBalance: '30000000', floatTopupMax: '100000000' },
})

/** POST /admin/agents/:id/float's receipt: ৳5,000 from PocketPay to Jamal Uddin, his new balance ৳7,500 (fake). */
export const floatReceipt = (amount = '500000'): Receipt => ({
  trxId: 'PP9F3T7WQB',
  type: 'FLOAT_TOPUP',
  status: 'COMPLETED',
  amount,
  fee: '0',
  note: null,
  createdAt: '2026-12-09T05:00:00.000Z',
  from: { name: 'PocketPay', phone: null, role: 'SYSTEM' },
  to: { name: 'Jamal Uddin', phone: '01800000006', role: 'AGENT' },
  mine: { amount, balanceAfter: '750000' },
})
