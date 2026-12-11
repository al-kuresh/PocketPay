import { screen, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import bn from '../../i18n/bn.json'
import en from '../../i18n/en.json'
import { useLanguage } from '../../stores/language'
import { useSession } from '../../stores/session'
import { adminUser, stats } from '../../test/admin'
import { setScreen } from '../../test/media'
import { renderPage } from '../../test/render'
import { server } from '../../test/server'

beforeEach(() => {
  useSession.getState().signIn({ user: adminUser(), accessToken: 't' })
  server.use(http.get('/api/v1/admin/stats', () => HttpResponse.json({ success: true, data: stats() })))
})

afterEach(() => {
  vi.unstubAllGlobals()
  useLanguage.getState().setLang('en')
})

/** A number card: its value, found by the card's label. */
const card = (label: string) => screen.findByRole('group', { name: label })

describe('Dashboard', () => {
  it('the number cards from the API; money in font-amount', async () => {
    await renderPage('/admin')
    expect(within(await card(en.admin.dashboard.todayCount)).getByText('7')).toBeInTheDocument()
    expect(within(await card(en.admin.dashboard.todayVolume)).getByText('৳8,500.00')).toHaveClass('font-amount') // without the ৳1,00,000 float top-up
    expect(within(await card(en.admin.dashboard.todayFees)).getByText('৳42.50')).toHaveClass('font-amount')
    expect(within(await card(en.admin.dashboard.allTimeFees)).getByText('৳1,234.50')).toHaveClass('font-amount')
    expect(within(await card(en.admin.dashboard.eMoneyIssued)).getByText('৳2,50,000.00')).toHaveClass('font-amount')
    expect(within(await card(en.admin.dashboard.agentFloat)).getByText('৳2,40,000.00')).toHaveClass('font-amount')
  })

  it('"Volume today" leaves out float top-ups (e-money created, not moved); the per-type table still lists them', async () => {
    setScreen('desktop')
    await renderPage('/admin')
    expect(within(await card(en.admin.dashboard.todayVolume)).getByText('৳8,500.00')).toBeInTheDocument()
    const today = screen.getByRole('table', { name: en.admin.dashboard.today.replace('{{date}}', '3 Dec 2026') })
    const float = within(today).getByRole('row', { name: new RegExp(`^${en.flows.FLOAT_TOPUP.title}`) })
    expect(within(float).getByText('৳1,00,000.00')).toBeInTheDocument()
  })

  it('the pending KYC card links to the queue', async () => {
    await renderPage('/admin')
    const link = await screen.findByRole('link', { name: `${en.admin.dashboard.pendingKyc} 2` })
    expect(link).toHaveAttribute('href', '/admin/kyc')
  })

  it('from lg: users by type and status, and today per type, as tables', async () => {
    setScreen('desktop')
    await renderPage('/admin')
    const users = await screen.findByRole('table', { name: en.admin.dashboard.users })
    const customers = within(users).getByRole('row', { name: new RegExp(`^${en.roles.CUSTOMER}`) })
    expect(within(customers).getAllByRole('cell').map((c) => c.textContent)).toEqual([en.roles.CUSTOMER, '5', '1', '0', '1', '7'])
    const today = screen.getByRole('table', { name: en.admin.dashboard.today.replace('{{date}}', '3 Dec 2026') })
    const sends = within(today).getByRole('row', { name: new RegExp(`^${en.flows.SEND_MONEY.title}`) })
    expect(within(sends).getByText('3')).toBeInTheDocument()
    expect(within(sends).getByText('৳1,500.00')).toHaveClass('font-amount')
    expect(within(today).getByRole('row', { name: new RegExp(`^${en.flows.FLOAT_TOPUP.title}`) })).toBeInTheDocument()
  })

  it('below lg: the same tables as cards', async () => {
    setScreen('phone')
    await renderPage('/admin')
    expect(await screen.findByRole('list', { name: en.admin.dashboard.users })).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
  })

  it('in bn: Bangla labels and digits', async () => {
    useLanguage.getState().setLang('bn')
    await renderPage('/admin')
    expect(within(await card(bn.admin.dashboard.todayCount)).getByText('৭')).toBeInTheDocument()
    expect(within(await card(bn.admin.dashboard.todayVolume)).getByText('৳৮,৫০০.০০')).toBeInTheDocument()
    expect(within(await card(bn.admin.dashboard.agentFloat)).getByText('৳২,৪০,০০০.০০')).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: `${bn.admin.dashboard.pendingKyc} ২` })).toBeInTheDocument()
  })

  it('an error says so', async () => {
    server.use(http.get('/api/v1/admin/stats', () => HttpResponse.json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'x' } }, { status: 500 })))
    await renderPage('/admin')
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })
})
