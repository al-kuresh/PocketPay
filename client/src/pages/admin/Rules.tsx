import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getRules, putRule, type RuleType } from '../../api/admin'
import { ApiError } from '../../api/client'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Input } from '../../components/ui/Input'
import { useToast } from '../../components/ui/toast-context'
import { errorMessage } from '../../i18n/errors'
import { toAsciiDigits, toLangDigits } from '../../lib/digits'
import { formatTaka, hundredthsText, toHundredths } from '../../lib/money'
import { useLanguage } from '../../stores/language'
import { Section } from './shared'

const TYPES: RuleType[] = ['SEND_MONEY', 'CASH_IN', 'CASH_OUT', 'PAYMENT']

/** money: poisha string, typed in taka. percent: basis points (a number), typed in %. count: a whole number. */
type Kind = 'money' | 'percent' | 'count'
/** `optional`: empty means no limit (null). */
interface FieldDef {
  name: string
  kind: Kind
  optional?: boolean
}
type Row = Record<string, string | number | null>
type Draft = Record<string, string>
interface FieldError {
  key: string
  than?: string
}

const FEE_FIELDS = (type: RuleType): FieldDef[] => [
  { name: 'flatFee', kind: 'money' },
  { name: 'percentBp', kind: 'percent' },
  // Only Cash Out has one; the other rows keep their 0 in `after`, unseen.
  ...(type === 'CASH_OUT' ? [{ name: 'agentCommissionBp', kind: 'percent' } as const] : []),
  { name: 'minAmountForFee', kind: 'money' },
]
const LIMIT_FIELDS: FieldDef[] = [
  { name: 'minAmount', kind: 'money' },
  { name: 'maxPerTxn', kind: 'money', optional: true },
  { name: 'maxCountDay', kind: 'count', optional: true },
  { name: 'maxCountMonth', kind: 'count', optional: true },
  { name: 'maxAmountDay', kind: 'money', optional: true },
  { name: 'maxAmountMonth', kind: 'money', optional: true },
]

/** The stored value as an input shows it: "500" poisha → "5", 185 bp → "1.85", null → "". */
function toText(kind: Kind, v: Row[string]) {
  if (v === null) return ''
  return kind === 'count' ? String(v) : hundredthsText(String(v))
}

/** What was typed → the API's value, or the i18n key of what is wrong. Only string and BigInt maths for money. */
function parse(f: FieldDef, text: string): { value: Row[string] } | { error: string } {
  const s = toAsciiDigits(text).trim()
  if (s === '') return f.optional ? { value: null } : { error: 'required' }
  if (f.kind === 'count') return /^\d{1,10}$/.test(s) ? { value: Number(s) } : { error: 'count' }
  const v = toHundredths(s)
  if (f.kind === 'money') return v === null ? { error: 'money' } : { value: v }
  return v !== null && BigInt(v) <= 10_000n ? { value: Number(v) } : { error: 'percent' }
}

/** The server's stable 400 codes (docs/api.md) → `admin.rules.errors.*`. An unknown code shows "invalid". */
const SERVER_CODES: Record<string, string> = {
  NOT_POISHA: 'money',
  PERCENT_OUT_OF_RANGE: 'percent',
  COUNT_OUT_OF_RANGE: 'count',
  COMMISSION_NOT_CASH_OUT: 'commissionOnlyCashOut',
  COMMISSION_ABOVE_FEE: 'commissionAboveFee',
  FLAT_AND_PERCENT: 'flatOrPercent',
  ABOVE_HIGHER_LIMIT: 'notMoreThan',
  NOT_POSITIVE: 'aboveZero',
}

interface RuleFormProps {
  /** Already translated: the form's name and the dialog's "Change …?". */
  name: string
  heading?: string
  fields: FieldDef[]
  /** The row as loaded (no `type`): sent back as `before`. */
  row: Row
  path: string
  /** What the admin had typed when a 409 reloaded the row: shown beside the new values. */
  typed?: Draft
  onConflict(draft: Draft): void
  onSaved(): void
}

