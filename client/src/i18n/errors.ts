import type { TFunction } from 'i18next'
import { ApiError } from '../api/client'

/** Every code in docs/api.md's error tables, plus the client's own NETWORK_ERROR. i18n.test.ts checks both. */
export const ERROR_CODES = [
  // auth
  'VALIDATION_ERROR',
  'PHONE_TAKEN',
  'NID_TAKEN',
  'OTP_COOLDOWN',
  'OTP_INVALID',
  'OTP_EXPIRED',
  'OTP_LOCKED',
  'OTP_SEND_FAILED',
  'REGISTRATION_TOKEN_INVALID',
  'MISSING_FILE',
  'UPLOAD_FAILED',
  'FILE_TOO_LARGE',
  'UNSUPPORTED_FILE_TYPE',
  'INVALID_CREDENTIALS',
  'ACCOUNT_LOCKED',
  'INVALID_PIN',
  'PIN_UNCHANGED',
  'ACCOUNT_FROZEN',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'REFRESH_TOKEN_INVALID',
  'REFRESH_IN_PROGRESS',
  'RATE_LIMITED',
  // money
  'IDEMPOTENCY_KEY_REQUIRED',
  'ACCOUNT_NOT_ACTIVE',
  'RECEIVER_NOT_FOUND',
  'CANNOT_SEND_TO_SELF',
  'INVALID_RECEIVER',
  'RECEIVER_NOT_ACTIVE',
  'AMOUNT_BELOW_MINIMUM',
  'AMOUNT_ABOVE_MAXIMUM',
  'LIMIT_EXCEEDED',
  'RECEIVER_LIMIT_EXCEEDED',
  'RECEIVER_BALANCE_LIMIT',
  'INSUFFICIENT_BALANCE',
  'IDEMPOTENCY_KEY_REUSED',
  'FEE_CHANGED',
  'TRANSACTION_NOT_FOUND',
  'WALLET_NOT_FOUND',
  // admin, files and KYC
  'LINK_EXPIRED_OR_INVALID',
  'KYC_NOT_FOUND',
  'KYC_ALREADY_REVIEWED',
  'KYC_NOT_LATEST',
  'USER_STATUS_CHANGED',
  'USER_NOT_FOUND',
  'CANNOT_MODIFY_ADMIN',
  'KYC_RESUBMIT_NOT_ALLOWED',
  'RULE_CHANGED',
  'NOT_AN_AGENT',
  // any endpoint
  'INVALID_JSON',
  'PAYLOAD_TOO_LARGE',
  'NOT_FOUND',
  'INTERNAL_ERROR',
  // client only (no response at all)
  'NETWORK_ERROR',
] as const

const KNOWN = new Set<string>(ERROR_CODES)

/** Codes whose `details.attemptsLeft` the message shows (key `errors.<CODE>_attempts`, plural). */
const WITH_ATTEMPTS = new Set(['INVALID_CREDENTIALS', 'INVALID_PIN', 'OTP_INVALID'])

/**
 * The translated text for a failed call. Never the server's `message`: an unknown code or a non-ApiError is GENERIC.
 * Known details are included: attempts left, and the unlock time (Dhaka, in t's language). Odd details are ignored.
 */
export function errorMessage(t: TFunction, err: unknown): string {
  if (!(err instanceof ApiError) || !KNOWN.has(err.code)) return t('errors.GENERIC')
  const details =
    err.details && typeof err.details === 'object' && !Array.isArray(err.details) ? (err.details as Record<string, unknown>) : {}
  if (WITH_ATTEMPTS.has(err.code) && Number.isInteger(details.attemptsLeft)) {
    return t(`errors.${err.code}_attempts`, { count: details.attemptsLeft as number })
  }
  if (err.code === 'ACCOUNT_LOCKED' && typeof details.lockedUntil === 'string' && !Number.isNaN(Date.parse(details.lockedUntil))) {
    return t('errors.ACCOUNT_LOCKED_until', { until: details.lockedUntil })
  }
  // { period: DAY|MONTH, kind: COUNT|AMOUNT, limit, used }: digit strings (poisha for AMOUNT)
  if (
    err.code === 'LIMIT_EXCEEDED' &&
    (details.period === 'DAY' || details.period === 'MONTH') &&
    (details.kind === 'COUNT' || details.kind === 'AMOUNT') &&
    [details.limit, details.used].every((v) => typeof v === 'string' && /^\d+$/.test(v))
  ) {
    return t(`errors.LIMIT_EXCEEDED_${details.period}_${details.kind}`, { limit: details.limit, used: details.used })
  }
  // { fee, total }: poisha digit strings
  if (err.code === 'FEE_CHANGED' && [details.fee, details.total].every((v) => typeof v === 'string' && /^\d+$/.test(v))) {
    return t('errors.FEE_CHANGED_new', { fee: details.fee, total: details.total })
  }
  // { status }: a frozen account gets "contact support", not the PENDING_KYC "isn't active yet" text
  if (err.code === 'ACCOUNT_NOT_ACTIVE' && details.status === 'FROZEN') return t('errors.ACCOUNT_NOT_ACTIVE_frozen')
  return t(`errors.${err.code}`)
}
