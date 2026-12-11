// Money is poisha in a string ("150050" = ৳1,500.50). Only BigInt and string maths here: never a float.
import type { Lang } from '../stores/language'
import { toAsciiDigits } from './digits'

// en-IN and bn-BD both group in lakhs (12,34,567); bn-BD also writes Bangla digits. Both format a BigInt exactly.
const whole = { en: new Intl.NumberFormat('en-IN'), bn: new Intl.NumberFormat('bn-BD') }
const twoDigits = {
  en: new Intl.NumberFormat('en-IN', { minimumIntegerDigits: 2 }),
  bn: new Intl.NumberFormat('bn-BD', { minimumIntegerDigits: 2 }),
}

/** "150050" → "৳1,500.50"; sign 'out' → "−৳500.00" (U+2212), 'in' → "+৳500.00"; lang 'bn' → "৳১,৫০০.৫০". */
export function formatTaka(poisha: string, opts: { sign?: 'in' | 'out'; lang?: Lang } = {}): string {
  if (!/^\d+$/.test(poisha)) throw new RangeError(`formatTaka: not a poisha string: "${poisha}"`)
  const lang = opts.lang ?? 'en'
  const p = BigInt(poisha)
  const sign = opts.sign === 'out' ? '−' : opts.sign === 'in' ? '+' : ''
  return `${sign}৳${whole[lang].format(p / 100n)}.${twoDigits[lang].format(p % 100n)}`
}

/**
 * What the user typed, in taka, → poisha. Accepts Bangla or ASCII digits, commas, surrounding spaces and at most
 * 2 decimals. Anything else (a sign, an exponent, 3 decimals, zero, empty) → null.
 */
export function takaToPoisha(input: string): string | null {
  const poisha = toHundredths(input)
  return poisha !== null && BigInt(poisha) > 0n ? poisha : null
}

/**
 * A number with at most 2 decimals, in hundredths, as a digit string: taka → poisha, a percent → basis points.
 * Like takaToPoisha, but 0 is allowed (a fee of ৳0). Anything else → null.
 */
export function toHundredths(input: string): string | null {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(toAsciiDigits(input).trim().replaceAll(',', ''))
  return m ? (BigInt(m[1]) * 100n + BigInt((m[2] ?? '').padEnd(2, '0'))).toString() : null
}

/** toHundredths back, for an input: "500" → "5", "185" → "1.85". No ৳, no grouping. */
export function hundredthsText(hundredths: string): string {
  const v = BigInt(hundredths)
  return v % 100n === 0n ? String(v / 100n) : `${v / 100n}.${String(v % 100n).padStart(2, '0')}`
}

/**
 * The amount as the keypad or a keyboard leaves it: `next` is what the user tried to make of `text`. Kept as ASCII
 * digits with at most 7 before the point (৳99,99,999 is past every limit and still fits the 64px amount) and 2 after.
 * Anything else (a 3rd decimal, a 2nd point, a letter, a sign) keeps the old `text`. Only takaToPoisha reads the result.
 */
export function editAmount(text: string, next: string): string {
  const clean = toAsciiDigits(next).replaceAll(',', '').replace(/^\./, '0.').replace(/^0+(?=\d)/, '')
  return /^\d{0,7}(\.\d{0,2})?$/.test(clean) ? clean : text
}

/**
 * A signed poisha string ("-500" or "500") → "−৳5.00" or "৳5.00"; `plus` writes "+৳5.00" above zero. For ledger
 * entries and system wallets, which go below zero (formatTaka itself takes only unsigned poisha).
 */
export function formatSignedTaka(poisha: string, opts: { lang?: Lang; plus?: boolean } = {}): string {
  const out = poisha.startsWith('-')
  const abs = out ? poisha.slice(1) : poisha
  return formatTaka(abs, { lang: opts.lang, sign: out ? 'out' : opts.plus && /[1-9]/.test(abs) ? 'in' : undefined })
}
