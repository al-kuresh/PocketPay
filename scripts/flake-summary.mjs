// The flake hunt's table (.github/workflows/flake-hunt.yml): which tests failed in which of N runs.
// Reads <dir>/1.json … <dir>/<runs>.json, each a Vitest or a Playwright JSON report, and prints Markdown.
// Usage: node scripts/flake-summary.mjs <suite name> <runs> <dir>   (exit 1 when anything failed)
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

const cell = (s) => s.replaceAll('|', '\\|').replaceAll('\n', ' ')
const firstLine = (s) => String(s ?? '').split('\n')[0].trim()

/** Vitest: every failed test, and a file that failed to load (no tests ran). */
function vitestFailures(report, root) {
  return report.testResults.flatMap((file) => {
    const name = path.relative(root, file.name)
    const failed = file.assertionResults.filter((t) => t.status === 'failed').map((t) => `${name} › ${t.fullName}`)
    if (file.status === 'failed' && failed.length === 0) failed.push(`${name} › (the file failed: ${firstLine(file.message)})`)
    return failed
  })
}

/** Playwright: every test whose outcome was not the expected one, titled file › describe › test [project]. */
function playwrightFailures(report) {
  const out = (report.errors ?? []).map((e) => `(run error) ${firstLine(e.message)}`)
  const walk = (suite, titles) => {
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests) {
        if (t.status === 'unexpected' || t.status === 'flaky') out.push(`${[...titles, spec.title].join(' › ')} [${t.projectName}]`)
      }
    }
    for (const child of suite.suites ?? []) walk(child, [...titles, child.title])
  }
  for (const file of report.suites ?? []) walk(file, [file.file])
  return out
}

/** @returns {{ markdown: string, failed: boolean }} */
export function summarize(suite, runs, dir, root = process.cwd()) {
  const byTest = new Map() // test → the runs it failed in
  for (let run = 1; run <= runs; run++) {
    const file = path.join(dir, `${run}.json`)
    const failures = existsSync(file)
      ? (() => {
          const report = JSON.parse(readFileSync(file, 'utf8'))
          return report.testResults ? vitestFailures(report, root) : playwrightFailures(report)
        })()
      : ['(no results: the run crashed or was cancelled)']
    for (const name of new Set(failures)) byTest.set(name, [...(byTest.get(name) ?? []), run])
  }
  const failedRuns = new Set([...byTest.values()].flat())
  const lines = [`### Flake hunt: ${suite}, ${runs} runs`, '']
  if (byTest.size === 0) {
    lines.push(`No test failed in ${runs} runs.`)
  } else {
    lines.push(`Runs with a failure: ${failedRuns.size} of ${runs}.`, '', '| Test | Failed in runs | Failures |', '|---|---|---|')
    const rows = [...byTest].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    for (const [name, inRuns] of rows) lines.push(`| ${cell(name)} | ${inRuns.join(', ')} | ${inRuns.length}/${runs} |`)
  }
  return { markdown: `${lines.join('\n')}\n`, failed: byTest.size > 0 }
}

if (import.meta.main) {
  const [suite, runs, dir] = process.argv.slice(2)
  if (!suite || !/^[0-9]+$/.test(runs ?? '') || !dir) throw new Error('usage: node scripts/flake-summary.mjs <suite name> <runs> <dir>')
  const { markdown, failed } = summarize(suite, Number(runs), dir)
  process.stdout.write(markdown)
  process.exitCode = failed ? 1 : 0
}
