import { getConfig } from '@testing-library/react'
import { expect, it } from 'vitest'

// The default 1 s waitFor timed out on a busy machine (design.md §15). 3 s still fails a hung test fast.
it('Testing Library waits up to 3 s', () => {
  expect(getConfig().asyncUtilTimeout).toBe(3000)
})
