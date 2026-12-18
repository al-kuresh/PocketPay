// Guard for .github/workflows (test: workflow-guard.test.mjs): no `run:` step may start in a directory before
// actions/checkout has created it. GitHub: "Ensure the working-directory you assign exists on the runner
// before you run your shell in it." A job's defaults.run.working-directory applies to every run step, the ones
// before checkout too; that broke the flake hunt's server job (its runs check ran in a missing server/).
//
// readWorkflow is a narrow reader of block-style YAML, enough for our workflows, with no package (the repo has
// no YAML parser): maps, sequences, plain and quoted scalars, | and > block scalars, comments. Anything else
// (tabs, anchors, aliases, merge keys, flow-style collections where steps or defaults go, a line that is no
// key) throws, so the guard can never pass on a file it misread.

const fail = (why, line) => {
  throw new Error(`workflow-guard can't read this workflow: ${why}${line === undefined ? '' : ` (line ${line + 1})`}`)
}

/** @returns {Record<string, any>} plain objects, arrays and strings (every scalar stays a string) */
export function readWorkflow(text) {
  const lines = text.split('\n')
  let i = 0
  const indentOf = (l) => l.length - l.trimStart().length
  const isBlank = (l) => /^\s*(#.*)?$/.test(l)
  const skipBlank = () => {
    while (i < lines.length && isBlank(lines[i])) i++
  }
  lines.forEach((l, n) => /^ *\t/.test(l) && fail('a tab in the indentation', n))

  function scalar(raw, n) {
    let s = raw.trim()
    if (/^[&*]/.test(s)) fail('an anchor or alias', n)
    if (/^["']/.test(s)) {
      const end = s.indexOf(s[0], 1)
      if (end < 0) fail('a quoted string over several lines', n)
      return s.slice(1, end)
    }
    s = s.replace(/\s+#.*$/, '')
    return s
  }

  // The lines of a | or > block scalar: everything indented deeper than its key (blank lines included).
  function blockScalar(keyIndent, style) {
    const body = []
    while (i < lines.length && (lines[i].trim() === '' || indentOf(lines[i]) > keyIndent)) body.push(lines[i++])
    while (body.length && body.at(-1).trim() === '') body.pop()
    const cut = Math.min(...body.filter((l) => l.trim()).map(indentOf))
    const text = body.map((l) => l.slice(cut))
    const joined = style.startsWith('>') ? text.join(' ').replace(/ ?\n ?/g, '\n') : text.join('\n')
    return style.includes('-') ? joined : `${joined}\n`
  }

  function node(minIndent) {
    skipBlank()
    if (i >= lines.length || indentOf(lines[i]) < minIndent) return null
    const n = indentOf(lines[i])
    return /^-( |$)/.test(lines[i].slice(n)) ? sequence(n) : mapping(n)
  }

  function mapping(n) {
    const obj = {}
    for (;;) {
      skipBlank()
      if (i >= lines.length) return obj
      const line = lines[i]
      const ind = indentOf(line)
      if (ind < n || (ind === n && /^-( |$)/.test(line.slice(n)))) return obj
      if (ind > n) fail('an unexpected indent', i)
      const m = line.slice(n).match(/^([^\s:#'"][^:]*?):(?: +(.*))?$/)
      if (!m) fail('a line that is no key', i)
      const [, key, rest = ''] = m
      if (key === '<<') fail('a merge key', i)
      const at = i++
      const value = rest.replace(/^#.*/, '').trim()
      if (value === '') {
        skipBlank()
        // A sequence may sit at the key's own indent ("steps:\n- run: x").
        const sameIndentSeq = i < lines.length && indentOf(lines[i]) === n && /^-( |$)/.test(lines[i].slice(n))
        obj[key] = sameIndentSeq ? sequence(n) : node(n + 1)
      } else if (/^[|>][-+0-9]*(\s+#.*)?$/.test(value)) {
        obj[key] = blockScalar(n, value)
      } else {
        obj[key] = scalar(value, at)
      }
    }
  }

  function sequence(n) {
    const arr = []
    for (;;) {
      skipBlank()
      if (i >= lines.length || indentOf(lines[i]) !== n || !/^-( |$)/.test(lines[i].slice(n))) return arr
      const after = lines[i].slice(n + 1)
      if (after.trim() === '') {
        i++
        arr.push(node(n + 1))
        continue
      }
      // "- key: value" opens a mapping at the column after the dash: rewrite the line as that mapping's first line.
      const col = n + 1 + (after.length - after.trimStart().length)
      if (/^[^\s:#'"][^:]*?:( |$)/.test(after.trimStart())) {
        lines[i] = ' '.repeat(col) + after.trimStart()
        arr.push(mapping(col))
      } else {
        arr.push(scalar(after, i++))
      }
    }
  }

  const root = node(0) ?? {}
  skipBlank()
  if (i < lines.length) fail('text after the document', i)
  return root
}

const ROOTS = new Set(['.', './', '/'])
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const dirOf = (defaults, where) => {
  if (defaults === undefined || defaults === null) return undefined
  if (!isMap(defaults) || (defaults.run !== undefined && !isMap(defaults.run))) fail(`flow-style defaults in ${where}`)
  return defaults.run?.['working-directory']
}

/** Every run step that starts in a directory (other than the workspace root) before the job's checkout. */
export function checkoutOrderProblems(workflow, file) {
  if (!isMap(workflow) || !isMap(workflow.jobs)) fail(`${file} has no jobs map`)
  const workflowDir = dirOf(workflow.defaults, file)
  const problems = []
  for (const [id, job] of Object.entries(workflow.jobs)) {
    if (!isMap(job)) fail(`${file}: job ${id} is not a map`)
    if (job.uses) continue // a reusable workflow: its steps are in its own file
    if (!Array.isArray(job.steps)) fail(`${file}: job ${id} has no block-style steps`)
    const jobDir = dirOf(job.defaults, `${file} job ${id}`) ?? workflowDir
    let checkedOut = false
    job.steps.forEach((step, k) => {
      if (!isMap(step)) fail(`${file}: job ${id}, step ${k + 1} is not a map`)
      if (typeof step.uses === 'string' && step.uses.startsWith('actions/checkout@')) checkedOut = true
      if (checkedOut || step.run === undefined) return
      const dir = step['working-directory'] ?? jobDir
      if (dir === undefined || ROOTS.has(dir)) return
      const label = step.name ?? String(step.run).trim().split('\n')[0]
      problems.push(`${file}: job ${id}, step ${k + 1} (${label}) runs in "${dir}" before actions/checkout`)
    })
  }
  return problems
}

/**
 * Every step after checkout that can run after a failed checkout (always(), !cancelled(), cancelled(), failure())
 * without checking the checkout succeeded. Such a condition runs it even
 * when the checkout failed or was skipped (a bad input), and then the files it needs aren't there.
 */
export function afterFailedCheckoutProblems(workflow, file) {
  if (!isMap(workflow) || !isMap(workflow.jobs)) fail(`${file} has no jobs map`)
  const problems = []
  for (const [id, job] of Object.entries(workflow.jobs)) {
    if (job.uses) continue
    const at = job.steps.findIndex((s) => typeof s.uses === 'string' && s.uses.startsWith('actions/checkout@'))
    if (at < 0) continue
    const checkout = job.steps[at]
    job.steps.slice(at + 1).forEach((step, k) => {
      const runsAnyway = String(step.if ?? '').match(/!?\b(?:always|cancelled|failure)\(\)/)
      if (!runsAnyway) return
      const label = `${file}: job ${id}, step ${at + k + 2} (${step.name ?? String(step.run ?? step.uses).trim().split('\n')[0]})`
      if (checkout.id === undefined) {
        problems.push(`${label} runs on ${runsAnyway[0]}, but its actions/checkout (step ${at + 1}) has no id to check`)
      } else if (!new RegExp(`steps\\.${checkout.id}\\.outcome\\s*==\\s*'success'`).test(step.if)) {
        problems.push(`${label} runs on ${runsAnyway[0]} without steps.${checkout.id}.outcome == 'success'`)
      }
    })
  }
  return problems
}
