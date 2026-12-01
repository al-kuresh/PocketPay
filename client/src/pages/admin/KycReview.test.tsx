import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { onlineManager } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KycDetail } from '../../api/admin'
import en from '../../i18n/en.json'
import { useSession } from '../../stores/session'
import { adminUser, kycDetail, SUBMISSION_ID } from '../../test/admin'
import { renderPage } from '../../test/render'
import { apiError, server } from '../../test/server'

const PATH = `/admin/kyc/${SUBMISSION_ID}`
const DETAIL_KEY = ['admin', 'kyc', 'detail', SUBMISSION_ID]

let detailCalls: number
let detail: (n: number) => KycDetail
let patches: unknown[]
let patchAnswer: () => Response

const approved = () =>
  HttpResponse.json({
    success: true,
    data: { id: SUBMISSION_ID, status: 'APPROVED', reviewedAt: '2026-11-26T06:00:00.000Z', reason: null, user: { id: 'u', status: 'ACTIVE' } },
  })

beforeEach(() => {
  detailCalls = 0
  patches = []
  detail = (n) => kycDetail({}, n)
  patchAnswer = approved
  useSession.getState().signIn({ user: adminUser(), accessToken: 't' })
  server.use(
    http.get(`/api/v1/admin/kyc/${SUBMISSION_ID}`, () => {
      detailCalls++
      return HttpResponse.json({ success: true, data: detail(detailCalls) })
    }),
    http.patch(`/api/v1/admin/kyc/${SUBMISSION_ID}`, async ({ request }) => {
      patches.push(await request.json())
      return patchAnswer()
    }),
  )
})

afterEach(() => vi.useRealTimers())

const dialog = () => screen.getByRole('dialog')

