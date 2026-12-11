// Self-check for flake-summary.mjs (node --test scripts/flake-summary.test.mjs): the flake hunt's table.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { summarize } from './flake-summary.mjs'

const ROOT = '/repo'
/** Vitest's JSON reporter: one entry per file, absolute paths. */
const vitest = (files) => ({
  testResults: files.map(({ file, tests = [], status = 'passed', message = '' }) => ({
    name: `${ROOT}/server/${file}`,
    status,
    message,
    assertionResults: tests.map(([fullName, s]) => ({ fullName, status: s })),
  })),
})
/** Playwright's JSON reporter: file suites, nested describe suites, one test per project. */
const playwright = (specs, errors = []) => ({
  errors: errors.map((message) => ({ message })),
  suites: [
    {
      title: 'freeze.spec.ts',
      file: 'freeze.spec.ts',
      specs: [],
      suites: [
        {
          title: 'when frozen',
          file: 'freeze.spec.ts',
          specs: specs.map(([title, phone, desktop]) => ({
            title,
            tests: [
              { projectName: 'phone', status: phone },
              { projectName: 'desktop', status: desktop },
            ],
          })),
        },
      ],
    },
  ],
})

function runsDir(runs) {
  const dir = mkdtempSync(path.join(tmpdir(), 'flake-'))
  runs.forEach((r, i) => r && writeFileSync(path.join(dir, `${i + 1}.json`), JSON.stringify(r)))
  return dir
}