/** One rule row's fields, Save → a dialog with each change (before → after) and a reason → PUT. */
function RuleForm({ name, heading, fields, row, path, typed, onConflict, onSaved }: RuleFormProps) {
  const { t, i18n } = useTranslation()
  const lang = useLanguage((s) => s.lang)
  const toast = useToast()
  const [draft, setDraft] = useState<Draft>(() => Object.fromEntries(fields.map((f) => [f.name, toText(f.kind, row[f.name])])))
  // Per field: the `admin.rules.errors.*` key (and the higher field, for notMoreThan), translated when shown, so a
  // language switch translates it too.
  const [errors, setErrors] = useState<Record<string, FieldError>>({})
  const [noChanges, setNoChanges] = useState(false)
  const [pending, setPending] = useState<{ after: Row; changed: FieldDef[] } | null>(null)
  const [reason, setReason] = useState('')
  const [failure, setFailure] = useState<string | null>(null)
  const put = useMutation({ mutationFn: (body: { before: Row; after: Row; reason: string }) => putRule(path, body) })
  const label = (field: string) => t(`admin.rules.fields.${field}`)

  function show(f: FieldDef, v: Row[string]) {
    if (v === null) return t('admin.rules.noLimit')
    if (f.kind === 'money') return formatTaka(String(v), { lang })
    if (f.kind === 'percent') return `${toLangDigits(hundredthsText(String(v)), lang)}%`
    return new Intl.NumberFormat(lang === 'bn' ? 'bn-BD' : 'en-IN').format(Number(v))
  }

  function save() {
    const after: Row = { ...row }
    const found: Record<string, FieldError> = {}
    for (const f of fields) {
      const r = parse(f, draft[f.name])
      if ('error' in r) found[f.name] = { key: r.error }
      else after[f.name] = r.value
    }
    setErrors(found)
    if (Object.keys(found).length > 0) return
    const changed = fields.filter((f) => after[f.name] !== row[f.name])
    setNoChanges(changed.length === 0)
    if (changed.length === 0) return
    setFailure(null)
    setPending({ after, changed })
  }

  function confirm() {
    if (!pending) return
    put.mutate(
      { before: row, after: pending.after, reason: reason.trim() },
      {
        onSuccess: () => {
          setPending(null)
          setReason('')
          toast.show(t('admin.rules.saved'), 'success')
          onSaved()
        },
        onError: (err) => {
          const code = err instanceof ApiError ? err.code : ''
          if (code === 'RULE_CHANGED') {
            setPending(null)
            toast.show(errorMessage(t, err))
            onConflict(draft)
            return
          }
          const marked = err instanceof ApiError && code === 'VALIDATION_ERROR' ? serverFieldErrors(err) : {}
          if (Object.keys(marked).length > 0) {
            setPending(null)
            setErrors(marked)
            return
          }
          setFailure(errorMessage(t, err)) // the network, the rate limit: stay in the dialog
        },
      },
    )
  }

  /** `[{ path: 'after.<field>', code, than? }]` → this form's fields. */
  function serverFieldErrors(err: ApiError) {
    const marked: Record<string, FieldError> = {}
    type Issue = { path?: unknown; code?: unknown; than?: unknown }
    for (const issue of Array.isArray(err.details) ? (err.details as Issue[]) : []) {
      const field = typeof issue.path === 'string' ? issue.path.replace(/^after\./, '') : ''
      if (!fields.some((f) => f.name === field)) continue
      const key = typeof issue.code === 'string' ? SERVER_CODES[issue.code] : undefined
      const than = typeof issue.than === 'string' ? issue.than : ''
      // notMoreThan needs the higher field's name; without a known one it says only "check".
      const known = key && (key !== 'notMoreThan' || i18n.exists(`admin.rules.fields.${than}`))
      marked[field] = known ? { key, than } : { key: 'invalid' }
    }
    return marked
  }

  return (
    <form
      aria-label={name}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
      className="flex flex-col gap-4"
    >
      {heading && <h3 className="text-base font-semibold text-text">{heading}</h3>}
      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map((f) => {
          const was = typed?.[f.name]
          return (
            <div key={f.name} className="flex flex-col gap-1">
              <Input
                label={label(f.name)}
                inputMode={f.kind === 'count' ? 'numeric' : 'decimal'}
                autoComplete="off"
                value={draft[f.name]}
                error={errors[f.name] && t(`admin.rules.errors.${errors[f.name].key}`, { field: label(errors[f.name].than ?? '') })}
                hint={f.optional ? t('admin.rules.noLimitHint') : undefined}
                onChange={(e) => {
                  setDraft((d) => ({ ...d, [f.name]: e.target.value }))
                  setNoChanges(false)
                }}
                className="font-display tabular-nums"
              />
              {was !== undefined && was !== toText(f.kind, row[f.name]) && (
                <p className="text-sm text-warning-dark">{t('admin.rules.youTyped', { value: was || t('admin.rules.noLimit') })}</p>
              )}
            </div>
          )
        })}
      </div>
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:gap-4">
        {/* Secondary: 10 forms on one page; the dialog's confirm is the primary action (TASTE: one primary). */}
        <Button type="submit" variant="secondary" className="lg:max-w-xs">
          {t('admin.rules.save')}
        </Button>
        <p role="status" className="text-sm text-text-muted">
          {noChanges ? t('admin.rules.noChanges') : ''}
        </p>
      </div>
      {pending && (
        <ConfirmDialog
          title={t('admin.rules.confirmTitle', { name })}
          confirmLabel={t('admin.rules.confirm')}
          busy={put.isPending}
          reason={reason}
          onReasonChange={setReason}
          onConfirm={confirm}
          onCancel={() => setPending(null)}
        >
          <ul className="flex flex-col gap-3">
            {pending.changed.map((f) => (
              <li key={f.name} className="flex flex-col">
                <span className="text-sm text-text-muted">{label(f.name)}</span>
                <span className="font-display text-base text-text tabular-nums">{`${show(f, row[f.name])} → ${show(f, pending.after[f.name])}`}</span>
              </li>
            ))}
          </ul>
          {failure && (
            <p role="alert" className="text-sm text-danger">
              {failure}
            </p>
          )}
        </ConfirmDialog>
      )}
    </form>
  )
}

