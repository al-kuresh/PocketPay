import { act, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Rules } from '../../api/admin'
import bn from '../../i18n/bn.json'
import en from '../../i18n/en.json'
import { useLanguage } from '../../stores/language'
import { useSession } from '../../stores/session'
import { adminUser, rules } from '../../test/admin'
import { renderPage, renderRoutes } from '../../test/render'
import { apiError, server } from '../../test/server'

type User = ReturnType<typeof renderRoutes>['user']
interface Put {
  path: string
  body: { before: Record<string, unknown>; after: Record<string, unknown>; reason: string }
}

let puts: Put[]
let current: Rules
/** What the next PUT answers; when empty, 200 { changed: true, current: after } and the GET serves `after` from then on. */
let answers: Array<[number, unknown]>

beforeEach(() => {
  puts = []
  answers = []
  current = rules()
  useSession.getState().signIn({ user: adminUser(), accessToken: 't' })
  server.use(
    http.get('/api/v1/admin/rules', () => HttpResponse.json({ success: true, data: current })),
    http.put('/api/v1/admin/rules/*', async ({ request }) => {
      const path = new URL(request.url).pathname.replace('/api/v1/admin/rules/', '')
      const body = (await request.json()) as Put['body']
      puts.push({ path, body })
      const answer = answers.shift()
      if (answer) return HttpResponse.json(answer[1] as object, { status: answer[0] })
      return HttpResponse.json({ success: true, data: { changed: true, current: body.after } })
    }),
  )
})

afterEach(() => {
  useLanguage.getState().setLang('en')
})

const REASON = 'Matching the new tariff sheet'
const feesName = (dict = en, flow: keyof typeof en.flows = 'SEND_MONEY') => dict.admin.rules.feesOf.replace('{{flow}}', dict.flows[flow].title)
const limitsName = (dict = en, flow: keyof typeof en.flows = 'SEND_MONEY') => dict.admin.rules.limitsOf.replace('{{flow}}', dict.flows[flow].title)
const form = (name: string) => screen.findByRole('form', { name })
const field = (f: HTMLElement, label: string) => within(f).getByLabelText(label)

async function setField(user: User, f: HTMLElement, label: string, value: string) {
  await user.clear(field(f, label))
  if (value) await user.type(field(f, label), value)
}

/** Save → the dialog; type the reason and confirm. */
async function saveWithReason(user: User, f: HTMLElement, dict = en) {
  await user.click(within(f).getByRole('button', { name: dict.admin.rules.save }))
  const d = screen.getByRole('dialog')
  await user.type(within(d).getByLabelText(dict.admin.reason.label), REASON)
  await user.click(within(d).getByRole('button', { name: dict.admin.rules.confirm }))
}

