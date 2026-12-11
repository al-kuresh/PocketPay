import { useMutation } from '@tanstack/react-query'
import { CircleCheck, CircleX } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { runReconcile, type ReconcileCheck } from '../../api/admin'
import { Button } from '../../components/ui/Button'
import { errorMessage } from '../../i18n/errors'
import { formatDateTime } from '../../lib/dates'
import { toLangDigits } from '../../lib/digits'
import { formatSignedTaka } from '../../lib/money'
import { useLanguage } from '../../stores/language'

// The mismatch fields that are money (signed poisha strings); the rest are ids, types and counts.
const MONEY = new Set(['cached', 'ledger', 'lastBalanceAfter', 'balanceAfter', 'expected', 'sum', 'ledgerTotal', 'cachedTotal'])

/** Pass or fail: always the icon and the word, never colour alone. */
function Verdict({ ok, children }: { ok: boolean; children: string }) {
  const Icon = ok ? CircleCheck : CircleX
  return (
    <span className={`inline-flex shrink-0 items-center gap-2 font-semibold ${ok ? 'text-success-dark' : 'text-danger'}`}>
      <Icon aria-hidden className="size-5 shrink-0" />
      {children}
    </span>
  )
}

function Check({ check }: { check: ReconcileCheck }) {
  const { t } = useTranslation()
  const lang = useLanguage((s) => s.lang)
  return (
    <li className="flex flex-col gap-3 border-t border-border px-6 py-4 first:border-t-0">
      {/* Not flex-wrap: the verdict would sit beside a short name and under a long one. */}
      <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
        <span className="min-w-0 flex-1 text-base text-text">{t(`admin.reconcile.names.${check.name}`)}</span>
        <Verdict ok={check.ok}>{t(check.ok ? 'admin.reconcile.passed' : 'admin.reconcile.failed')}</Verdict>
      </div>
      {check.mismatches.map((m, i) => (
        <dl key={i} className="flex flex-col gap-1 rounded-xl bg-surface-sunken p-3 text-sm wrap-anywhere">
          {Object.entries(m).map(([k, v]) => (
            <div key={k} className="flex flex-wrap gap-x-2">
              {/* A field this client has no label for yet still shows, under its own name. */}
              <dt className="text-text-muted">{t(`admin.reconcile.fields.${k}`, { defaultValue: k })}</dt>
              <dd className={MONEY.has(k) ? 'font-amount text-text' : 'text-text tabular-nums'}>
                {MONEY.has(k) ? formatSignedTaka(String(v), { lang }) : String(v)}
              </dd>
            </div>
          ))}
        </dl>
      ))}
    </li>
  )
}

/** Runs the ledger check on demand (read-only; the server audits each run) and shows the 5 checks. */
export function Reconcile() {
  const { t } = useTranslation()
  const lang = useLanguage((s) => s.lang)
  const run = useMutation({ mutationFn: runReconcile })
  const report = run.data
  const failed = report?.checks.filter((c) => !c.ok).length ?? 0

  return (
    <>
      <div className="flex flex-col gap-4">
        <p className="text-base text-text">{t('admin.reconcile.intro')}</p>
        <Button loading={run.isPending} onClick={() => run.mutate()} className="lg:max-w-xs">
          {t('admin.reconcile.run')}
        </Button>
        {run.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(t, run.error)}
          </p>
        )}
      </div>
      {report && (
        <section className="flex flex-col gap-4">
          <div role="status" className="flex flex-col gap-1">
            <Verdict ok={report.ok}>{report.ok ? t('admin.reconcile.ok') : t('admin.reconcile.notOk', { count: failed })}</Verdict>
            <p className="text-sm text-text-muted">
              {t('admin.reconcile.summary', {
                wallets: toLangDigits(String(report.checkedWallets), lang),
                transactions: toLangDigits(String(report.checkedTransactions), lang),
              })}
            </p>
            <p className="text-sm text-text-muted">{t('admin.reconcile.ranAt', { time: formatDateTime(new Date(run.submittedAt).toISOString(), lang) })}</p>
          </div>
          <ul aria-label={t('admin.reconcile.checks')} className="rounded-3xl border border-border bg-surface">
            {report.checks.map((c) => (
              <Check key={c.name} check={c} />
            ))}
          </ul>
        </section>
      )}
    </>
  )
}
