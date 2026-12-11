import { act, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import bn from '../../i18n/bn.json'
import en from '../../i18n/en.json'
import { useLanguage } from '../../stores/language'
import { useSession } from '../../stores/session'
import { adminUser, floatReceipt, JAMAL_ID, NUSRAT_ID, rules, userDetail, userRow } from '../../test/admin'
import { renderPage, renderRoutes } from '../../test/render'
import { apiError, server } from '../../test/server'

type User = ReturnType<typeof renderRoutes>['user']

// design-ok: a UUID regex, not a CSS class
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const PIN = '48213'
// Two fake active agents.
const JAMAL = userRow()
const NUSRAT = userRow({ id: NUSRAT_ID, name: 'Nusrat Jahan', phone: '01800000007', shopName: 'Nusrat Telecom' })

interface Post {
  agentId: string
  key: string | null
  body: Record<string, unknown>
}
let posts: Post[]
let searches: unknown[]
/** What the next top-ups answer, in order; when empty, a receipt (201, or 200 replayed for a key seen before). */
let answers: Array<'network' | [number, unknown]>
let testNo = 0

beforeEach(() => {
  // As in TransferFlow.test: a POST a failed earlier test left in flight carries that test's token and is ignored.
  const myPosts: Post[] = (posts = [])
  const mySearches: unknown[] = (searches = [])
  const myToken = `t${++testNo}`
  answers = []
  useSession.getState().signIn({ user: adminUser(), accessToken: myToken })
  server.use(
    http.post('/api/v1/admin/users/search', async ({ request }) => {
      mySearches.push(await request.json())
      return HttpResponse.json({ success: true, data: { items: [JAMAL, NUSRAT], nextCursor: null } })
    }),
    http.get('/api/v1/admin/users/:id', ({ params }) => {
      const who = params.id === NUSRAT_ID ? NUSRAT : JAMAL
      return HttpResponse.json({ success: true, data: userDetail({ ...who, balance: params.id === NUSRAT_ID ? '100000' : '250000' }) })
    }),
    http.get('/api/v1/admin/rules', () => HttpResponse.json({ success: true, data: rules() })),
    http.post('/api/v1/admin/agents/:id/float', async ({ request, params }) => {
      if (request.headers.get('Authorization') !== `Bearer ${myToken}`) return HttpResponse.error()
      const key = request.headers.get('Idempotency-Key')
      const body = (await request.json()) as Record<string, unknown>
      myPosts.push({ agentId: String(params.id), key, body })
      const answer = answers.shift()
      if (answer === 'network') return HttpResponse.error()
      if (answer) return HttpResponse.json(answer[1] as object, { status: answer[0] })
      const replayed = myPosts.filter((p) => p.key === key).length > 1
      return HttpResponse.json({ success: true, data: { receipt: floatReceipt(body.amount as string), replayed } }, { status: replayed ? 200 : 201 })
    }),
  )
})

afterEach(() => {
  useLanguage.getState().setLang('en')
})

const amountField = (dict = en) => screen.getByLabelText(dict.admin.float.amount)
const confirmName = (amount = '৳5,000.00', dict = en) => dict.admin.float.confirm.replace('{{amount}}', amount)
const dialog = () => screen.getByRole('dialog')

async function pickAgent(user: User, name = 'Jamal Uddin', dict = en) {
  await user.type(await screen.findByRole('combobox', { name: dict.admin.float.agent }), 'Demo')
  await user.click(await screen.findByRole('option', { name: new RegExp(name) }))
}

/** Pick Jamal, type the amount, wait for his balance, press Top up. */
async function openDialog(user: User, amount = '5000') {
  await pickAgent(user)
  await screen.findByText('৳2,500.00')
  await user.type(amountField(), amount)
  await user.click(screen.getByRole('button', { name: en.admin.float.submit }))
  return dialog()
}

async function confirmWithPin(user: User, label = confirmName()) {
  await user.type(within(dialog()).getByLabelText(en.admin.float.pin), PIN)
  await user.click(within(dialog()).getByRole('button', { name: label }))
}

describe('Float top-up', () => {
  it('the picker searches ACTIVE AGENTs only; the picked agent shows with the current balance; the max shows under the amount', async () => {
    const { user } = await renderPage('/admin/float')
    expect(await screen.findByText(en.admin.float.max.replace('{{max}}', '৳10,00,000.00'))).toBeInTheDocument()
    await pickAgent(user)
    expect(searches.at(-1)).toEqual({ q: 'Demo', role: 'AGENT', status: 'ACTIVE' })
    const balance = await screen.findByRole('group', { name: en.admin.float.balance })
    expect(within(balance).getByText('৳2,500.00')).toHaveClass('font-amount')
  })

  it('Top up waits for an agent and a valid amount', async () => {
    const { user } = await renderPage('/admin/float')
    const submit = await screen.findByRole('button', { name: en.admin.float.submit })
    expect(submit).toBeDisabled()
    await pickAgent(user)
    expect(submit).toBeDisabled()
    await user.type(amountField(), '0')
    expect(submit).toBeDisabled()
    await user.clear(amountField())
    await user.type(amountField(), '12.345') // the 3rd decimal is refused
    expect(amountField()).toHaveValue('12.34')
    expect(submit).toBeEnabled()
  })

  it('the dialog names the agent and the amount, and asks for the admin PIN', async () => {
    const { user } = await renderPage('/admin/float')
    const d = await openDialog(user)
    expect(within(d).getByRole('heading', { name: en.admin.float.confirmTitle.replace('{{name}}', 'Jamal Uddin') })).toBeInTheDocument()
    expect(within(d).getByText(en.admin.float.confirmMessage.replace('{{amount}}', '৳5,000.00').replace('{{name}}', 'Jamal Uddin'))).toBeInTheDocument()
    expect(within(d).getByLabelText(en.admin.float.pin)).toBeInTheDocument()
    expect(within(d).getByRole('button', { name: confirmName() })).toBeDisabled() // until 5 digits
  })

  it('the POST: the agent in the path, the Idempotency-Key header, amount in poisha, the PIN and note in the body; then the receipt', async () => {
    const { user } = await renderPage('/admin/float')
    await pickAgent(user)
    await screen.findByText('৳2,500.00')
    await user.type(amountField(), '5000.5')
    await user.type(screen.getByLabelText(en.admin.float.note), 'Weekly float')
    await user.click(screen.getByRole('button', { name: en.admin.float.submit }))
    await confirmWithPin(user, confirmName('৳5,000.50'))
    const receipt = await screen.findByRole('region', { name: en.admin.float.done })
    expect(posts).toHaveLength(1)
    expect(posts[0].agentId).toBe(JAMAL_ID)
    expect(posts[0].key).toMatch(UUID)
    expect(posts[0].body).toEqual({ amount: '500050', pin: PIN, note: 'Weekly float' })
    expect(within(receipt).getByText('PP9F3T7WQB')).toBeInTheDocument()
    expect(within(receipt).getByText('৳7,500.00')).toBeInTheDocument() // the agent's new balance
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('no note → no note in the body', async () => {
    const { user } = await renderPage('/admin/float')
    await openDialog(user)
    await confirmWithPin(user)
    await screen.findByRole('region', { name: en.admin.float.done })
    expect(posts[0].body).toEqual({ amount: '500000', pin: PIN })
  })

  it('a network error, then Try again, then Cancel and Top up again → the SAME key every time (a replay, never a 2nd top-up)', async () => {
    answers = ['network', 'network']
    const { user } = await renderPage('/admin/float')
    await openDialog(user)
    await confirmWithPin(user)
    expect(await within(dialog()).findByText(en.errors.NETWORK_ERROR)).toBeInTheDocument()
    await confirmWithPin(user, en.admin.float.retry)
    await waitFor(() => expect(posts).toHaveLength(2))
    await within(dialog()).findByText(en.errors.NETWORK_ERROR)
    await user.click(within(dialog()).getByRole('button', { name: en.common.cancel }))
    await user.click(screen.getByRole('button', { name: en.admin.float.submit }))
    await confirmWithPin(user)
    await screen.findByRole('region', { name: en.admin.float.done })
    expect(posts).toHaveLength(3)
    expect(new Set(posts.map((p) => p.key)).size).toBe(1)
  })

  it('a different amount → a NEW key', async () => {
    answers = ['network']
    const { user } = await renderPage('/admin/float')
    await openDialog(user)
    await confirmWithPin(user)
    await within(dialog()).findByText(en.errors.NETWORK_ERROR)
    await user.click(within(dialog()).getByRole('button', { name: en.common.cancel }))
    await user.clear(amountField())
    await user.type(amountField(), '6000')
    await user.click(screen.getByRole('button', { name: en.admin.float.submit }))
    await confirmWithPin(user, confirmName('৳6,000.00'))
    await screen.findByRole('region', { name: en.admin.float.done })
    expect(posts.map((p) => p.body.amount)).toEqual(['500000', '600000'])
    expect(posts[1].key).toMatch(UUID)
    expect(posts[1].key).not.toBe(posts[0].key)
  })

  it('a different agent → a NEW key', async () => {
    answers = ['network']
    const { user } = await renderPage('/admin/float')
    await openDialog(user)
    await confirmWithPin(user)
    await within(dialog()).findByText(en.errors.NETWORK_ERROR)
    await user.click(within(dialog()).getByRole('button', { name: en.common.cancel }))
    await user.click(screen.getByRole('button', { name: en.admin.audit.clearUser.replace('{{name}}', 'Jamal Uddin') }))
    await pickAgent(user, 'Nusrat Jahan')
    await screen.findByText('৳1,000.00')
    await user.click(screen.getByRole('button', { name: en.admin.float.submit }))
    expect(within(dialog()).getByRole('heading', { name: en.admin.float.confirmTitle.replace('{{name}}', 'Nusrat Jahan') })).toBeInTheDocument()
    await confirmWithPin(user)
    await screen.findByRole('region', { name: en.admin.float.done })
    expect(posts.map((p) => p.agentId)).toEqual([JAMAL_ID, NUSRAT_ID])
    expect(posts[1].key).not.toBe(posts[0].key)
  })

  it('after a top-up, "Another top-up" starts fresh: the same agent and amount get a NEW key', async () => {
    const { user } = await renderPage('/admin/float')
    await openDialog(user)
    await confirmWithPin(user)
    await user.click(await screen.findByRole('button', { name: en.admin.float.another }))
    await openDialog(user)
    await confirmWithPin(user)
    await screen.findByRole('region', { name: en.admin.float.done })
    expect(posts).toHaveLength(2)
    expect(posts[1].key).not.toBe(posts[0].key)
  })

  it('INVALID_PIN → attempts left under the PIN, the PIN cleared, the dialog open; the next try sends the SAME key', async () => {
    answers = [[403, apiError('INVALID_PIN', { attemptsLeft: 2 })]]
    const { user } = await renderPage('/admin/float')
    await openDialog(user)
    await confirmWithPin(user)
    expect(await within(dialog()).findByText('Wrong PIN. 2 attempts left before your account locks.')).toBeInTheDocument()
    expect(within(dialog()).getByLabelText(en.admin.float.pin)).toHaveValue('')
    await confirmWithPin(user)
    await screen.findByRole('region', { name: en.admin.float.done })
    expect(posts).toHaveLength(2)
    expect(posts[1].key).toBe(posts[0].key)
  })

  it('ACCOUNT_LOCKED → as in the money flows: a toast, and out to the admin home', async () => {
    answers = [[423, apiError('ACCOUNT_LOCKED')]]
    const { user, router } = await renderPage('/admin/float')
    await openDialog(user)
    await confirmWithPin(user)
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin'))
    expect(await screen.findByText(en.errors.ACCOUNT_LOCKED)).toBeInTheDocument()
  })

  it.each([
    ['AMOUNT_ABOVE_MAXIMUM', 422, { max: '100000000' }],
    ['NOT_AN_AGENT', 422, undefined],
    ['USER_STATUS_CHANGED', 409, { status: 'FROZEN' }],
  ] as const)('%s → its translated message in the dialog', async (code, status, details) => {
    answers = [[status, apiError(code, details)]]
    const { user } = await renderPage('/admin/float')
    await openDialog(user)
    await confirmWithPin(user)
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent(en.errors[code])
  })

  it('while the POST is pending: nothing can be edited, the dialog cannot close, Back and closing the tab are blocked', async () => {
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    server.use(
      http.post('/api/v1/admin/agents/:id/float', async () => {
        await held
        return HttpResponse.json(apiError('INVALID_PIN', { attemptsLeft: 2 }), { status: 403 })
      }),
    )
    const unloadGuarded = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    const { user, router } = await renderPage('/admin/float', ['/admin'])
    await openDialog(user)
    expect(unloadGuarded()).toBe(false)
    await confirmWithPin(user)
    const d = dialog()
    await waitFor(() => expect(within(d).getByLabelText(en.admin.float.pin)).toBeDisabled())
    expect(within(d).getByRole('button', { name: en.common.cancel })).toBeDisabled()
    expect(amountField()).toBeDisabled()
    expect(screen.getByLabelText(en.admin.float.note)).toBeDisabled()
    expect(unloadGuarded()).toBe(true)
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    await act(async () => void (await router.navigate(-1)))
    expect(router.state.location.pathname).toBe('/admin/float')

    release()
    await within(dialog()).findByText('Wrong PIN. 2 attempts left before your account locks.')
    expect(router.state.location.pathname).toBe('/admin/float') // dropped, not queued
    expect(unloadGuarded()).toBe(false)
    await act(async () => void (await router.navigate(-1)))
    expect(router.state.location.pathname).toBe('/admin')
  })

  it('the PIN is never kept in the mutation cache (after INVALID_PIN, and after a success)', async () => {
    answers = [[403, apiError('INVALID_PIN', { attemptsLeft: 2 })]]
    const { user, queryClient } = await renderPage('/admin/float')
    const withPin = () =>
      queryClient
        .getMutationCache()
        .getAll()
        .filter((m) => m.state.variables !== undefined || JSON.stringify([m.state, m.options]).includes(PIN))
    await openDialog(user)
    await confirmWithPin(user)
    await within(dialog()).findByText('Wrong PIN. 2 attempts left before your account locks.')
    expect(withPin()).toEqual([])
    await confirmWithPin(user)
    await screen.findByRole('region', { name: en.admin.float.done })
    expect(posts[1].body.pin).toBe(PIN) // it did go in the request
    expect(withPin()).toEqual([])
    expect(JSON.stringify(queryClient.getQueryCache().getAll().map((q) => q.state))).not.toContain(PIN)
  })

  it('in bn: the labels, the dialog and the receipt with Bangla digits', async () => {
    useLanguage.getState().setLang('bn')
    const { user } = await renderPage('/admin/float')
    expect(await screen.findByText(bn.admin.float.max.replace('{{max}}', '৳১০,০০,০০০.০০'))).toBeInTheDocument()
    await pickAgent(user, 'Jamal Uddin', bn)
    await screen.findByText('৳২,৫০০.০০')
    await user.type(amountField(bn), '৫০০০')
    await user.click(screen.getByRole('button', { name: bn.admin.float.submit }))
    expect(within(dialog()).getByText(bn.admin.float.confirmMessage.replace('{{amount}}', '৳৫,০০০.০০').replace('{{name}}', 'Jamal Uddin'))).toBeInTheDocument()
    await user.type(within(dialog()).getByLabelText(bn.admin.float.pin), PIN)
    await user.click(within(dialog()).getByRole('button', { name: confirmName('৳৫,০০০.০০', bn) }))
    const receipt = await screen.findByRole('region', { name: bn.admin.float.done })
    expect(within(receipt).getByText('৳৭,৫০০.০০')).toBeInTheDocument()
    expect(posts[0].body.amount).toBe('500000')
  })
})