describe('KYC review', () => {
  it('shows the full NID (font-amount), date of birth and age, role, shop and the 3 signed images', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-27T06:00:00Z'))
    await renderPage(PATH)
    expect(await screen.findByText('9000000006')).toHaveClass('font-amount')
    expect(screen.getByRole('heading', { level: 2, name: 'Jamal Uddin' })).toBeInTheDocument()
    expect(screen.getByText(/15 Jan 1990/)).toBeInTheDocument()
    expect(screen.getByText(/36 years old/)).toBeInTheDocument()
    expect(screen.getByText(en.roles.AGENT)).toBeInTheDocument()
    expect(screen.getByText('Jamal Store')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: en.admin.kyc.nidFront })).toHaveAttribute('src', kycDetail({}, 1).images.nidFront)
    expect(screen.getByRole('img', { name: en.admin.kyc.nidBack })).toHaveAttribute('src', kycDetail({}, 1).images.nidBack)
    expect(screen.getByRole('img', { name: en.admin.kyc.selfie })).toHaveAttribute('src', kycDetail({}, 1).images.selfie)
  })

  it('the 3 images are one list: side by side from lg, stacked below', async () => {
    await renderPage(PATH)
    const images = await screen.findByRole('list', { name: en.admin.kyc.documents })
    expect(within(images).getAllByRole('listitem')).toHaveLength(3)
    expect(images).toHaveClass('lg:grid-cols-3')
  })

  it('an image opens full size in a dialog', async () => {
    const { user } = await renderPage(PATH)
    await user.click(await screen.findByRole('button', { name: `Open ${en.admin.kyc.selfie} full size` }))
    expect(within(dialog()).getByRole('img', { name: en.admin.kyc.selfie })).toHaveAttribute('src', kycDetail({}, 1).images.selfie)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('an image that fails (link expired) refetches the detail once and retries with the new links; a second failure does not loop', async () => {
    await renderPage(PATH)
    fireEvent.error(await screen.findByRole('img', { name: en.admin.kyc.nidFront }))
    // The other two failing at once (the same expired batch) don't add refetches.
    fireEvent.error(screen.getByRole('img', { name: en.admin.kyc.selfie }))
    await waitFor(() =>
      expect(screen.getByRole('img', { name: en.admin.kyc.nidFront })).toHaveAttribute('src', kycDetail({}, 2).images.nidFront),
    )
    expect(screen.getByRole('img', { name: en.admin.kyc.selfie })).toHaveAttribute('src', kycDetail({}, 2).images.selfie)
    expect(detailCalls).toBe(2)
    // Failing again with the fresh links: a message, no third request.
    fireEvent.error(screen.getByRole('img', { name: en.admin.kyc.nidFront }))
    expect(await screen.findByText(en.admin.kyc.imageFailed)).toBeInTheDocument()
    await new Promise((r) => setTimeout(r, 50))
    expect(detailCalls).toBe(2)
  })

  it('earlier submissions show with their reasons', async () => {
    detail = (n) =>
      kycDetail(
        { history: [{ id: 'old', status: 'REJECTED', submittedAt: '2026-11-20T04:00:00.000Z', reason: 'The NID photo is blurry. Please retake it in good light.' }] },
        n,
      )
    await renderPage(PATH)
    const earlier = await screen.findByRole('region', { name: en.admin.kyc.earlier })
    expect(within(earlier).getByText(en.kycStatus.REJECTED)).toBeInTheDocument()
    expect(within(earlier).getByText(/The NID photo is blurry/)).toBeInTheDocument()
  })

  it('approve: a dialog naming the person, buttons disabled while sending, the right body, a toast and a refetch', async () => {
    let release!: () => void
    patchAnswer = () => approved()
    server.use(
      http.patch(`/api/v1/admin/kyc/${SUBMISSION_ID}`, async ({ request }) => {
        patches.push(await request.json())
        await new Promise<void>((r) => (release = r))
        return patchAnswer()
      }),
    )
    const { user } = await renderPage(PATH)
    await user.click(await screen.findByRole('button', { name: en.admin.kyc.approve }))
    expect(dialog()).toHaveAccessibleName('Approve Jamal Uddin?')
    await user.click(within(dialog()).getByRole('button', { name: en.admin.kyc.approve }))
    await waitFor(() => expect(patches).toEqual([{ decision: 'APPROVE' }]))
    expect(within(dialog()).getByRole('button', { name: en.admin.kyc.approve })).toBeDisabled()
    expect(within(dialog()).getByRole('button', { name: en.common.cancel })).toBeDisabled()
    detail = (n) => kycDetail({ status: 'APPROVED', reviewedBy: { id: 'a', name: 'Demo Admin' }, reviewedAt: '2026-11-26T06:00:00.000Z' }, n)
    release()
    expect(await screen.findByText('Jamal Uddin is approved.')).toBeInTheDocument()
    await waitFor(() => expect(detailCalls).toBe(2))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await screen.findByText(en.admin.kyc.reviewedNote)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: en.admin.kyc.approve })).not.toBeInTheDocument()
  })

  it('reject is blocked under 5 characters; a quick reason fills it; the body has the reason; then a refetch', async () => {
    const { user } = await renderPage(PATH)
    await user.click(await screen.findByRole('button', { name: en.admin.kyc.reject }))
    expect(dialog()).toHaveAccessibleName('Reject Jamal Uddin?')
    const confirm = within(dialog()).getByRole('button', { name: en.admin.kyc.reject })
    expect(confirm).toBeDisabled()
    await user.type(within(dialog()).getByRole('textbox', { name: en.admin.reason.label }), 'Blur')
    expect(confirm).toBeDisabled()
    await user.click(within(dialog()).getByRole('button', { name: en.admin.kyc.quick.blurry }))
    expect(within(dialog()).getByRole('textbox', { name: en.admin.reason.label })).toHaveValue(en.admin.kyc.quick.blurryText)
    expect(confirm).toBeEnabled()
    await user.click(confirm)
    await waitFor(() => expect(patches).toEqual([{ decision: 'REJECT', reason: en.admin.kyc.quick.blurryText }]))
    await waitFor(() => expect(detailCalls).toBe(2))
  })

  it('while sending, focus sits on the dialog and Tab / Shift+Tab stay inside; after a 500 it is back on Confirm, still trapped', async () => {
    let release: (() => void) | undefined
    server.use(
      http.patch(`/api/v1/admin/kyc/${SUBMISSION_ID}`, async () => {
        await new Promise<void>((r) => (release = r))
        return HttpResponse.json(apiError('INTERNAL_ERROR'), { status: 500 })
      }),
    )
    const { user } = await renderPage(PATH)
    await user.click(await screen.findByRole('button', { name: en.admin.kyc.reject }))
    await user.click(within(dialog()).getByRole('button', { name: en.admin.kyc.quick.blurry }))
    const confirm = within(dialog()).getByRole('button', { name: en.admin.kyc.reject })
    await user.click(confirm)
    await waitFor(() => expect(release).toBeDefined())
    expect(confirm).toBeDisabled()
    expect(dialog()).toHaveFocus()
    const staysInside = async () => {
      for (const shift of [true, false, false, false, false, true, true, true, true, true]) {
        await user.tab({ shift })
        expect(dialog().contains(document.activeElement), `after ${shift ? 'Shift+Tab' : 'Tab'}`).toBe(true)
      }
    }
    await staysInside()

    release!()
    await waitFor(() => expect(confirm).toBeEnabled())
    expect(dialog()).toBeInTheDocument() // the reason is kept for another try
    expect(confirm).toHaveFocus()
    await staysInside()
  })

  it.each([
    ['approve', en.admin.kyc.approve, 'APPROVED'],
    ['reject', en.admin.kyc.reject, 'REJECTED'],
  ] as const)('after a successful %s, focus moves to the page heading (the buttons are gone)', async (_, label, status) => {
    const { user } = await renderPage(PATH)
    await user.click(await screen.findByRole('button', { name: label }))
    if (status === 'REJECTED') await user.click(within(dialog()).getByRole('button', { name: en.admin.kyc.quick.blurry }))
    detail = (n) => kycDetail({ status, reviewedBy: { id: 'a', name: 'Demo Admin' }, reviewedAt: '2026-11-26T06:00:00.000Z' }, n)
    await user.click(within(dialog()).getByRole('button', { name: label }))
    expect(await screen.findByText(en.admin.kyc.reviewedNote)).toBeInTheDocument()
    const heading = screen.getByRole('heading', { level: 1 })
    expect(heading).toHaveAttribute('tabindex', '-1')
    expect(heading).toHaveFocus()
  })

  it.each(['KYC_ALREADY_REVIEWED', 'KYC_NOT_LATEST', 'USER_STATUS_CHANGED'] as const)('409 %s → the translated toast and a refetch', async (code) => {
    patchAnswer = () => HttpResponse.json(apiError(code), { status: 409 })
    const { user } = await renderPage(PATH)
    await user.click(await screen.findByRole('button', { name: en.admin.kyc.approve }))
    await user.click(within(dialog()).getByRole('button', { name: en.admin.kyc.approve }))
    expect(await screen.findByText(en.errors[code])).toBeInTheDocument()
    await waitFor(() => expect(detailCalls).toBe(2))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('no Approve or Reject on a reviewed submission (who reviewed it shows instead)', async () => {
    detail = (n) =>
      kycDetail({ status: 'REJECTED', reason: 'Selfie mismatch', reviewedBy: { id: 'a', name: 'Demo Admin' }, reviewedAt: '2026-11-26T06:00:00.000Z' }, n)
    await renderPage(PATH)
    expect(await screen.findByText(en.admin.kyc.reviewedNote)).toBeInTheDocument()
    expect(screen.getByText(/Reviewed by Demo Admin/)).toBeInTheDocument()
    expect(screen.getByText(/Selfie mismatch/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: en.admin.kyc.approve })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: en.admin.kyc.reject })).not.toBeInTheDocument()
  })

  it('no Approve or Reject on a PENDING submission that is not the latest', async () => {
    detail = (n) => kycDetail({ isLatest: false }, n)
    await renderPage(PATH)
    expect(await screen.findByText(en.admin.kyc.notLatestNote)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: en.admin.kyc.approve })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: en.admin.kyc.reject })).not.toBeInTheDocument()
  })

  it('the detail (full NID, links) is gone from the cache after leaving the page, and never in storage', async () => {
    const { user, queryClient } = await renderPage(PATH)
    await screen.findByText('9000000006')
    const query = queryClient.getQueryCache().find({ queryKey: DETAIL_KEY })
    expect(query?.options).toMatchObject({ gcTime: 0, staleTime: 0 })
    await user.click(screen.getByRole('link', { name: en.admin.kyc.back }))
    await waitFor(() => expect(queryClient.getQueryCache().find({ queryKey: DETAIL_KEY })).toBeUndefined())
    const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })
    expect(stored).not.toContain('9000000006')
    expect(stored).not.toContain('sig=')
  })

  it('a window focus or a reconnect does not refetch the detail (each fetch is a KYC_VIEWED audit row)', async () => {
    await renderPage(PATH)
    await screen.findByText('9000000006')
    expect(detailCalls).toBe(1)
    act(() => {
      window.dispatchEvent(new Event('visibilitychange'))
      onlineManager.setOnline(false)
      onlineManager.setOnline(true)
    })
    // Give a refetch, if one started, time to land.
    await new Promise((r) => setTimeout(r, 50))
    expect(detailCalls).toBe(1)
  })

  it('every image shows whole: object-contain in a fixed 3:2 box on a neutral background, never clipped (tile and full size)', async () => {
    const { user } = await renderPage(PATH)
    const tile = await screen.findByRole('img', { name: en.admin.kyc.selfie })
    expect(tile).toHaveClass('aspect-3/2', 'w-full', 'object-contain')
    const opener = screen.getByRole('button', { name: `Open ${en.admin.kyc.selfie} full size` })
    expect(opener).toHaveClass('bg-surface-sunken', 'p-2')
    // A rounded box with overflow-hidden cuts the image's corners off.
    expect(opener).not.toHaveClass('overflow-hidden')
    await user.click(opener)
    const full = within(dialog()).getByRole('img', { name: en.admin.kyc.selfie })
    // Full size: a 3:4 box on a phone (a portrait selfie gets twice the room of 3:2), 3:2 from lg.
    expect(full).toHaveClass('aspect-3/4', 'lg:aspect-3/2', 'w-full', 'min-h-0', 'object-contain', 'bg-surface-sunken')
    expect(full).not.toHaveClass('object-cover')
  })

  it('an unknown submission → the translated error', async () => {
    server.use(http.get(`/api/v1/admin/kyc/${SUBMISSION_ID}`, () => HttpResponse.json(apiError('KYC_NOT_FOUND'), { status: 404 })))
    await renderPage(PATH)
    expect(await screen.findByText(en.errors.KYC_NOT_FOUND)).toBeInTheDocument()
  })
})
