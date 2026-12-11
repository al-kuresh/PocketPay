import { globSync } from 'node:fs'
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

// A threshold glob that matches no file passes silently (nothing to measure), so a renamed
// file would switch its minimum off without a sound. Every glob must match a source file.
it('every coverage threshold glob matches at least one source file', async () => {
  const { default: config } = await import('./vite.config.ts')
  // Every key that isn't one of vitest's own options is a glob.
  const options = ['lines', 'functions', 'branches', 'statements', 'perFile', 'autoUpdate', '100']
  const globs = Object.keys(config.test?.coverage?.thresholds ?? {}).filter((key) => !options.includes(key))

  expect(globs.length).toBeGreaterThan(0)
  for (const glob of globs) {
    const sources = globSync(glob, { cwd: import.meta.dirname }).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    expect(sources, glob).not.toHaveLength(0)
  }
})
