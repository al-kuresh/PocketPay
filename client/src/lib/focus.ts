import { useEffect, useState } from 'react'

/**
 * Returns a function that moves focus to the page's <h1> (tabIndex -1) after the next render: for when the control
 * that had focus goes away (an admin decision removes its button). An effect, so it runs after a closing Dialog's
 * cleanup has returned focus to its opener, and wins.
 */
export function useFocusHeading() {
  const [requests, setRequests] = useState(0)
  useEffect(() => {
    if (requests) document.querySelector<HTMLElement>('h1')?.focus()
  }, [requests])
  return () => setRequests((n) => n + 1)
}
