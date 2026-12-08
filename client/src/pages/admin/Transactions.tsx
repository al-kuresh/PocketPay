import { useInfiniteQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { searchTransactions, type AdminTx, type StatsTxType } from '../../api/admin'
import { ChipGroup } from '../../components/ui/ChipGroup'
import { DataTable } from '../../components/ui/DataTable'
import { Input } from '../../components/ui/Input'
import { StatusBadge } from '../../components/ui/StatusBadge'
import { dhakaToday, formatDateTime } from '../../lib/dates'
import { toAsciiDigits } from '../../lib/digits'
import { formatTaka } from '../../lib/money'
import { useLanguage } from '../../stores/language'
import { PagedList, PartyName } from './shared'

const TYPES: StatsTxType[] = ['SEND_MONEY', 'CASH_IN', 'CASH_OUT', 'PAYMENT', 'FLOAT_TOPUP']

type Term = { trxId?: string; phone?: string }

/** The search box → a TrxID or a phone (the server's own rules), {} when empty, null when it is neither. */
function parseTerm(text: string): Term | null {
  const s = toAsciiDigits(text.trim())
  if (!s) return {}
  if (/^01[3-9]\d{8}$/.test(s)) return { phone: s }
  const id = s.toUpperCase()
  // server/src/utils/trxId.ts: PP + 8 of A–Z and 2–9 without I, L, O.
  return /^PP[A-HJKMNP-Z2-9]{8}$/.test(id) ? { trxId: id } : null
}

/** Every transaction, newest first: a TrxID or phone search, type chips and a Dhaka date range. */
export function Transactions() {
  const { t } = useTranslation()
  const lang = useLanguage((s) => s.lang)
  const today = dhakaToday()
  const [text, setText] = useState('')
  const [term, setTerm] = useState<Term>({})
  const [invalid, setInvalid] = useState(false)
  const [filters, setFilters] = useState<{ type: StatsTxType | ''; from: string; to: string }>({ type: '', from: '', to: '' })
  const set = (patch: Partial<typeof filters>) => setFilters((f) => ({ ...f, ...patch }))
  // One request 300 ms after the last keystroke. Something that is neither a TrxID nor a phone keeps the last search.
  useEffect(() => {
    const timer = setTimeout(() => {
      const parsed = parseTerm(text)
      setInvalid(!parsed)
      if (parsed) setTerm(parsed)
    }, 300)
    return () => clearTimeout(timer)
  }, [text])

  // A POST (the phone stays out of URLs); gcTime 0: the results hold phones, so they leave the cache with the page.
  const list = useInfiniteQuery({
    queryKey: ['admin', 'transactions', 'list', { ...term, ...filters }],
    gcTime: 0,
    queryFn: ({ pageParam }) =>
      searchTransactions({
        ...term,
        type: filters.type || undefined,
        from: filters.from || undefined,
        to: filters.to || undefined,
        cursor: pageParam,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })

  return (
    <>
      <div className="flex flex-col gap-3">
        <div className="lg:max-w-md">
          <Input
            label={t('admin.tx.search')}
            hint={t('admin.tx.searchHint')}
            error={invalid ? t('admin.tx.searchInvalid') : undefined}
            type="search"
            value={text}
            maxLength={20}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <ChipGroup
          legend={t('history.type')}
          name="type"
          value={filters.type}
          options={[{ value: '' as const, label: t('history.all') }, ...TYPES.map((type) => ({ value: type, label: t(`flows.${type}.title`) }))]}
          onChange={(type) => set({ type })}
        />
        <div className="grid gap-3 sm:grid-cols-2 lg:max-w-2xl">
          {/* The inputs' own YYYY-MM-DD, which the API reads as Dhaka days (as in History). */}
          <Input label={t('history.from')} type="date" value={filters.from} max={filters.to || today} onChange={(e) => set({ from: e.target.value })} />
          <Input label={t('history.to')} type="date" value={filters.to} min={filters.from || undefined} max={today} onChange={(e) => set({ to: e.target.value })} />
        </div>
      </div>
      <PagedList query={list} emptyTitle={t('admin.tx.empty')} emptyBody={t('admin.tx.emptyBody')}>
        {(items: AdminTx[]) => (
          <DataTable
            caption={t('admin.nav.transactions')}
            rows={items}
            rowKey={(tx) => tx.trxId}
            tableFrom="xl" // 8 columns: 850px of table in the 705px card at 1024
            columns={[
              {
                header: t('admin.tx.trxId'),
                cell: (tx) => (
                  <Link
                    to={`/admin/transactions/${tx.trxId}`}
                    aria-label={t('admin.tx.open', { trxId: tx.trxId })}
                    className="inline-flex min-h-11 items-center font-semibold text-primary-dark tabular-nums hover:underline"
                  >
                    {tx.trxId}
                  </Link>
                ),
              },
              { header: t('history.type'), cell: (tx) => t(`flows.${tx.type}.title`) },
              { header: t('admin.tx.from'), cell: (tx) => <PartyName party={tx.from} /> },
              { header: t('admin.tx.to'), cell: (tx) => <PartyName party={tx.to} /> },
              { header: t('admin.tx.amount'), align: 'end', cell: (tx) => <span className="font-amount whitespace-nowrap">{formatTaka(tx.amount, { lang })}</span> },
              { header: t('admin.tx.fee'), align: 'end', cell: (tx) => <span className="font-amount whitespace-nowrap">{formatTaka(tx.fee, { lang })}</span> },
              { header: t('admin.tx.time'), cell: (tx) => <span className="whitespace-nowrap">{formatDateTime(tx.createdAt, lang)}</span> },
              { header: t('admin.tx.statusLabel'), cell: (tx) => <StatusBadge status={tx.status} label={t(`admin.tx.status.${tx.status}`)} /> },
            ]}
          />
        )}
      </PagedList>
    </>
  )
}