/** Fees and limits per flow, the customer balance cap and the float top-up maximum. Each edit is audited server-side. */
export function Rules() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: ['admin', 'rules'], queryFn: getRules })
  // Per form (its path): what the admin had typed when a 409 reloaded it.
  const [typed, setTyped] = useState<Record<string, Draft>>({})

  if (query.isPending) return <div aria-hidden className="h-96 animate-pulse rounded-3xl bg-surface-sunken" />
  if (!query.data)
    return (
      <p role="alert" className="text-sm text-danger">
        {errorMessage(t, query.error)}
      </p>
    )

  const rules = query.data
  const reload = () => void queryClient.invalidateQueries({ queryKey: ['admin', 'rules'] })
  /** A form's props. Keyed by its row, so a reload (a 409, a save) starts it again from the new values. */
  const form = (path: string, row: Row, fields: FieldDef[], name: string, heading?: string) => (
    <RuleForm
      key={`${path}:${JSON.stringify(row)}`}
      name={name}
      heading={heading}
      fields={fields}
      row={row}
      path={path}
      typed={typed[path]}
      onConflict={(draft) => {
        setTyped((all) => ({ ...all, [path]: draft }))
        reload()
      }}
      onSaved={() => {
        setTyped(({ [path]: _done, ...rest }) => rest)
        reload()
      }}
    />
  )
  const withoutType = <T extends { type: RuleType }>(r: T): Row => {
    const { type: _type, ...row } = r
    return row as unknown as Row
  }

  return (
    <>
      <p className="text-base text-text">{t('admin.rules.intro')}</p>
      {TYPES.map((type) => {
        const fee = rules.fees.find((r) => r.type === type)
        const limit = rules.limits.find((r) => r.type === type)
        const flow = t(`flows.${type}.title`)
        return (
          <Section key={type} id={`rules-${type}`} title={flow}>
            {fee && form(`fees/${type}`, withoutType(fee), FEE_FIELDS(type), t('admin.rules.feesOf', { flow }), t('admin.rules.fees'))}
            {limit && form(`limits/${type}`, withoutType(limit), LIMIT_FIELDS, t('admin.rules.limitsOf', { flow }), t('admin.rules.limits'))}
          </Section>
        )
      })}
      <Section id="rules-balances" title={t('admin.rules.balances')}>
        {form(
          'settings/customer-max-balance',
          { customerMaxBalance: rules.settings.customerMaxBalance },
          [{ name: 'customerMaxBalance', kind: 'money' }],
          t('admin.rules.capName'),
        )}
        {form('settings/float-topup-max', { floatTopupMax: rules.settings.floatTopupMax }, [{ name: 'floatTopupMax', kind: 'money' }], t('admin.rules.floatMaxName'))}
      </Section>
    </>
  )
}
