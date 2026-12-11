import { useQuery } from '@tanstack/react-query'
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { getStats, type StatsTxType } from '../../api/admin'
import type { Role, UserStatus } from '../../api/types'
import { DataTable } from '../../components/ui/DataTable'
import { errorMessage } from '../../i18n/errors'
import { formatDate } from '../../lib/dates'
import { toLangDigits } from '../../lib/digits'
import { formatTaka } from '../../lib/money'
import { useLanguage } from '../../stores/language'

const ROLES: Role[] = ['CUSTOMER', 'AGENT', 'MERCHANT', 'ADMIN']
const STATUSES: UserStatus[] = ['ACTIVE', 'PENDING_KYC', 'FROZEN', 'REJECTED']
const TYPES: StatsTxType[] = ['SEND_MONEY', 'CASH_IN', 'CASH_OUT', 'PAYMENT', 'FLOAT_TOPUP']

const CARD = 'flex flex-col gap-2 rounded-3xl border border-border bg-surface p-6'
const VALUE = 'text-2xl font-semibold text-text'

/** A number card, named by its label. `money`: the value is taka (font-amount). */
function Stat({ label, money, children }: { label: string; money?: boolean; children: ReactNode }) {
  const id = useId()
  return (
    <div role="group" aria-labelledby={id} className={CARD}>
      <p id={id} className="text-sm text-text-muted">
        {label}
      </p>
      <p className={`${VALUE} ${money ? 'font-amount' : 'font-display tabular-nums'}`}>{children}</p>
    </div>
  )
}

/** The platform at a glance: number cards, then users by type × status and today's transactions by type. */
export function Dashboard() {
  const { t } = useTranslation()
  const lang = useLanguage((s) => s.lang)
  const query = useQuery({ queryKey: ['admin', 'stats'], queryFn: getStats })

  if (query.isPending) return <div aria-hidden className="h-96 animate-pulse rounded-3xl bg-surface-sunken" />
  if (!query.data)
    return (
      <p role="alert" className="text-sm text-danger">
        {errorMessage(t, query.error)}
      </p>
    )

  const s = query.data
  const n = (count: number) => toLangDigits(String(count), lang)
  const taka = (poisha: string) => formatTaka(poisha, { lang })
  const byType = TYPES.map((type) => ({ type, ...s.today.byType[type] }))
  const todayCount = byType.reduce((sum, r) => sum + r.count, 0)
  // Money users moved: a float top-up creates e-money, so it is only in the per-type table.
  const todayVolume = byType.reduce((sum, r) => (r.type === 'FLOAT_TOPUP' ? sum : sum + BigInt(r.amount)), 0n).toString()

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Link to="/admin/kyc" className={`${CARD} transition duration-150 ease-out-quint hover:border-primary-dark`}>
          <p className="text-sm text-primary-dark">{t('admin.dashboard.pendingKyc')}</p>
          <p className={`${VALUE} font-display tabular-nums`}>{n(s.pendingKyc)}</p>
        </Link>
        <Stat label={t('admin.dashboard.todayCount')}>{n(todayCount)}</Stat>
        <Stat label={t('admin.dashboard.todayVolume')} money>
          {taka(todayVolume)}
        </Stat>
        <Stat label={t('admin.dashboard.todayFees')} money>
          {taka(s.today.fees)}
        </Stat>
        <Stat label={t('admin.dashboard.allTimeFees')} money>
          {taka(s.fees.allTime)}
        </Stat>
        <Stat label={t('admin.dashboard.eMoneyIssued')} money>
          {taka(s.eMoneyIssued)}
        </Stat>
        <Stat label={t('admin.dashboard.agentFloat')} money>
          {taka(s.agentFloat)}
        </Stat>
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="font-display text-lg font-semibold text-text">{t('admin.dashboard.today', { date: formatDate(s.today.date, lang) })}</h2>
        <DataTable
          caption={t('admin.dashboard.today', { date: formatDate(s.today.date, lang) })}
          rows={byType}
          rowKey={(r) => r.type}
          columns={[
            { header: t('admin.dashboard.type'), cell: (r) => t(`flows.${r.type}.title`) },
            { header: t('admin.dashboard.count'), align: 'end', cell: (r) => <span className="tabular-nums">{n(r.count)}</span> },
            { header: t('admin.dashboard.amount'), align: 'end', cell: (r) => <span className="font-amount">{taka(r.amount)}</span> },
          ]}
        />
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="font-display text-lg font-semibold text-text">{t('admin.dashboard.users')}</h2>
        <DataTable
          caption={t('admin.dashboard.users')}
          rows={ROLES}
          rowKey={(role) => role}
          columns={[
            { header: t('admin.fields.role'), cell: (role) => t(`roles.${role}`) },
            ...STATUSES.map((status) => ({
              header: t(`status.${status}`),
              align: 'end' as const,
              cell: (role: Role) => <span className="tabular-nums">{n(s.users[role][status])}</span>,
            })),
            {
              header: t('admin.dashboard.total'),
              align: 'end',
              cell: (role) => <span className="font-semibold tabular-nums">{n(STATUSES.reduce((sum, st) => sum + s.users[role][st], 0))}</span>,
            },
          ]}
        />
      </section>
    </>
  )
}
