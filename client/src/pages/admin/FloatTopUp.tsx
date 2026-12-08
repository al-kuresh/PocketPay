import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useBlocker, useNavigate } from 'react-router'
import { getRules, getUser, topUpFloat } from '../../api/admin'
import { ApiError } from '../../api/client'
import type { Receipt } from '../../api/types'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Input } from '../../components/ui/Input'
import { PinInput, type PinInputHandle } from '../../components/ui/PinInput'
import { useToast } from '../../components/ui/toast-context'
import { errorMessage } from '../../i18n/errors'
import { editAmount, formatTaka, takaToPoisha } from '../../lib/money'
import { uuidV4 } from '../../lib/uuid'
import { useLanguage } from '../../stores/language'
import { Field, Section } from './shared'
import { UserPicker, type PickedUser } from './UserPicker'

const PIN_LENGTH = 5
const MUTATION_KEY = ['floatTopUp']

/**
 * New e-money to an ACTIVE agent (POST /admin/agents/:id/float), confirmed in a dialog with the admin's own PIN.
 * The key, the PIN and the leave-guard work as in TransferFlow.
 */
export function FloatTopUp() {
  const { t } = useTranslation()
  const lang = useLanguage((s) => s.lang)
  const navigate = useNavigate()
  const toast = useToast()
  const queryClient = useQueryClient()
  const balanceId = useId()
  const [agent, setAgent] = useState<PickedUser | null>(null)
  const [amountText, setAmountText] = useState('')
  const [note, setNote] = useState('')
  const [open, setOpen] = useState(false)
  const [receipt, setReceipt] = useState<Receipt | null>(null)
  const [failure, setFailure] = useState<{ message: string; code: string } | null>(null)
  // One key per top-up: made when the dialog first opens, kept (a retry, Cancel and Top up again) while the agent
  // and amount stay the same. A lost response followed by the same top-up must replay, never issue twice.
  const [key, setKey] = useState<{ value: string; agentId: string; amount: string } | null>(null)
  const pinInput = useRef<PinInputHandle>(null)
  const pin = useRef('') // a ref, not state: the PIN is never rendered
  const [pinLength, setPinLength] = useState(0)
  const poisha = takaToPoisha(amountText)

  const rules = useQuery({ queryKey: ['admin', 'rules'], queryFn: getRules })
  const detail = useQuery({ queryKey: ['admin', 'users', 'detail', agent?.id], queryFn: () => getUser(agent?.id ?? ''), enabled: agent !== null })
  const balance = detail.data?.balance

  // The PIN of the top-up in flight. Never the mutation's variables: the MutationCache keeps those.
  const submitted = useRef('')
  const send = useMutation({
    mutationKey: MUTATION_KEY, // Back and leaving the page are blocked while this is pending
    mutationFn: () => {
      if (!key) throw new Error('No Idempotency-Key') // the dialog only opens with one
      return topUpFloat(key.agentId, { amount: key.amount, pin: submitted.current, note: note.trim() || undefined }, key.value)
    },
    onSettled: () => {
      submitted.current = ''
    },
    gcTime: 0,
  })
  const sending = useIsMutating({ mutationKey: MUTATION_KEY }) > 0

  // Leaving mid-send would drop the key with this page, and the same top-up typed again would issue twice: blocked,
  // and a blocked attempt does nothing. The live cache, not `sending` (ACCOUNT_LOCKED navigates from onError).
  const blocker = useBlocker(() => queryClient.isMutating({ mutationKey: MUTATION_KEY }) > 0)
  useEffect(() => {
    if (blocker.state === 'blocked') blocker.reset()
  }, [blocker])
  useEffect(() => {
    if (!sending) return
    const ask = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', ask)
    return () => window.removeEventListener('beforeunload', ask)
  }, [sending])
  // After a refusal the PIN field is enabled again: put the cursor back in it.
  useEffect(() => {
    if (failure) pinInput.current?.focus()
  }, [failure])

  function setPin(value: string) {
    pin.current = value
    setPinLength(value.length)
  }

  function openDialog() {
    if (!agent || !poisha) return
    if (!key || key.agentId !== agent.id || key.amount !== poisha) setKey({ value: uuidV4(), agentId: agent.id, amount: poisha })
    setFailure(null)
    setPin('')
    setOpen(true)
  }

  function submit() {
    if (send.isPending || pin.current.length < PIN_LENGTH) return
    submitted.current = pin.current
    pinInput.current?.clear()
    send.mutate(undefined, {
      onSuccess: (data) => {
        setOpen(false)
        setReceipt(data.receipt)
        void queryClient.invalidateQueries({ queryKey: ['admin'] }) // the agent's balance, the dashboard
      },
      onError: (err) => {
        const message = errorMessage(t, err)
        const code = err instanceof ApiError ? err.code : ''
        if (code === 'ACCOUNT_LOCKED') {
          toast.show(message)
          void navigate('/', { replace: true })
          return
        }
        // INVALID_PIN (attempts left), NETWORK_ERROR ("Try again", same key), the agent or amount refused: stay.
        setFailure({ message, code })
      },
    })
  }

  function startOver() {
    setReceipt(null)
    setAgent(null)
    setAmountText('')
    setNote('')
    setKey(null)
  }

  if (receipt)
    return (
      <Section id="float-done" title={t('admin.float.done')}>
        <dl className="flex flex-col gap-4">
          <Field label={t('admin.float.agent')}>{receipt.to.name}</Field>
          <Field label={t('admin.tx.amount')}>
            <span className="font-amount text-3xl font-semibold">{formatTaka(receipt.amount, { lang })}</span>
          </Field>
          <Field label={t('admin.tx.trxId')}>
            <span className="tabular-nums">{receipt.trxId}</span>
          </Field>
          <Field label={t('admin.float.newBalance')}>
            <span className="font-amount">{formatTaka(receipt.mine.balanceAfter, { lang })}</span>
          </Field>
        </dl>
        <Button variant="secondary" onClick={startOver} className="lg:max-w-xs">
          {t('admin.float.another')}
        </Button>
      </Section>
    )

  const amount = key && formatTaka(key.amount, { lang })
  const max = rules.data?.settings.floatTopupMax

  return (
    <div className="flex flex-col gap-6 lg:max-w-xl">
      <p className="text-base text-text">{t('admin.float.intro')}</p>
      <UserPicker label={t('admin.float.agent')} hint={t('admin.float.agentHint')} value={agent} onChange={setAgent} role="AGENT" status="ACTIVE" />
      {agent && (
        <div role="group" aria-labelledby={balanceId} className="flex flex-col gap-1">
          <span id={balanceId} className="text-sm text-text-muted">
            {t('admin.float.balance')}
          </span>
          {balance != null ? (
            <span className="font-amount text-3xl font-semibold text-text">{formatTaka(balance, { lang })}</span>
          ) : detail.isError ? (
            <span role="alert" className="text-sm text-danger">
              {errorMessage(t, detail.error)}
            </span>
          ) : (
            <span aria-hidden className="h-9 w-40 animate-pulse rounded-xl bg-surface-sunken" />
          )}
        </div>
      )}
      <Input
        label={t('admin.float.amount')}
        inputMode="decimal"
        autoComplete="off"
        value={amountText}
        disabled={sending}
        onChange={(e) => setAmountText(editAmount(amountText, e.target.value))}
        hint={max ? t('admin.float.max', { max: formatTaka(max, { lang }) }) : undefined}
        className="font-display tabular-nums"
      />
      <Input label={t('admin.float.note')} value={note} maxLength={50} disabled={sending} onChange={(e) => setNote(e.target.value)} />
      <Button disabled={!agent || !poisha} onClick={openDialog} className="lg:max-w-xs">
        {t('admin.float.submit')}
      </Button>
      {open && key && agent && (
        <ConfirmDialog
          title={t('admin.float.confirmTitle', { name: agent.name })}
          message={t('admin.float.confirmMessage', { amount, name: agent.name })}
          confirmLabel={failure?.code === 'NETWORK_ERROR' ? t('admin.float.retry') : t('admin.float.confirm', { amount })}
          busy={send.isPending}
          confirmDisabled={pinLength < PIN_LENGTH}
          onConfirm={submit}
          onCancel={() => {
            setPin('')
            setOpen(false)
          }}
        >
          <PinInput
            ref={pinInput}
            label={t('admin.float.pin')}
            lock
            disabled={send.isPending}
            error={failure?.code === 'INVALID_PIN' ? failure.message : undefined}
            onChange={setPin}
          />
          {failure && failure.code !== 'INVALID_PIN' && (
            <p role="alert" className="text-sm text-danger">
              {failure.message}
            </p>
          )}
        </ConfirmDialog>
      )}
    </div>
  )
}
