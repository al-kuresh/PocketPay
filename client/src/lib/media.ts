import { useSyncExternalStore } from 'react'

// Tailwind's `lg` (64rem = 1024px): the admin panel's sidebar and tables from here up. `xl` (80rem = 1280px):
// a table too wide for 1024px (Transactions, 8 columns) switches here instead.
const QUERIES = { lg: '(min-width: 64rem)', xl: '(min-width: 80rem)' }
export type Breakpoint = keyof typeof QUERIES

const subscribeTo = (query: string) => (onChange: () => void) => {
  const list = window.matchMedia?.(query)
  list?.addEventListener('change', onChange)
  return () => list?.removeEventListener('change', onChange)
}
const SUBSCRIBE = { lg: subscribeTo(QUERIES.lg), xl: subscribeTo(QUERIES.xl) }

/** True from `from` (default `lg`) up. No matchMedia (jsdom, very old browsers) counts as a phone. */
export function useIsDesktop(from: Breakpoint = 'lg'): boolean {
  return useSyncExternalStore(SUBSCRIBE[from], () => window.matchMedia?.(QUERIES[from]).matches ?? false)
}