describe('Fees & limits', () => {
  it('one card per flow (fees and limits), plus the balance settings; values in taka and percent, empty = no limit', async () => {
    await renderPage('/admin/rules')
    for (const flow of ['SEND_MONEY', 'CASH_IN', 'CASH_OUT', 'PAYMENT'] as const) {
      const card = await screen.findByRole('region', { name: en.flows[flow].title })
      expect(within(card).getByRole('form', { name: feesName(en, flow) })).toBeInTheDocument()
      expect(within(card).getByRole('form', { name: limitsName(en, flow) })).toBeInTheDocument()
    }
    const fees = await form(feesName())
    expect(field(fees, en.admin.rules.fields.flatFee)).toHaveValue('5')
    expect(field(fees, en.admin.rules.fields.minAmountForFee)).toHaveValue('101')
    expect(within(fees).queryByLabelText(en.admin.rules.fields.agentCommissionBp)).not.toBeInTheDocument() // Cash Out only
    const cashOut = await form(feesName(en, 'CASH_OUT'))
    expect(field(cashOut, en.admin.rules.fields.percentBp)).toHaveValue('1.85')
    expect(field(cashOut, en.admin.rules.fields.agentCommissionBp)).toHaveValue('1')
    const limits = await form(limitsName())
    expect(field(limits, en.admin.rules.fields.maxPerTxn)).toHaveValue('25000')
    expect(field(limits, en.admin.rules.fields.maxCountDay)).toHaveValue('50')
    expect(field(limits, en.admin.rules.fields.maxCountMonth)).toHaveValue('') // null: no limit
    expect(field(await form(en.admin.rules.capName), en.admin.rules.fields.customerMaxBalance)).toHaveValue('300000')
    expect(field(await form(en.admin.rules.floatMaxName), en.admin.rules.fields.floatTopupMax)).toHaveValue('1000000')
  })

  it('Save lists each change as before → after, and needs a reason (5–200, with a counter)', async () => {
    const { user } = await renderPage('/admin/rules')
    const fees = await form(feesName())
    await setField(user, fees, en.admin.rules.fields.flatFee, '10')
    await setField(user, fees, en.admin.rules.fields.minAmountForFee, '200')
    await user.click(within(fees).getByRole('button', { name: en.admin.rules.save }))
    const d = screen.getByRole('dialog', { name: en.admin.rules.confirmTitle.replace('{{name}}', feesName()) })
    const changes = within(d).getAllByRole('listitem')
    expect(changes).toHaveLength(2)
    expect(within(changes[0]).getByText(en.admin.rules.fields.flatFee)).toBeInTheDocument()
    expect(within(changes[0]).getByText('৳5.00 → ৳10.00')).toBeInTheDocument()
    expect(within(changes[1]).getByText('৳101.00 → ৳200.00')).toBeInTheDocument()
    const confirm = within(d).getByRole('button', { name: en.admin.rules.confirm })
    expect(confirm).toBeDisabled()
    await user.type(within(d).getByLabelText(en.admin.reason.label), 'abcd')
    expect(confirm).toBeDisabled()
    expect(within(d).getByText(en.admin.reason.count.replace('{{n}}', '4'))).toBeInTheDocument()
    await user.type(within(d).getByLabelText(en.admin.reason.label), 'e')
    expect(confirm).toBeEnabled()
    expect(puts).toHaveLength(0)
  })

  it('the PUT body: `before` exactly as loaded, `after`, and the reason; then a toast and the dialog closes', async () => {
    const { user } = await renderPage('/admin/rules')
    const fees = await form(feesName())
    await setField(user, fees, en.admin.rules.fields.flatFee, '10')
    await saveWithReason(user, fees)
    expect(await screen.findByText(en.admin.rules.saved)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(puts).toEqual([
      {
        path: 'fees/SEND_MONEY',
        body: {
          before: { flatFee: '500', percentBp: 0, agentCommissionBp: 0, minAmountForFee: '10100' },
          after: { flatFee: '1000', percentBp: 0, agentCommissionBp: 0, minAmountForFee: '10100' },
          reason: REASON,
        },
      },
    ])
  })

  it('a limit emptied → null (no limit); the dialog says "No limit"', async () => {
    const { user } = await renderPage('/admin/rules')
    const limits = await form(limitsName())
    await setField(user, limits, en.admin.rules.fields.maxPerTxn, '')
    await setField(user, limits, en.admin.rules.fields.maxCountMonth, '1000')
    await user.click(within(limits).getByRole('button', { name: en.admin.rules.save }))
    const d = screen.getByRole('dialog')
    expect(within(d).getByText(`৳25,000.00 → ${en.admin.rules.noLimit}`)).toBeInTheDocument()
    expect(within(d).getByText(`${en.admin.rules.noLimit} → 1,000`)).toBeInTheDocument()
    await user.type(within(d).getByLabelText(en.admin.reason.label), REASON)
    await user.click(within(d).getByRole('button', { name: en.admin.rules.confirm }))
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0].path).toBe('limits/SEND_MONEY')
    expect(puts[0].body.before).toEqual({ minAmount: '1000', maxPerTxn: '2500000', maxCountDay: 50, maxCountMonth: null, maxAmountDay: '5000000', maxAmountMonth: '20000000' })
    expect(puts[0].body.after).toEqual({ minAmount: '1000', maxPerTxn: null, maxCountDay: 50, maxCountMonth: 1000, maxAmountDay: '5000000', maxAmountMonth: '20000000' })
  })

  it('taka → poisha and percent → basis points with no float maths (0.29, 1.15, 12,34,567.89)', async () => {
    const { user } = await renderPage('/admin/rules')
    const cashOut = await form(feesName(en, 'CASH_OUT'))
    await setField(user, cashOut, en.admin.rules.fields.percentBp, '1.15') // 1.15 * 100 = 114.99999999999999 in floats
    await setField(user, cashOut, en.admin.rules.fields.agentCommissionBp, '0.29') // 0.29 * 100 = 28.999999999999996
    await saveWithReason(user, cashOut)
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0].body.after).toMatchObject({ percentBp: 115, agentCommissionBp: 29 })
    const limits = await form(limitsName(en, 'CASH_OUT'))
    await setField(user, limits, en.admin.rules.fields.maxAmountMonth, '12,34,567.89')
    await setField(user, limits, en.admin.rules.fields.minAmount, '0.29')
    await saveWithReason(user, limits)
    await waitFor(() => expect(puts).toHaveLength(2))
    expect(puts[1].body.after).toMatchObject({ maxAmountMonth: '123456789', minAmount: '29' })
  })

  it('a value that is not money, a 3rd decimal, a fractional count or a required field left empty → marked on the field, no dialog', async () => {
    const { user } = await renderPage('/admin/rules')
    const fees = await form(feesName())
    await setField(user, fees, en.admin.rules.fields.flatFee, '5.005')
    await setField(user, fees, en.admin.rules.fields.minAmountForFee, '')
    await user.click(within(fees).getByRole('button', { name: en.admin.rules.save }))
    expect(field(fees, en.admin.rules.fields.flatFee)).toHaveAttribute('aria-invalid', 'true')
    expect(field(fees, en.admin.rules.fields.flatFee)).toHaveAccessibleDescription(en.admin.rules.errors.money)
    expect(field(fees, en.admin.rules.fields.minAmountForFee)).toHaveAccessibleDescription(en.admin.rules.errors.required)
    const limits = await form(limitsName())
    await setField(user, limits, en.admin.rules.fields.maxCountDay, '2.5')
    await user.click(within(limits).getByRole('button', { name: en.admin.rules.save }))
    expect(field(limits, en.admin.rules.fields.maxCountDay)).toHaveAccessibleDescription(en.admin.rules.errors.count)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(puts).toHaveLength(0)
  })

  it('an unchanged Save → "No changes", no dialog, no request', async () => {
    const { user } = await renderPage('/admin/rules')
    const fees = await form(feesName())
    await setField(user, fees, en.admin.rules.fields.flatFee, '5.00') // the same ৳5
    await user.click(within(fees).getByRole('button', { name: en.admin.rules.save }))
    expect(within(fees).getByRole('status')).toHaveTextContent(en.admin.rules.noChanges)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(puts).toHaveLength(0)
  })

  it('409 RULE_CHANGED → a toast; the card reloads the current values and keeps what the admin typed visible beside them; the next Save starts from the new values', async () => {
    const { user } = await renderPage('/admin/rules')
    const fees = await form(feesName())
    await setField(user, fees, en.admin.rules.fields.flatFee, '10')
    // Someone else set it to ৳7 meanwhile.
    const theirs = { flatFee: '700', percentBp: 0, agentCommissionBp: 0, minAmountForFee: '10100' }
    answers = [[409, apiError('RULE_CHANGED', { current: theirs })]]
    current = { ...current, fees: current.fees.map((f) => (f.type === 'SEND_MONEY' ? { type: 'SEND_MONEY', ...theirs } : f)) }
    await saveWithReason(user, fees)
    expect(await screen.findByText(en.errors.RULE_CHANGED)).toBeInTheDocument()
    const reloaded = await form(feesName())
    await waitFor(() => expect(field(reloaded, en.admin.rules.fields.flatFee)).toHaveValue('7'))
    expect(within(reloaded).getByText(en.admin.rules.youTyped.replace('{{value}}', '10'))).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await setField(user, reloaded, en.admin.rules.fields.flatFee, '10')
    await saveWithReason(user, reloaded)
    await waitFor(() => expect(puts).toHaveLength(2))
    expect(puts[1].body.before).toEqual(theirs)
    expect(puts[1].body.after).toMatchObject({ flatFee: '1000' })
  })

  it('any other failure (429) → its message in the dialog, which stays open with the reason; nothing saved', async () => {
    answers = [[429, apiError('RATE_LIMITED')]]
    const { user } = await renderPage('/admin/rules')
    const fees = await form(feesName())
    await setField(user, fees, en.admin.rules.fields.flatFee, '10')
    await saveWithReason(user, fees)
    const d = screen.getByRole('dialog')
    expect(await within(d).findByRole('alert')).toHaveTextContent(en.errors.RATE_LIMITED)
    expect(within(d).getByLabelText(en.admin.reason.label)).toHaveValue(REASON)
    expect(screen.queryByText(en.admin.rules.saved)).not.toBeInTheDocument()
    expect(field(fees, en.admin.rules.fields.flatFee)).toHaveValue('10')
  })

  it('a 400 from the server marks the field it names, translated', async () => {
    answers = [[400, apiError('VALIDATION_ERROR', [{ path: 'after.flatFee', code: 'FLAT_AND_PERCENT', message: 'x' }])]]
    const { user } = await renderPage('/admin/rules')
    const fees = await form(feesName())
    await setField(user, fees, en.admin.rules.fields.percentBp, '1')
    await saveWithReason(user, fees)
    await waitFor(() => expect(field(fees, en.admin.rules.fields.flatFee)).toHaveAttribute('aria-invalid', 'true'))
    expect(field(fees, en.admin.rules.fields.flatFee)).toHaveAccessibleDescription(en.admin.rules.errors.flatOrPercent)
    expect(field(fees, en.admin.rules.fields.percentBp)).not.toHaveAttribute('aria-invalid')
    expect(field(fees, en.admin.rules.fields.percentBp)).toHaveValue('1') // what was typed stays
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('a field error follows a language switch (it is kept as a key, not as text)', async () => {
    answers = [[400, apiError('VALIDATION_ERROR', [{ path: 'after.flatFee', code: 'FLAT_AND_PERCENT', message: 'x' }])]]
    const { user } = await renderPage('/admin/rules')
    const fees = await form(feesName())
    await setField(user, fees, en.admin.rules.fields.percentBp, '1')
    await saveWithReason(user, fees)
    await waitFor(() => expect(field(fees, en.admin.rules.fields.flatFee)).toHaveAccessibleDescription(en.admin.rules.errors.flatOrPercent))

    act(() => useLanguage.getState().setLang('bn'))
    const bnFees = await form(feesName(bn as typeof en))
    expect(field(bnFees, bn.admin.rules.fields.flatFee)).toHaveAccessibleDescription(bn.admin.rules.errors.flatOrPercent)
  })

  describe('each validation code shows its own text, whatever the message says', () => {
    type Dict = typeof en
    type Errors = Dict['admin']['rules']['errors']
    // [code, the form, the field it names, the text it should show]
    const cases: Array<[string, (d: Dict) => string, string, (e: Errors, d: Dict) => string, object?]> = [
      ['NOT_POISHA', (d) => feesName(d), 'flatFee', (e) => e.money],
      ['PERCENT_OUT_OF_RANGE', (d) => feesName(d), 'percentBp', (e) => e.percent],
      ['COUNT_OUT_OF_RANGE', (d) => limitsName(d), 'maxCountDay', (e) => e.count],
      ['COMMISSION_NOT_CASH_OUT', (d) => feesName(d, 'CASH_OUT'), 'agentCommissionBp', (e) => e.commissionOnlyCashOut],
      ['COMMISSION_ABOVE_FEE', (d) => feesName(d, 'CASH_OUT'), 'agentCommissionBp', (e) => e.commissionAboveFee],
      ['FLAT_AND_PERCENT', (d) => feesName(d), 'flatFee', (e) => e.flatOrPercent],
      [
        'ABOVE_HIGHER_LIMIT',
        (d) => limitsName(d),
        'maxAmountDay',
        (e, d) => e.notMoreThan.replace('{{field}}', d.admin.rules.fields.maxAmountMonth),
        { than: 'maxAmountMonth' },
      ],
      ['NOT_POSITIVE', (d) => d.admin.rules.capName, 'customerMaxBalance', (e) => e.aboveZero],
    ]
    const dicts: Array<['en' | 'bn', Dict]> = [['en', en], ['bn', bn as Dict]]

    for (const [lang, dict] of dicts) {
      it.each(cases)(`${lang}: %s`, async (code, formName, name, text, extra) => {
        useLanguage.getState().setLang(lang)
        // A reworded server message must change nothing: only the code is read.
        answers = [[400, apiError('VALIDATION_ERROR', [{ path: `after.${name}`, code, message: 'Reworded by someone', ...extra }])]]
        const { user } = await renderPage('/admin/rules')
        const f = await form(formName(dict))
        const input = field(f, dict.admin.rules.fields[name as keyof Dict['admin']['rules']['fields']])
        await user.type(input, '1') // any change, so Save opens the dialog
        await saveWithReason(user, f, dict)
        await waitFor(() => expect(input).toHaveAccessibleDescription(text(dict.admin.rules.errors, dict)))
      })
    }

    it('an unknown code, or the old English message with no code → the generic text', async () => {
      answers = [
        [400, apiError('VALIDATION_ERROR', [{ path: 'after.flatFee', code: 'SOMETHING_NEW', message: 'Set a flat fee or a percent, not both' }])],
      ]
      const { user } = await renderPage('/admin/rules')
      const fees = await form(feesName())
      await setField(user, fees, en.admin.rules.fields.flatFee, '6')
      await saveWithReason(user, fees)
      await waitFor(() => expect(field(fees, en.admin.rules.fields.flatFee)).toHaveAccessibleDescription(en.admin.rules.errors.invalid))

      answers = [[400, apiError('VALIDATION_ERROR', [{ path: 'after.maxAmountDay', message: 'Must not be more than maxAmountMonth' }])]]
      const limits = await form(limitsName())
      await setField(user, limits, en.admin.rules.fields.maxAmountDay, '300000')
      await saveWithReason(user, limits)
      await waitFor(() =>
        expect(field(limits, en.admin.rules.fields.maxAmountDay)).toHaveAccessibleDescription(en.admin.rules.errors.invalid),
      )
    })
  })

  it('the float top-up maximum: its own PUT with { floatTopupMax } before and after', async () => {
    const { user } = await renderPage('/admin/rules')
    const f = await form(en.admin.rules.floatMaxName)
    await setField(user, f, en.admin.rules.fields.floatTopupMax, '500000')
    await saveWithReason(user, f)
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0]).toEqual({
      path: 'settings/float-topup-max',
      body: { before: { floatTopupMax: '100000000' }, after: { floatTopupMax: '50000000' }, reason: REASON },
    })
  })

  it('the customer balance cap: its own PUT', async () => {
    const { user } = await renderPage('/admin/rules')
    const f = await form(en.admin.rules.capName)
    await setField(user, f, en.admin.rules.fields.customerMaxBalance, '400000')
    await saveWithReason(user, f)
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0].path).toBe('settings/customer-max-balance')
    expect(puts[0].body.after).toEqual({ customerMaxBalance: '40000000' })
  })

  it('in bn: Bangla labels, Bangla digits typed are read, the diff in Bangla digits', async () => {
    useLanguage.getState().setLang('bn')
    const { user } = await renderPage('/admin/rules')
    const fees = await form(feesName(bn))
    await setField(user, fees, bn.admin.rules.fields.flatFee, '১০')
    await user.click(within(fees).getByRole('button', { name: bn.admin.rules.save }))
    const d = screen.getByRole('dialog')
    expect(within(d).getByText('৳৫.০০ → ৳১০.০০')).toBeInTheDocument()
    await user.type(within(d).getByLabelText(bn.admin.reason.label), REASON)
    await user.click(within(d).getByRole('button', { name: bn.admin.rules.confirm }))
    await waitFor(() => expect(puts).toHaveLength(1))
    expect(puts[0].body.after).toMatchObject({ flatFee: '1000' })
    const limits = await form(limitsName(bn))
    expect(within(limits).getAllByText(bn.admin.rules.noLimitHint).length).toBeGreaterThan(0)
  })
})
