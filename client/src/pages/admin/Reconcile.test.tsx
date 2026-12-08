import { screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import bn from '../../i18n/bn.json'
import en from '../../i18n/en.json'
import type { ReconcileReport } from '../../api/admin'
import { useLanguage } from '../../stores/language'
import { useSession } from '../../stores/session'
import { adminUser, reconcileBroken, reconcileOk } from '../../test/admin'
import { renderPage } from '../../test/render'
import { server } from '../../test/server'

let runs: number
let report: ReconcileReport

beforeEach(() => {
  runs = 0
  report = reconcileOk()
  useSession.getState().signIn({ user: adminUser(), accessToken: 't' })
  server.use(
    http.post('/api/v1/admin/reconcile', () => {
      runs++
      return HttpResponse.json({ success: true, data: report })
    }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  useLanguage.getState().setLang('en')
})

const checks = () => screen.findByRole('list', { name: en.admin.reconcile.checks })

describe('Reconcile', () => {
  it('nothing runs until the button is pressed', async () => {
    await renderPage('/admin/reconcile')
    expect(await screen.findByRole('button', { name: en.admin.reconcile.run })).toBeEnabled()
    expect(runs).toBe(0)
    expect(screen.queryByRole('list', { name: en.admin.reconcile.checks })).not.toBeInTheDocument()
  })

  it('a clean ledger: 5 rows, each "Passed" with its icon, the summary and the time it ran', async () => {
    const { user } = await renderPage('/admin/reconcile')
    await user.click(await screen.findByRole('button', { name: en.admin.reconcile.run }))
    const rows = within(await checks()).getAllByRole('listitem')
    expect(rows).toHaveLength(5)
    for (const row of rows) {
      expect(within(row).getByText(en.admin.reconcile.passed)).toBeInTheDocument()
      expect(row.querySelector('svg')).not.toBeNull() // the icon, beside the text
    }
    expect(within(rows[0]).getByText(en.admin.reconcile.names.WALLET_BALANCES)).toBeInTheDocument()
    expect(screen.getByText(en.admin.reconcile.ok)).toBeInTheDocument()
    expect(screen.getByText(/^Ran at /)).toBeInTheDocument()
    expect(runs).toBe(1)
  })

  it('a broken ledger: the failing checks say "Failed" and list each mismatch, money as taka', async () => {
    report = reconcileBroken()
    const { user } = await renderPage('/admin/reconcile')
    await user.click(await screen.findByRole('button', { name: en.admin.reconcile.run }))
    const list = await checks()
    const wallets = within(list).getByText(en.admin.reconcile.names.WALLET_BALANCES).closest('li')!
    expect(within(wallets).getByText(en.admin.reconcile.failed)).toBeInTheDocument()
    expect(within(wallets).getByText('a1b2c3d4-0000-4000-8000-000000000001')).toBeInTheDocument()
    expect(within(wallets).getByText('৳50,001.00')).toBeInTheDocument()
    expect(within(wallets).getByText('৳50,000.00')).toBeInTheDocument()
    const chain = within(list).getByText(en.admin.reconcile.names.BALANCE_CHAIN).closest('li')!
    expect(within(chain).getByText(en.admin.reconcile.passed)).toBeInTheDocument()
    expect(within(list).getAllByText(en.admin.reconcile.failed)).toHaveLength(3)
    expect(screen.getByText(en.admin.reconcile.notOk_other.replace('{{count, number}}', '3'))).toBeInTheDocument()
  })

  it('mismatch fields have translated labels; the values stay formatted money', async () => {
    report = reconcileBroken()
    const { user } = await renderPage('/admin/reconcile')
    await user.click(await screen.findByRole('button', { name: en.admin.reconcile.run }))
    const list = await checks()
    const wallets = within(list).getByText(en.admin.reconcile.names.WALLET_BALANCES).closest('li')!
    const value = (dl: HTMLElement, label: string) => within(dl).getByText(label).nextElementSibling?.textContent
    expect(value(wallets, en.admin.reconcile.fields.cached)).toBe('৳50,001.00')
    expect(value(wallets, en.admin.reconcile.fields.ledger)).toBe('৳50,000.00')
    expect(value(wallets, en.admin.reconcile.fields.walletId)).toBe('a1b2c3d4-0000-4000-8000-000000000001')
    expect(within(wallets).queryByText('cached')).not.toBeInTheDocument()
    const totals = within(list).getByText(en.admin.reconcile.names.TOTALS_ZERO).closest('li')!
    expect(value(totals, en.admin.reconcile.fields.cachedTotal)).toBe('৳1.00')
    // Every field reconcileLedger() can send has a label.
    expect(Object.keys(en.admin.reconcile.fields)).toEqual(expect.arrayContaining(['lastBalanceAfter', 'seq', 'balanceAfter', 'expected', 'transactionId', 'trxId', 'sum', 'entryCount', 'ledgerTotal', 'type']))
  })

  it('in bn: the mismatch labels in Bangla, money with Bangla digits', async () => {
    useLanguage.getState().setLang('bn')
    report = reconcileBroken()
    const { user } = await renderPage('/admin/reconcile')
    await user.click(await screen.findByRole('button', { name: bn.admin.reconcile.run }))
    const list = await screen.findByRole('list', { name: bn.admin.reconcile.checks })
    const wallets = within(list).getByText(bn.admin.reconcile.names.WALLET_BALANCES).closest('li')!
    expect(within(wallets).getByText(bn.admin.reconcile.fields.cached).nextElementSibling?.textContent).toBe('৳৫০,০০১.০০')
    expect(within(wallets).getByText(bn.admin.reconcile.fields.ledger).nextElementSibling?.textContent).toBe('৳৫০,০০০.০০')
    expect(bn.admin.reconcile.fields.cached).toBe('সংরক্ষিত ব্যালেন্স') // the app's spelling of ব্যালেন্স
    expect(bn.admin.reconcile.fields.ledger).toBe('লেজারের মোট')
  })

  it('the button is busy and disabled while the check runs', async () => {
    let release!: () => void
    server.use(
      http.post('/api/v1/admin/reconcile', async () => {
        await new Promise<void>((r) => (release = r))
        return HttpResponse.json({ success: true, data: reconcileOk() })
      }),
    )
    const { user } = await renderPage('/admin/reconcile')
    const button = await screen.findByRole('button', { name: en.admin.reconcile.run })
    await user.click(button)
    await waitFor(() => expect(button).toBeDisabled())
    expect(button).toHaveAttribute('aria-busy', 'true')
    release()
    await checks()
    expect(button).toBeEnabled()
  })

  it('in bn: Bangla labels', async () => {
    useLanguage.getState().setLang('bn')
    const { user } = await renderPage('/admin/reconcile')
    await user.click(await screen.findByRole('button', { name: bn.admin.reconcile.run }))
    const list = await screen.findByRole('list', { name: bn.admin.reconcile.checks })
    expect(within(list).getAllByText(bn.admin.reconcile.passed)).toHaveLength(5)
    expect(screen.getByText(bn.admin.reconcile.ok)).toBeInTheDocument()
  })

  it('a refused run (429) shows the message', async () => {
    server.use(http.post('/api/v1/admin/reconcile', () => HttpResponse.json({ success: false, error: { code: 'RATE_LIMITED', message: 'x' } }, { status: 429 })))
    const { user } = await renderPage('/admin/reconcile')
    await user.click(await screen.findByRole('button', { name: en.admin.reconcile.run }))
    expect(await screen.findByRole('alert')).toHaveTextContent(en.errors.RATE_LIMITED)
  })
})
