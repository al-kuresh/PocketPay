import { useQuery } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { searchUsers, type AdminUser } from '../../api/admin'
import type { Role, UserStatus } from '../../api/types'

export type PickedUser = Pick<AdminUser, 'id' | 'name'>

interface UserPickerProps {
  /** Already translated. */
  label: string
  hint: string
  value: PickedUser | null
  onChange(user: PickedUser | null): void
  /** Only users with this role / status (sent to the search). */
  role?: Role
  status?: UserStatus
}

/**
 * A combobox over POST /admin/users/search (the term may be a phone, so it goes in the body). Arrows move through the
 * results (aria-activedescendant), Enter or a click picks, Esc closes. A picked user shows as a pill with Clear.
 */
export function UserPicker({ label, hint, value, onChange, role, status }: UserPickerProps) {
  const { t } = useTranslation()
  const id = useId()
  const listId = `${id}-list`
  const [text, setText] = useState('')
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  // Where focus goes once the input or the pill replaces the other.
  const focusNext = useRef<'input' | 'clear' | null>(null)
  const focusIf = (which: 'input' | 'clear') => (el: HTMLElement | null) => {
    if (el && focusNext.current === which) {
      el.focus()
      focusNext.current = null
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 300)
    return () => clearTimeout(timer)
  }, [text])

  // gcTime 0: the term and the results may be phones.
  const results = useQuery({
    queryKey: ['admin', 'users', 'pick', q, role, status],
    queryFn: () => searchUsers({ q, role, status }),
    enabled: q !== '',
    gcTime: 0,
  })
  const items = q ? (results.data?.items ?? []) : []
  const shown = open && q !== '' && results.isSuccess
  const expanded = shown && items.length > 0

  function pick(user: AdminUser) {
    focusNext.current = 'clear'
    onChange({ id: user.id, name: user.name })
    setText('')
    setQ('')
    setOpen(false)
    setActive(-1)
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) return setOpen(true)
      const last = items.length - 1
      setActive((i) => (e.key === 'ArrowDown' ? Math.min(i + 1, last) : Math.max(i - 1, 0)))
    } else if (e.key === 'Enter' && expanded && items[active]) {
      e.preventDefault()
      pick(items[active])
    } else if (e.key === 'Escape' && open) {
      e.preventDefault()
      setOpen(false)
      setActive(-1)
    }
  }

  if (value)
    return (
      <div className="flex flex-col gap-2">
        <span className="text-sm text-text">{label}</span>
        <span className="flex h-12 items-center justify-between gap-2 rounded-xl border border-primary-dark bg-primary-50 pl-4 text-base font-semibold text-primary-darker">
          <span className="truncate">{value.name}</span>
          <button
            ref={focusIf('clear')}
            type="button"
            onClick={() => {
              focusNext.current = 'input'
              onChange(null)
            }}
            aria-label={t('admin.audit.clearUser', { name: value.name })}
            className="flex min-h-11 min-w-11 items-center justify-center rounded-xl hover:bg-surface"
          >
            <X aria-hidden className="size-5" />
          </button>
        </span>
      </div>
    )

  return (
    <div className="relative flex flex-col gap-2">
      <label htmlFor={id} className="text-sm text-text">
        {label}
      </label>
      <input
        ref={focusIf('input')}
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
        aria-describedby={`${id}-hint`}
        value={text}
        maxLength={60}
        onChange={(e) => {
          setText(e.target.value)
          setOpen(true)
          setActive(-1)
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
        className="h-12 rounded-xl border border-border-strong bg-surface px-4 text-base text-text"
      />
      <p id={`${id}-hint`} className="text-sm text-text-muted">
        {hint}
      </p>
      {shown && items.length === 0 && (
        <p role="status" className="text-sm text-text-muted">
          {t('admin.audit.noUsers')}
        </p>
      )}
      {expanded && (
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          className="absolute top-full right-0 left-0 z-10 mt-1 flex max-h-72 flex-col overflow-y-auto rounded-xl border border-border bg-surface py-1 shadow-lg"
        >
          {items.map((u, i) => (
            <li
              key={u.id}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              // mousedown would blur the input (and close the list) before the click lands.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(u)}
              className={`flex min-h-11 cursor-pointer flex-col justify-center px-4 text-base ${i === active ? 'bg-primary-50 text-primary-darker' : 'text-text hover:bg-surface-sunken'}`}
            >
              <span className="font-semibold">{u.name}</span>
              <span className="text-sm text-text-muted tabular-nums">{`${u.phone} · ${t(`roles.${u.role}`)}`}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
