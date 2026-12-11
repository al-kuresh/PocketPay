import { describe, expect, it } from 'vitest'
import apiDoc from '../../../docs/api.md?raw'
import { ApiError } from '../api/client'
import bn from './bn.json'
import en from './en.json'
import { ERROR_CODES, errorMessage } from './errors'
import { i18n } from './index'

/** Every leaf as [dotted.key, value]. */
function leaves(obj: object, prefix = ''): Array<[string, unknown]> {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? leaves(v, `${prefix}${k}.`) : [[`${prefix}${k}`, v] as [string, unknown]],
  )
}
const keys = (obj: object) => leaves(obj).map(([k]) => k).sort()

describe('translations', () => {
  it('en and bn have exactly the same keys, nested ones included', () => {
    expect(keys(bn)).toEqual(keys(en))
  })

  it('no value is empty and every value is a string', () => {
    for (const [key, value] of [...leaves(en), ...leaves(bn)]) {
      expect(typeof value, key).toBe('string')
      expect((value as string).trim(), key).not.toBe('')
    }
  })
})

describe('error codes', () => {
  it('ERROR_CODES covers every code in the docs/api.md error tables', () => {
    const section = apiDoc.slice(apiDoc.indexOf('## Error codes'))
    const documented = [...section.matchAll(/^\| `([A-Z_]+)` \| \d{3} \|/gm)].map((m) => m[1])
    expect(documented.length).toBeGreaterThan(40)
    expect(documented.filter((c) => !ERROR_CODES.includes(c as never))).toEqual([])
  })

  it('every code, NETWORK_ERROR and GENERIC have an errors.<CODE> key in both files', () => {
    expect(ERROR_CODES).toContain('NETWORK_ERROR')
    for (const code of [...ERROR_CODES, 'GENERIC']) {
      expect(en.errors, code).toHaveProperty([code])
      expect(bn.errors, code).toHaveProperty([code])
    }
  })

  const t = i18n.getFixedT('en')

  it('a known code → its translated message (en and bn)', () => {
    const err = new ApiError(422, 'INSUFFICIENT_BALANCE', 'server text')
    expect(errorMessage(t, err)).toBe(en.errors.INSUFFICIENT_BALANCE)
    expect(errorMessage(i18n.getFixedT('bn'), err)).toBe(bn.errors.INSUFFICIENT_BALANCE)
    expect(errorMessage(t, new ApiError(0, 'NETWORK_ERROR', 'Network Error'))).toBe(en.errors.NETWORK_ERROR)
  })

  it('an unknown code → the generic text, never the server message', () => {
    const msg = errorMessage(t, new ApiError(418, 'BRAND_NEW_CODE', 'raw server text'))
    expect(msg).toBe(en.errors.GENERIC)
    expect(msg).not.toContain('raw server text')
  })

  it('anything that is not an ApiError → the generic text', () => {
    expect(errorMessage(t, new Error('boom'))).toBe(en.errors.GENERIC)
    expect(errorMessage(t, 'string')).toBe(en.errors.GENERIC)
    expect(errorMessage(t, undefined)).toBe(en.errors.GENERIC)
  })

  it('codes with attemptsLeft have plural keys in both files', () => {
    for (const code of ['INVALID_CREDENTIALS', 'INVALID_PIN', 'OTP_INVALID']) {
      for (const file of [en.errors, bn.errors]) {
        expect(file, code).toHaveProperty([`${code}_attempts_one`])
        expect(file, code).toHaveProperty([`${code}_attempts_other`])
      }
    }
  })

  it('INVALID_CREDENTIALS with attemptsLeft says how many are left (plural, Bangla digits in bn)', () => {
    const err = (n: number) => new ApiError(401, 'INVALID_CREDENTIALS', 'x', { attemptsLeft: n })
    expect(errorMessage(t, err(2))).toBe(en.errors.INVALID_CREDENTIALS_attempts_other.replace('{{count, number}}', '2'))
    expect(errorMessage(t, err(1))).toBe(en.errors.INVALID_CREDENTIALS_attempts_one.replace('{{count, number}}', '1'))
    const inBangla = errorMessage(i18n.getFixedT('bn'), err(2))
    expect(inBangla).toContain('২')
    expect(inBangla).not.toMatch(/[0-9]/)
  })

  it('INVALID_PIN and OTP_INVALID with attemptsLeft say it too', () => {
    expect(errorMessage(t, new ApiError(403, 'INVALID_PIN', 'x', { attemptsLeft: 2 }))).toContain('2')
    expect(errorMessage(t, new ApiError(400, 'OTP_INVALID', 'x', { attemptsLeft: 4 }))).toContain('4')
  })

  it('INVALID_CREDENTIALS without details (unknown phone) → the plain message', () => {
    expect(errorMessage(t, new ApiError(401, 'INVALID_CREDENTIALS', 'x'))).toBe(en.errors.INVALID_CREDENTIALS)
  })

  it('ACCOUNT_LOCKED with lockedUntil → the unlock time in Dhaka, in the language of t', () => {
    const err = new ApiError(423, 'ACCOUNT_LOCKED', 'x', { lockedUntil: '2026-11-24T18:30:00Z' })
    expect(errorMessage(t, err)).toContain('25 Nov 2026, 12:30 am')
    expect(errorMessage(i18n.getFixedT('bn'), err)).toContain('২৫ নভে, ২০২৬, ১২:৩০ AM')
    expect(errorMessage(t, new ApiError(423, 'ACCOUNT_LOCKED', 'x'))).toBe(en.errors.ACCOUNT_LOCKED)
  })

  it('LIMIT_EXCEEDED with details → which limit, in taka or a count, in the language of t', () => {
    const err = (d: object) => new ApiError(422, 'LIMIT_EXCEEDED', 'x', d)
    const dayAmount = err({ period: 'DAY', kind: 'AMOUNT', limit: '2500000', used: '2480000' })
    expect(errorMessage(t, dayAmount)).toBe('This would go over your daily limit of ৳25,000.00. Used today: ৳24,800.00.')
    expect(errorMessage(i18n.getFixedT('bn'), dayAmount)).toContain('৳২৫,০০০.০০')
    expect(errorMessage(t, err({ period: 'MONTH', kind: 'COUNT', limit: '50', used: '50' }))).toBe(
      "You've reached this month's limit of 50 transactions.",
    )
  })

  it('ACCOUNT_NOT_ACTIVE with status FROZEN → the frozen text; other statuses keep the "not active yet" text', () => {
    const err = (status: unknown) => new ApiError(403, 'ACCOUNT_NOT_ACTIVE', 'x', { status })
    expect(errorMessage(t, err('FROZEN'))).toBe('Your account is frozen. Please contact support.')
    expect(errorMessage(i18n.getFixedT('bn'), err('FROZEN'))).toBe('আপনার অ্যাকাউন্ট স্থগিত। সহায়তার জন্য যোগাযোগ করুন।')
    for (const status of ['PENDING_KYC', 'REJECTED', 'frozen', undefined]) {
      expect(errorMessage(t, err(status)), String(status)).toBe(en.errors.ACCOUNT_NOT_ACTIVE)
    }
    expect(errorMessage(t, new ApiError(403, 'ACCOUNT_NOT_ACTIVE', 'x'))).toBe(en.errors.ACCOUNT_NOT_ACTIVE)
  })

  it('details of the wrong shape are ignored (no "{{count}}" or "Invalid Date" leaks)', () => {
    const odd = [
      new ApiError(422, 'LIMIT_EXCEEDED', 'x', { period: 'WEEK', kind: 'AMOUNT', limit: '1', used: '1' }),
      new ApiError(422, 'LIMIT_EXCEEDED', 'x', { period: 'DAY', kind: 'AMOUNT', limit: 2500000, used: '1' }),
      new ApiError(401, 'INVALID_CREDENTIALS', 'x', { attemptsLeft: '2' }),
      new ApiError(423, 'ACCOUNT_LOCKED', 'x', { lockedUntil: 'soon' }),
      new ApiError(400, 'VALIDATION_ERROR', 'x', [{ path: 'phone', message: 'bad' }]),
    ]
    for (const err of odd) {
      const msg = errorMessage(t, err)
      expect(msg).toBe(en.errors[err.code as keyof typeof en.errors])
    }
  })
})
