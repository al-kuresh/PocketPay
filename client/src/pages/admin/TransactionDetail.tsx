import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router'
import { getTransaction } from '../../api/admin'
import { DataTable } from '../../components/ui/DataTable'
import { StatusBadge } from '../../components/ui/StatusBadge'
import { errorMessage } from '../../i18n/errors'
import { formatDateTime } from '../../lib/dates'
import { formatSignedTaka, formatTaka } from '../../lib/money'
import { useLanguage } from '../../stores/language'
import { BackLink, Field, PartyName, Section } from './shared'

/** One transaction: what, who, when, and every ledger entry with the balance it left. */
export function TransactionDetail() {
  const { trxId = '' } = useParams()
  const { t } = useTranslation()
  const lang = useLanguage((s) => s.lang)
  // gcTime 0: the detail holds both parties' phones.
  const query = useQuery({ queryKey: ['admin', 'transactions', 'detail', trxId], queryFn: () => getTransaction(trxId), gcTime: 0 })
  const back = <BackLink to="/admin/transactions">{t('admin.tx.back')}</BackLink>

  if (query.isPending) return <div aria-hidden className="h-96 animate-pulse rounded-3xl bg-surface-sunken" />
  if (!query.data)
    return (
      <>
        {back}
        <p role="alert" className="text-sm text-danger">
          {errorMessage(t, query.error)}
        </p>
      </>
    )

  const tx = query.data
  const sum = tx.entries.reduce((total, e) => total + BigInt(e.amount), 0n).toString()

  return (
    <>
      {back}
      <Section id="tx-summary" title={tx.trxId}>
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label={t('history.type')}>{t(`flows.${tx.type}.title`)}</Field>
          <Field label={t('admin.tx.statusLabel')}>
            <StatusBadge status={tx.status} label={t(`admin.tx.status.${tx.status}`)} />
          </Field>
          <Field label={t('admin.tx.time')}>{formatDateTime(tx.createdAt, lang)}</Field>
          <Field label={t('admin.tx.amount')}>
            <span className="font-amount text-xl">{formatTaka(tx.amount, { lang })}</span>
          </Field>
          <Field label={t('admin.tx.fee')}>
            <span className="font-amount text-xl">{formatTaka(tx.fee, { lang })}</span>
          </Field>
          <Field label={t('admin.tx.initiatedBy')}>{`${tx.initiatedBy.name} (${t(`roles.${tx.initiatedBy.role}`)})`}</Field>
          {tx.note && <Field label={t('admin.tx.note')}>{tx.note}</Field>}
        </dl>
      </Section>
      <Section id="tx-parties" title={t('admin.tx.parties')}>
        <dl className="grid gap-4 sm:grid-cols-2">
          <Field label={t('admin.tx.from')}>
            <PartyName party={tx.from} link />
          </Field>
          <Field label={t('admin.tx.to')}>
            <PartyName party={tx.to} link />
          </Field>
        </dl>
      </Section>
      <Section id="tx-entries" title={t('admin.tx.entries')}>
        <DataTable
          caption={t('admin.tx.entries')}
          rows={tx.entries}
          rowKey={(e) => e.walletId}
          columns={[
            { header: t('admin.tx.wallet'), cell: (e) => <PartyName party={e.wallet} /> },
            { header: t('admin.tx.amount'), align: 'end', cell: (e) => <span className="font-amount whitespace-nowrap">{formatSignedTaka(e.amount, { lang, plus: true })}</span> },
            { header: t('admin.tx.balanceAfter'), align: 'end', cell: (e) => <span className="font-amount whitespace-nowrap">{formatSignedTaka(e.balanceAfter, { lang })}</span> },
          ]}
        />
        {/* A posted transaction always sums to 0 (the ledger's own guard); say so plainly if it ever doesn't. */}
        <p className="text-sm text-text">
          {t('admin.tx.entriesSum')} <span className="font-amount">{formatSignedTaka(sum, { lang })}</span>
        </p>
        {sum !== '0' && (
          <p role="alert" className="text-sm font-semibold text-danger">
            {t('admin.tx.unbalanced')}
          </p>
        )}
      </Section>
    </>
  )
}
