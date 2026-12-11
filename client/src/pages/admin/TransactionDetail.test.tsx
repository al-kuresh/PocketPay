import { screen, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import bn from '../../i18n/bn.json'
import en from '../../i18n/en.json'
import { useLanguage } from '../../stores/language'
import { useSession } from '../../stores/session'
import { adminUser, JAMAL_ID, NUSRAT_ID, TRX_ID, txDetail } from '../../test/admin'
import { setScreen } from '../../test/media'
import { renderPage } from '../../test/render'
import { apiError, server } from '../../test/server'

let detail = txDetail()

beforeEach(() => {
  detail = txDetail()
  useSession.getState().signIn({ user: adminUser(), accessToken: 't' })
  server.use(
    http.get('/api/v1/admin/transactions/:trxId', ({ params }) =>
      params.trxId === TRX_ID ? HttpResponse.json({ success: true, data: detail }) : HttpResponse.json(apiError('TRANSACTION_NOT_FOUND'), { status: 404 }),
    ),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  useLanguage.getState().setLang('en')
})

const section = (name: string) => screen.findByRole('region', { name })

describe('Transaction detail', () => {
  it('the TrxID, type, status, amount, fee, time, initiator and note', async () => {
    await renderPage(`/admin/transactions/${TRX_ID}`)
    const s = await section(TRX_ID)
    expect(within(s).getByText(en.flows.SEND_MONEY.title)).toBeInTheDocument()
    expect(within(s).getByText(en.admin.tx.status.COMPLETED)).toBeInTheDocument()
    expect(within(s).getByText('৳500.00')).toHaveClass('font-amount')
    expect(within(s).getByText('৳5.00')).toHaveClass('font-amount')
    expect(within(s).getByText('3 Dec 2026, 11:00 am')).toBeInTheDocument() // 05:00Z is 11:00 in Dhaka
    expect(within(s).getByText('Rent for December')).toBeInTheDocument()
    expect(within(s).getByText(/Nusrat Jahan/)).toBeInTheDocument()
  })

  it('both parties with their phone, each linking to the user', async () => {
    await renderPage(`/admin/transactions/${TRX_ID}`)
    const s = await section(en.admin.tx.parties)
    expect(within(s).getByRole('link', { name: 'Nusrat Jahan' })).toHaveAttribute('href', `/admin/users/${NUSRAT_ID}`)
    expect(within(s).getByRole('link', { name: 'Jamal Uddin' })).toHaveAttribute('href', `/admin/users/${JAMAL_ID}`)
    expect(within(s).getByText('01800000007')).toBeInTheDocument()
  })

  it('from lg: the ledger entries with each balance after, a system wallet by name, and the sum of 0', async () => {
    setScreen('desktop')
    await renderPage(`/admin/transactions/${TRX_ID}`)
    const s = await section(en.admin.tx.entries)
    const rows = within(within(s).getByRole('table')).getAllByRole('row').slice(1)
    expect(rows.map((r) => within(r).getAllByRole('cell').map((c) => c.textContent))).toEqual([
      ['Nusrat Jahan01800000007', '−৳505.00', '৳1,000.00'],
      ['Jamal Uddin01800000006', '+৳500.00', '৳2,500.00'],
      [en.admin.tx.system.FEES, '+৳5.00', '৳1,234.50'],
    ])
    expect(within(s).getByText(/^Sum of entries/)).toHaveTextContent('৳0.00')
  })

  it('entries that do not sum to 0 show the sum as a problem, in words', async () => {
    detail = txDetail({ entries: [...txDetail().entries.slice(0, 2)] })
    await renderPage(`/admin/transactions/${TRX_ID}`)
    const s = await section(en.admin.tx.entries)
    expect(within(s).getByText(/^Sum of entries/)).toHaveTextContent('−৳5.00')
    expect(within(s).getByText(en.admin.tx.unbalanced)).toBeInTheDocument()
  })

  it('an unknown TrxID says so, with a way back', async () => {
    await renderPage('/admin/transactions/PPZZZZZZZZ')
    expect(await screen.findByRole('alert')).toHaveTextContent(en.errors.TRANSACTION_NOT_FOUND)
    expect(screen.getByRole('link', { name: en.admin.tx.back })).toHaveAttribute('href', '/admin/transactions')
  })

  it('the detail (with phones) leaves the cache with the page: gcTime 0', async () => {
    const { queryClient } = await renderPage(`/admin/transactions/${TRX_ID}`)
    await section(TRX_ID)
    const q = queryClient.getQueryCache().findAll({ queryKey: ['admin', 'transactions', 'detail'] })
    expect(q.length).toBe(1)
    expect(q[0].options.gcTime).toBe(0)
  })

  it('in bn: Bangla labels and digits', async () => {
    useLanguage.getState().setLang('bn')
    await renderPage(`/admin/transactions/${TRX_ID}`)
    const s = await section(TRX_ID)
    expect(within(s).getByText('৳৫০০.০০')).toBeInTheDocument()
    expect(within(s).getByText(bn.flows.SEND_MONEY.title)).toBeInTheDocument()
    expect(await section(bn.admin.tx.entries)).toBeInTheDocument()
  })
})
