// Self-check for workflow-guard.mjs (node --test scripts/workflow-guard.test.mjs): no `run:` step may start
// in a directory before actions/checkout has created it, in any workflow in .github/workflows.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { afterFailedCheckoutProblems, checkoutOrderProblems, readWorkflow } from './workflow-guard.mjs'

const problems = (yaml) => checkoutOrderProblems(readWorkflow(yaml), 'w.yml')

test('the reader: nested maps, sequences (indented or not), block scalars, quotes and comments', () => {
  const wf = readWorkflow(`# a comment
name: CI   # trailing comment
on:
  push:
    branches: ['**']
jobs:
  build:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: "server"
    steps:
    - name: Check the number of runs
      run: |
        [[ "$RUNS" =~ ^[1-9]$ ]] || exit 1   # not a comment of the YAML

        echo "a: b"
    - uses: actions/checkout@v7
      with:
        persist-credentials: false
  other:
    steps:
      - run: >-
          one
          two
        working-directory: '.'
`)
  assert.equal(wf.name, 'CI')
  assert.equal(wf.on.push.branches, "['**']")
  assert.equal(wf.jobs.build.defaults.run['working-directory'], 'server')
  assert.equal(wf.jobs.build.steps.length, 2)
  assert.equal(wf.jobs.build.steps[0].run, '[[ "$RUNS" =~ ^[1-9]$ ]] || exit 1   # not a comment of the YAML\n\necho "a: b"\n')
  assert.equal(wf.jobs.build.steps[1].uses, 'actions/checkout@v7')
  assert.equal(wf.jobs.build.steps[1].with['persist-credentials'], 'false')
  assert.equal(wf.jobs.other.steps[0]['working-directory'], '.')
})

test('the reader fails closed on YAML it does not understand', () => {
  for (const [what, yaml] of [
    ['a tab', 'jobs:\n\tbuild: {}\n'],
    ['an anchor', 'jobs:\n  a: &x\n    runs-on: x\n'],
    ['an alias', 'jobs:\n  a: *x\n'],
    ['a merge key', 'jobs:\n  a:\n    <<: x\n'],
    ['flow-style steps', 'jobs:\n  a:\n    steps: [{ run: ls }]\n'],
    ['a line that is no key', 'jobs:\n  a:\n    just text\n'],
  ]) {
    assert.throws(() => problems(yaml), /workflow-guard can't read/, what)
  }
})

test('a run step in the job default directory before checkout is a problem', () => {
  const p = problems(`jobs:
  server:
    defaults:
      run:
        working-directory: server
    steps:
      - name: Check the number of runs
        run: echo ok
      - uses: actions/checkout@v7
      - run: npm ci
`)
  assert.deepEqual(p, ['w.yml: job server, step 1 (Check the number of runs) runs in "server" before actions/checkout'])
})

test("the workflow's default directory counts too, and a step's own directory wins over it", () => {
  const p = problems(`defaults:
  run:
    working-directory: e2e
jobs:
  a:
    steps:
      - run: echo default
      - run: echo own
        working-directory: client
      - run: echo root
        working-directory: .
      - uses: actions/checkout@v7
`)
  assert.deepEqual(p, [
    'w.yml: job a, step 1 (echo default) runs in "e2e" before actions/checkout',
    'w.yml: job a, step 2 (echo own) runs in "client" before actions/checkout',
  ])
})

test('fine: "." or "/" before checkout, no directory at all, uses steps, and anything after checkout', () => {
  const p = problems(`jobs:
  a:
    defaults:
      run:
        working-directory: server
    steps:
      - run: echo dot
        working-directory: .
      - run: echo slash
        working-directory: /
      - uses: actions/setup-node@v7
      - uses: actions/checkout@v7
      - run: npm ci
  b:
    steps:
      - run: echo workspace root
      - uses: actions/checkout@v7
`)
  assert.deepEqual(p, [])
})

test('a job with no checkout at all still may not run in a directory', () => {
  assert.deepEqual(problems('jobs:\n  a:\n    steps:\n      - run: ls\n        working-directory: server\n'), [
    'w.yml: job a, step 1 (ls) runs in "server" before actions/checkout',
  ])
})

const alwaysProblems = (yaml) => afterFailedCheckoutProblems(readWorkflow(yaml), 'w.yml')

test('an always() step after checkout must also check that the checkout succeeded', () => {
  const p = alwaysProblems(`jobs:
  a:
    steps:
      - run: echo check
      - id: checkout
        uses: actions/checkout@v7
      - run: npm test
      - name: Table
        if: \${{ always() }}
        run: node scripts/table.mjs
      - name: Other id
        if: always() && steps.other.outcome == 'success'
        run: node scripts/table.mjs
      - name: Fine
        if: \${{ always() && steps.checkout.outcome == 'success' }}
        run: node scripts/table.mjs
`)
  assert.deepEqual(p, [
    'w.yml: job a, step 4 (Table) runs on always() without steps.checkout.outcome == \'success\'',
    'w.yml: job a, step 5 (Other id) runs on always() without steps.checkout.outcome == \'success\'',
  ])
})

test('an always() step needs a checkout with an id to check; steps without always() and before checkout are fine', () => {
  assert.deepEqual(
    alwaysProblems(`jobs:
  a:
    steps:
      - if: always()
        run: echo before checkout, needs nothing from it
      - uses: actions/checkout@v7
      - if: success()
        run: echo fine
      - name: Table
        if: always()
        run: node t.mjs
  b:
    steps:
      - run: echo no checkout at all
        if: always()
`),
    ['w.yml: job a, step 4 (Table) runs on always(), but its actions/checkout (step 2) has no id to check'],
  )
})

test('!cancelled(), cancelled() and failure() also run after a failed checkout; success() and no if: do not', () => {
  assert.deepEqual(
    alwaysProblems(`jobs:
  a:
    steps:
      - id: checkout
        uses: actions/checkout@v7
      - name: Summary
        if: \${{ !cancelled() }}
        run: cat coverage.txt
      - name: Stage
        if: failure()
        run: node stage.mjs
      - name: On cancel
        if: cancelled()
        run: echo cancelled
      - name: Guarded
        if: failure() && steps.checkout.outcome == 'success'
        run: node stage.mjs
      - if: success()
        run: echo fine
      - run: echo fine too
`),
    [
      "w.yml: job a, step 2 (Summary) runs on !cancelled() without steps.checkout.outcome == 'success'",
      "w.yml: job a, step 3 (Stage) runs on failure() without steps.checkout.outcome == 'success'",
      "w.yml: job a, step 4 (On cancel) runs on cancelled() without steps.checkout.outcome == 'success'",
    ],
  )
})

const WORKFLOWS = path.join(import.meta.dirname, '..', '.github', 'workflows')

test('ci.yml runs nothing before checkout in a directory that does not exist yet', () => {
  assert.deepEqual(checkoutOrderProblems(readWorkflow(readFileSync(path.join(WORKFLOWS, 'ci.yml'), 'utf8')), 'ci.yml'), [])
})

test('every workflow in .github/workflows: nothing runs before checkout in a missing folder, no step that runs after a failed checkout skips its outcome', () => {
  const files = readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f))
  assert.ok(files.length >= 2, `found ${files.join(', ')}`)
  const found = files.flatMap((f) => {
    const workflow = readWorkflow(readFileSync(path.join(WORKFLOWS, f), 'utf8'))
    return [...checkoutOrderProblems(workflow, f), ...afterFailedCheckoutProblems(workflow, f)]
  })
  assert.deepEqual(found, [])
})