test('no failure in any run: says so, and is not a failure', () => {
  const ok = vitest([{ file: 'tests/a.test.ts', tests: [['a works', 'passed']] }])
  const { markdown, failed } = summarize('server', 3, runsDir([ok, ok, ok]), ROOT)
  assert.equal(failed, false)
  assert.match(markdown, /### Flake hunt: server, 3 runs/)
  assert.match(markdown, /No test failed in 3 runs\./)
})

test('vitest: each failing test with the runs it failed in, most failures first', () => {
  const run = (aStatus, bStatus) =>
    vitest([{ file: 'tests/unit/a.test.ts', tests: [['a works', aStatus], ['b | pipes', bStatus]] }])
  const { markdown, failed } = summarize('server', 3, runsDir([run('failed', 'passed'), run('failed', 'failed'), run('passed', 'passed')]), ROOT)
  assert.equal(failed, true)
  assert.match(markdown, /Runs with a failure: 2 of 3\./)
  const rows = markdown.split('\n').filter((l) => l.startsWith('| server/'))
  assert.deepEqual(rows, ['| server/tests/unit/a.test.ts › a works | 1, 2 | 2/3 |', '| server/tests/unit/a.test.ts › b \\| pipes | 2 | 1/3 |'])
})

test('vitest: a file that fails to load counts as a failure of that file', () => {
  const broken = vitest([{ file: 'tests/b.test.ts', status: 'failed', message: 'SyntaxError' }])
  const { markdown, failed } = summarize('server', 1, runsDir([broken]), ROOT)
  assert.equal(failed, true)
  assert.match(markdown, /\| server\/tests\/b\.test\.ts › \(the file failed: SyntaxError\) \| 1 \| 1\/1 \|/)
})

test('playwright: test titles with their describe and project; skipped tests are not failures', () => {
  const r1 = playwright([['he cannot pay', 'unexpected', 'expected'], ['kyc', 'skipped', 'skipped']])
  const r2 = playwright([['he cannot pay', 'expected', 'expected'], ['kyc', 'skipped', 'skipped']])
  const { markdown } = summarize('e2e', 2, runsDir([r1, r2]), ROOT)
  const rows = markdown.split('\n').filter((l) => l.startsWith('| freeze'))
  assert.deepEqual(rows, ['| freeze.spec.ts › when frozen › he cannot pay [phone] | 1 | 1/2 |'])
})

test('playwright: a run-level error (teardown, web server) is listed as a failure of that run', () => {
  const { markdown, failed } = summarize('e2e', 1, runsDir([playwright([], ['Error: reconcile is not ok\n  at teardown'])]), ROOT)
  assert.equal(failed, true)
  assert.match(markdown, /\| \(run error\) Error: reconcile is not ok \| 1 \| 1\/1 \|/)
})

test('a run with no results file (it crashed or was killed) is listed, and is a failure', () => {
  const ok = vitest([{ file: 'tests/a.test.ts', tests: [['a works', 'passed']] }])
  const { markdown, failed } = summarize('server', 2, runsDir([ok, null]), ROOT)
  assert.equal(failed, true)
  assert.match(markdown, /\| \(no results: the run crashed or was cancelled\) \| 2 \| 1\/2 \|/)
})

test('a run that exited non-zero with no failed test in its report (an unhandled error) is a failure', () => {
  const ok = vitest([{ file: 'tests/a.test.ts', tests: [['a works', 'passed']] }])
  const dir = runsDir([ok, ok, ok])
  writeFileSync(path.join(dir, '1.exit'), '0\n')
  writeFileSync(path.join(dir, '2.exit'), '1\n')
  const { markdown, failed } = summarize('server', 3, dir, ROOT)
  assert.equal(failed, true)
  assert.match(markdown, /\| \(the run exited 1, but its report lists no failed test: e\.g\. an unhandled error\) \| 2 \| 1\/3 \|/)
})

test('an exit code is not listed twice when the report already shows the failed test', () => {
  const bad = vitest([{ file: 'tests/a.test.ts', tests: [['a works', 'failed']] }])
  const dir = runsDir([bad])
  writeFileSync(path.join(dir, '1.exit'), '1\n')
  const rows = summarize('server', 1, dir, ROOT).markdown.split('\n').filter((l) => l.startsWith('| '))
  assert.deepEqual(rows.slice(1), ['| server/tests/a.test.ts › a works | 1 | 1/1 |'])
})

test('an unreadable results file (cut off mid-write) is listed for its run; the other runs still count', () => {
  const bad = vitest([{ file: 'tests/a.test.ts', tests: [['a works', 'failed']] }])
  const dir = runsDir([bad, null])
  writeFileSync(path.join(dir, '2.json'), '{"testResults": [')
  const { markdown, failed } = summarize('server', 2, dir, ROOT)
  assert.equal(failed, true)
  assert.match(markdown, /\| server\/tests\/a\.test\.ts › a works \| 1 \| 1\/2 \|/)
  assert.match(markdown, /\| \(unreadable results: the run was cut off while writing them\) \| 2 \| 1\/2 \|/)
})

// The CLI is what makes a flake-hunt job red: the run loops carry on past every failure.
const cli = (...args) => spawnSync(process.execPath, [path.join(import.meta.dirname, 'flake-summary.mjs'), ...args], { encoding: 'utf8' })

test('the CLI prints the table and exits 1 when a test failed, 0 when none did', () => {
  const ok = vitest([{ file: 'tests/a.test.ts', tests: [['a works', 'passed']] }])
  const bad = vitest([{ file: 'tests/a.test.ts', tests: [['a works', 'failed']] }])
  const failing = cli('server', '2', runsDir([ok, bad]))
  assert.equal(failing.status, 1)
  assert.match(failing.stdout, /Runs with a failure: 1 of 2\./)
  const passing = cli('server', '2', runsDir([ok, ok]))
  assert.equal(passing.status, 0)
  assert.match(passing.stdout, /No test failed in 2 runs\./)
})

test('the CLI refuses missing or non-numeric arguments', () => {
  for (const args of [[], ['server'], ['server', 'ten', '/tmp'], ['server', '3']]) {
    const r = cli(...args)
    assert.notEqual(r.status, 0, args.join(' '))
    assert.match(r.stderr, /usage: node scripts\/flake-summary\.mjs/)
  }
})
