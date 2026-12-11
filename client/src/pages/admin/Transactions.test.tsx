import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TxSearch } from '../../api/admin'
import bn from '../../i18n/bn.json'
import en from '../../i18n/en.json'
import { useLanguage } from '../../stores/language'
import { useSession } from '../../stores/session'
import { adminUser, JAMAL_ID, TRX_ID, txItem } from '../../test/admin'
import { setScreen } from '../../test/media'
import { renderPage } from '../../test/render'
import { server } from '../../test/server'

const TOPUP = txItem({
  trxId: 'PPA2B3C4D5',
  type: 'FLOAT_TOPUP',
  amount: '10000000',
  fee: '0',
  from: { system: 'FLOAT' },
  to: { userId: JAMAL_ID, name: 'Jamal Uddin', phone: '01800000006', role: 'AGENT' },
  initiatedBy: { id: 'admin-1', name: 'Demo Admin', role: 'ADMIN' },
})

let bodies: TxSearch[]
let urls: string[]

beforeEach(() => {
  bodies = []
  urls = []
  useSession.getState().signIn({ user: adminUser(), accessToken: 't' })
  server.use(
    http.post('/api/v1/admin/transactions/search', async ({ request }) => {
      urls.push(request.url)
      const body = (await request.json()) as TxSearch
      bodies.push(body)
      const data = body.cursor === 'c1' ? { items: [TOPUP], nextCursor: null } : { items: [txItem()], nextCursor: 'c1' }
      return HttpResponse.json({ success: true, data })
    }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  useLanguage.getState().setLang('en')
})

const search = () => screen.getByRole('searchbox', { name: en.admin.tx.search })
const openLink = (trxId = TRX_ID) => screen.findByRole('link', { name: `Open ${trxId}` })

describe('Transactions', () => {
  it('a phone is sent once, 300 ms after the last keystroke, in the POST body and never in a URL', async () => {
    const { user } = await renderPage('/admin/transactions')
    await openLink()
    await user.type(search(), '01800000007')
    expect(bodies.filter((b) => b.phone)).toHaveLength(0) // not per keystroke
    await waitFor(() => expect(bodies.filter((b) => b.phone)).toHaveLength(1))
    expect(bodies.at(-1)).toMatchObject({ phone: '01800000007' })
    expect(bodies.at(-1)?.trxId).toBeUndefined()
    for (const url of urls) {
      expect(new URL(url).pathname).toBe('/api/v1/admin/transactions/search')
      expect(new URL(url).search).toBe('')
      expect(url).not.toContain('01800000007')
    }
  })

  it('a phone in Bangla digits is sent in ASCII', async () => {
    const { user } = await renderPage('/admin/transactions')
    await openLink()
    await user.type(search(), '০১৮০০০০০০০৭')
    await waitFor(() => expect(bodies.at(-1)?.phone).toBe('01800000007'))
  })

  it('a TrxID (any case) is sent as trxId', async () => {
    const { user } = await renderPage('/admin/transactions')
    await openLink()
    await user.type(search(), 'pp7k2m9qxa')
    await waitFor(() => expect(bodies.at(-1)).toMatchObject({ trxId: TRX_ID }))
    expect(bodies.at(-1)?.phone).toBeUndefined()
  })

  it('anything else says what to type and sends nothing', async () => {
    const { user } = await renderPage('/admin/transactions')
    await openLink()
    const sent = bodies.length
    await user.type(search(), '0180')
    expect(await screen.findByText(en.admin.tx.searchInvalid)).toBeInTheDocument()
    expect(search()).toHaveAttribute('aria-invalid', 'true')
    expect(bodies).toHaveLength(sent)
  })

  it('the type chips and the Dhaka date range go in the body', async () => {
    const { user } = await renderPage('/admin/transactions')
    await openLink()
    await user.click(screen.getByRole('radio', { name: en.flows.FLOAT_TOPUP.title }))
    await waitFor(() => expect(bodies.at(-1)?.type).toBe('FLOAT_TOPUP'))
    fireEvent.change(screen.getByLabelText(en.history.from), { target: { value: '2026-12-01' } })
    fireEvent.change(screen.getByLabelText(en.history.to), { target: { value: '2026-12-03' } })
    await waitFor(() => expect(bodies.some((b) => b.type === 'FLOAT_TOPUP' && b.from === '2026-12-01' && b.to === '2026-12-03')).toBe(true))
  })

  it('Load more sends the cursor', async () => {
    const { user } = await renderPage('/admin/transactions')
    await user.click(await screen.findByRole('button', { name: en.common.loadMore }))
    expect(await openLink('PPA2B3C4D5')).toBeInTheDocument()
    expect(bodies.map((b) => b.cursor)).toEqual([undefined, 'c1'])
  })

  it('from xl: a table row with both parties, money in font-amount, linking to the detail', async () => {
    setScreen('desktop')
    const { user } = await renderPage('/admin/transactions')
    await user.click(await screen.findByRole('button', { name: en.common.loadMore }))
    await openLink('PPA2B3C4D5')
    const table = screen.getByRole('table', { name: en.admin.nav.transactions })
    const row = within(table).getByRole('row', { name: new RegExp(TRX_ID) })
    expect(within(row).getByRole('link', { name: `Open ${TRX_ID}` })).toHaveAttribute('href', `/admin/transactions/${TRX_ID}`)
    expect(within(row).getByText(en.flows.SEND_MONEY.title)).toBeInTheDocument()
    expect(within(row).getByText('Nusrat Jahan')).toBeInTheDocument()
    expect(within(row).getByText('01800000007')).toBeInTheDocument()
    expect(within(row).getByText('Jamal Uddin')).toBeInTheDocument()
    expect(within(row).getByText('৳500.00')).toHaveClass('font-amount')
    expect(within(row).getByText('৳5.00')).toHaveClass('font-amount')
    expect(within(row).getByText(en.admin.tx.status.COMPLETED)).toBeInTheDocument()
    const topup = within(table).getByRole('row', { name: /PPA2B3C4D5/ })
    expect(within(topup).getByText(en.admin.tx.system.FLOAT)).toBeInTheDocument()
  })

  it.each(['phone', 'laptop'] as const)('below xl (%s): cards, no table (8 columns overflow 1024px)', async (size) => {
    setScreen(size)
    await renderPage('/admin/transactions')
    expect(within(await screen.findByRole('list', { name: en.admin.nav.transactions })).getByText('৳500.00')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('after leaving, no cached query holds the results (gcTime 0: phones)', async () => {
    const { user, router, queryClient } = await renderPage('/admin/transactions')
    await user.type(search(), '01800000007')
    await waitFor(() => expect(bodies.at(-1)?.phone).toBe('01800000007'))
    await openLink()
    const lists = () => queryClient.getQueryCache().findAll({ queryKey: ['admin', 'transactions', 'list'] })
    expect(lists().length).toBeGreaterThan(0)
    expect(lists().every((q) => q.options.gcTime === 0)).toBe(true)
    await act(() => router.navigate('/admin/users'))
    await waitFor(() => expect(lists()).toEqual([]))
    expect(JSON.stringify(queryClient.getQueryCache().findAll().map((q) => [q.queryKey, q.state.data]))).not.toContain('01800000007')
  })

  it('nothing found says so', async () => {
    server.use(http.post('/api/v1/admin/transactions/search', () => HttpResponse.json({ success: true, data: { items: [], nextCursor: null } })))
    await renderPage('/admin/transactions')
    expect(await screen.findByText(en.admin.tx.empty)).toBeInTheDocument()
  })

  it('in bn: Bangla labels and digits', async () => {
    useLanguage.getState().setLang('bn')
    await renderPage('/admin/transactions')
    const list = await screen.findByRole('list', { name: bn.admin.nav.transactions })
    expect(within(list).getByText('৳৫০০.০০')).toBeInTheDocument()
    expect(within(list).getByText(bn.flows.SEND_MONEY.title)).toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: bn.admin.tx.search })).toBeInTheDocument()
  })
})
