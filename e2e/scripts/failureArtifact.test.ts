import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { readZip, stageFailureArtifact, writeZip } from './failureArtifact.ts'

// The e2e job's failure artifact on CI (public repo): never a token, a cookie or the PIN (docs/design.md §12).
const PIN = '48213'
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl'
const SHOT = `${'a'.repeat(40)}.png`
const PHONE = '01800000002'

/** Every file actually in the staged folder, not just what the function says it staged. */
const onDisk = (dir: string) =>
  (readdirSync(dir, { recursive: true, withFileTypes: true }) as Array<{ isFile(): boolean; parentPath: string; name: string }>)
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)))
    .sort()

/** A Playwright-shaped HTML report: the app, then its data as a base64 zip in a <template>. */
function reportHtml(entries: Record<string, unknown>): string {
  const zip = writeZip(Object.entries(entries).map(([name, v]) => ({ name, data: Buffer.from(JSON.stringify(v)) })))
  return `<html><body><div id='root'></div></body></html>\n<template id="playwrightReportBase64">data:application/zip;base64,${zip.toString('base64')}</template>`
}

function embedded(html: string): Record<string, unknown> {
  const b64 = /data:application\/zip;base64,([A-Za-z0-9+/=]+)<\/template>/.exec(html)?.[1]
  assert.ok(b64, 'no embedded report data')
  return Object.fromEntries(readZip(Buffer.from(b64, 'base64')).map((e) => [e.name, JSON.parse(e.data.toString())]))
}

/** A report and test-results folder as a failing CI run leaves them, with every kind of file in it. */
function failingRun(data: Record<string, unknown>): { reportDir: string; resultsDir: string; outDir: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'artifact-test-'))
  const reportDir = path.join(root, 'playwright-report')
  const resultsDir = path.join(root, 'test-results', 'send-money-phone')
  mkdirSync(path.join(reportDir, 'data'), { recursive: true })
  mkdirSync(path.join(reportDir, 'trace'), { recursive: true })
  mkdirSync(resultsDir, { recursive: true })
  writeFileSync(path.join(reportDir, 'index.html'), reportHtml(data))
  writeFileSync(path.join(reportDir, 'data', SHOT), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  writeFileSync(path.join(reportDir, 'data', `${'b'.repeat(40)}.zip`), `trace with ${JWT}`)
  writeFileSync(path.join(reportDir, 'data', `${'c'.repeat(40)}.md`), `textbox "PIN": "${PIN}"`)
  writeFileSync(path.join(reportDir, 'trace', 'index.html'), '<html>trace viewer</html>')
  writeFileSync(path.join(resultsDir, 'karim.json'), '{"cookies":[{"name":"pp_rt","value":"x"}]}')
  writeFileSync(path.join(resultsDir, 'trace.zip'), JWT)
  return { reportDir, resultsDir, outDir: path.join(root, 'artifact') }
}

const steps = (title: string) => ({ tests: [{ results: [{ steps: [{ title, duration: 48213, startTime: 1797006248213 }] }] }] })

test('a zip written then read gives back the same entries', () => {
  const entries = [
    { name: 'report.json', data: Buffer.from('{"a":1}') },
    { name: 'é.json', data: Buffer.from('x'.repeat(10_000)) },
  ]
  assert.deepEqual(readZip(writeZip(entries)), entries)
})

test('stages only index.html and the screenshots: no trace, error context or trace viewer from the report folder', () => {
  const run = failingRun({ 'report.json': {}, 'x.json': steps('Click') })
  assert.deepEqual(stageFailureArtifact(run.reportDir, run.outDir, PIN), ['data/' + SHOT, 'index.html'])
  assert.deepEqual(onDisk(run.outDir), ['data/' + SHOT, 'index.html'])
  assert.deepEqual(
    readFileSync(path.join(run.outDir, 'data', SHOT)),
    readFileSync(path.join(run.reportDir, 'data', SHOT)),
  )
})

test('scrubs the PIN from the step titles, and leaves numbers that contain its digits alone', () => {
  const run = failingRun({ 'report.json': {}, 'x.json': steps(`Fill "${PIN}"`) })
  stageFailureArtifact(run.reportDir, run.outDir, PIN)
  assert.deepEqual(embedded(readFileSync(path.join(run.outDir, 'index.html'), 'utf8'))['x.json'], steps('Fill "•••••"'))
})

test('scrubs full phone numbers from the step titles (the demo ones are public, but no full phone in an artifact)', () => {
  const run = failingRun({ 'report.json': {}, 'x.json': steps(`Fill "${PHONE}" getByLabel('Phone number')`) })
  stageFailureArtifact(run.reportDir, run.outDir, PIN)
  const data = JSON.stringify(embedded(readFileSync(path.join(run.outDir, 'index.html'), 'utf8')))
  assert.equal(data.includes(PHONE), false)
  assert.match(data, /Fill \\"•{11}\\" getByLabel/)
})

for (const [what, title] of [
  ['a JWT', `GET with ${JWT}`],
  ['the refresh cookie', 'Set-Cookie: pp_rt=abc'],
] as const) {
  test(`refuses, and stages nothing, when the report data holds ${what}`, () => {
    const run = failingRun({ 'report.json': {}, 'x.json': steps(title) })
    assert.throws(() => stageFailureArtifact(run.reportDir, run.outDir, PIN), /refusing to upload/)
    assert.equal(existsSync(run.outDir), false)
    assert.equal(existsSync(`${run.outDir}.partial`), false)
  })
}

test('refuses when the PIN is somewhere it does not scrub (outside the report data)', () => {
  const run = failingRun({ 'report.json': {} })
  const index = path.join(run.reportDir, 'index.html')
  writeFileSync(index, readFileSync(index, 'utf8').replace('<html>', `<html>${PIN}`))
  assert.throws(() => stageFailureArtifact(run.reportDir, run.outDir, PIN), /refusing to upload/)
  assert.equal(existsSync(run.outDir), false)
})

test('refuses when a full phone number is somewhere it does not scrub', () => {
  const run = failingRun({ 'report.json': {} })
  const index = path.join(run.reportDir, 'index.html')
  writeFileSync(index, readFileSync(index, 'utf8').replace('<html>', `<html>${PHONE}`))
  assert.throws(() => stageFailureArtifact(run.reportDir, run.outDir, PIN), /refusing to upload index.html: it holds a phone number/)
  assert.equal(existsSync(run.outDir), false)
})

test('refuses a report that is not in the expected shape (no embedded data)', () => {
  const run = failingRun({ 'report.json': {} })
  writeFileSync(path.join(run.reportDir, 'index.html'), '<html></html>')
  assert.throws(() => stageFailureArtifact(run.reportDir, run.outDir, PIN), /report data/)
  assert.equal(existsSync(run.outDir), false)
})
