import { afterEach, describe, expect, it, vi } from 'vitest'

// The laptop has 7.1 GB of RAM and 16 cores: vitest's default (one worker per core) runs out of memory there.
// The config reads CI when it loads, so each case sets CI and then imports a fresh copy.
async function maxWorkersWith(ci: string) {
  vi.stubEnv('CI', ci)
  vi.resetModules()
  const { default: config } = await import('./vite.config.ts')
  return config.test?.maxWorkers
}

describe('the vitest worker cap', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('runs at most 3 test files at once locally', async () => {
    expect(await maxWorkersWith('')).toBe(3)
  })

  it('uses the default worker count on CI', async () => {
    expect(await maxWorkersWith('true')).toBeUndefined()
  })
})
