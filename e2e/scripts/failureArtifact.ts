// The e2e job's failure artifact (.github/workflows/ci.yml). The repo is public, so anyone signed in to
// GitHub can download it: it must never hold a token, a cookie or the PIN (docs/design.md §12).
// What a failing run leaves, and what this keeps (checked on a deliberately failing run, Phase 8 Task 6):
//   test-results/*/<role>.json   storage state: the pp_rt refresh cookie            → never copied
//   test-results/*/trace.zip     network log: JWTs, cookies; a copy of fixtures.ts  → never copied
//   test-results/*/error-context.md  the page snapshot shows a typed PIN in clear   → never copied
//   playwright-report/data/*.zip|*.md  the report's copies of those two             → never copied
//   playwright-report/trace/     the trace viewer app (no use without the traces)  → never copied
//   playwright-report/data/<sha>.png   failure screenshots (the PIN shows as dots)  → copied
//   playwright-report/index.html  copied, with the PIN and full phone numbers scrubbed from its step
//                                 titles ("Fill \"48213\"", "Fill \"01800000002\"": the demo ones, public, but still)
// Then every staged file is scanned (the report's embedded data decoded) for the PIN, a phone number, a
// JWT and pp_rt; any hit and nothing is staged. A screenshot's text can't be read that way (its bytes are
// scanned, which finds nothing in an image): a typed PIN shows as dots,
// and the only numbers on screen are the seeded demo accounts, which the login page lists to everyone. Usage: node scripts/failureArtifact.ts <out dir>
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib'
import { DEMO_PIN } from '../config.ts'

type Entry = { name: string; data: Buffer }

/** The entries of a zip (stored or deflated, no zip64): what the HTML reporter writes. */
export function readZip(buf: Buffer): Entry[] {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (eocd < 0) throw new Error('not a zip: no end of central directory')
  const count = buf.readUInt16LE(eocd + 10)
  let at = buf.readUInt32LE(eocd + 16)
  const entries: Entry[] = []
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('not a zip: bad central directory')
    const method = buf.readUInt16LE(at + 10)
    const crc = buf.readUInt32LE(at + 16)
    const size = buf.readUInt32LE(at + 20) // compressed; the local header's may be 0 (data descriptor)
    const nameLen = buf.readUInt16LE(at + 28)
    const local = buf.readUInt32LE(at + 42)
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen)
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const raw = buf.subarray(start, start + size)
    if (method !== 0 && method !== 8) throw new Error(`zip entry ${name}: unsupported method ${method}`)
    const data = method === 8 ? inflateRawSync(raw) : Buffer.from(raw)
    if (crc32(data) !== crc) throw new Error(`zip entry ${name}: bad CRC`)
    entries.push({ name, data })
    at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32)
  }
  return entries
}

/** A deflated zip of the entries (UTF-8 names, 1980-01-01 timestamps). */
export function writeZip(entries: Entry[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name)
    const packed = deflateRawSync(data)
    // version 20, flags 0x0800 (UTF-8 name), method 8, time 0, date 1980-01-01, crc, sizes, name length
    const fields = (h: Buffer, o: number) => {
      h.writeUInt16LE(20, o)
      h.writeUInt16LE(0x0800, o + 2)
      h.writeUInt16LE(8, o + 4)
      h.writeUInt16LE(0, o + 6)
      h.writeUInt16LE(0x21, o + 8)
      h.writeUInt32LE(crc32(data), o + 10)
      h.writeUInt32LE(packed.length, o + 14)
      h.writeUInt32LE(data.length, o + 18)
      h.writeUInt16LE(nameBuf.length, o + 22)
    }
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    fields(local, 4)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    fields(central, 6)
    central.writeUInt32LE(offset, 42)
    locals.push(local, nameBuf, packed)
    centrals.push(central, nameBuf)
    offset += 30 + nameBuf.length + packed.length
  }
  const dir = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(dir.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, dir, end])
}

const EMBEDDED = /(<template id="playwrightReportBase64">data:application\/zip;base64,)([A-Za-z0-9+/=]+)(<\/template>)/g

/** The PIN as a whole number in text: not the same digits inside a longer number (a timestamp). */
const pinIn = (pin: string) => new RegExp(`(?<![0-9])${pin}(?![0-9])`, 'g')

/** A full Bangladeshi mobile number (01XXXXXXXXX), not inside a longer run of digits. */
const PHONE = /(?<![0-9])01[0-9]{9}(?![0-9])/g

/** Every string in a JSON value with the PIN and phone numbers replaced. Numbers are left alone: a duration may be 48213. */
function scrubJson(value: unknown, pin: RegExp): unknown {
  if (typeof value === 'string') return value.replace(pin, '•••••').replace(PHONE, '•'.repeat(11))
  if (Array.isArray(value)) return value.map((v) => scrubJson(v, pin))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrubJson(v, pin)]))
  return value
}

/** The report's one embedded data zip, decoded. Throws if the report isn't in the shape this expects. */
function embeddedEntries(html: string): { match: RegExpExecArray; entries: Entry[] } {
  const matches = [...html.matchAll(EMBEDDED)]
  if (matches.length !== 1 || !matches[0]) throw new Error('the HTML report has no single embedded report data (did Playwright change its format?)')
  return { match: matches[0], entries: readZip(Buffer.from(matches[0][2] ?? '', 'base64')) }
}

function scrubReport(html: string, pin: string): string {
  const { match, entries } = embeddedEntries(html)
  const scrubbed = entries.map(({ name, data }) => ({ name, data: Buffer.from(JSON.stringify(scrubJson(JSON.parse(data.toString('utf8')), pinIn(pin)))) }))
  return html.replace(match[0], `${match[1]}${writeZip(scrubbed).toString('base64')}${match[3]}`)
}

/** Why a staged file can't be uploaded, if it can't. JSON is checked string by string, like the scrub. */
function leaks(text: string, pin: string): string[] {
  const found: string[] = []
  if (pinIn(pin).test(text)) found.push('the PIN')
  if (new RegExp(PHONE.source).test(text)) found.push('a phone number')
  if (/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/.test(text)) found.push('a JWT')
  if (/pp_rt/.test(text)) found.push('the refresh cookie')
  return found
}

function check(file: string, content: Buffer, pin: string) {
  const texts = [content.toString('latin1')]
  if (file === 'index.html') {
    const html = content.toString('utf8')
    const { match, entries } = embeddedEntries(html)
    texts[0] = html.replace(match[0], '')
    for (const { data } of entries) texts.push(...jsonStrings(JSON.parse(data.toString('utf8'))))
  }
  const found = [...new Set(texts.flatMap((t) => leaks(t, pin)))]
  if (found.length) throw new Error(`refusing to upload ${file}: it holds ${found.join(', ')}`)
}

function jsonStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(jsonStrings)
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => [k, ...jsonStrings(v)])
  return []
}

/**
 * Copies the allow-listed files of `reportDir` to `outDir`, the report scrubbed, and checks each.
 * Returns the staged paths. On any problem nothing is left at `outDir` (staged next to it, renamed at the end).
 */
export function stageFailureArtifact(reportDir: string, outDir: string, pin: string): string[] {
  const tmp = `${outDir}.partial`
  rmSync(tmp, { recursive: true, force: true })
  try {
    mkdirSync(path.join(tmp, 'data'), { recursive: true })
    const staged: string[] = []
    const dataDir = path.join(reportDir, 'data')
    for (const name of existsSync(dataDir) ? readdirSync(dataDir).sort() : []) {
      if (!/^[0-9a-f]{40}\.png$/.test(name)) continue
      cpSync(path.join(dataDir, name), path.join(tmp, 'data', name))
      staged.push(`data/${name}`)
    }
    writeFileSync(path.join(tmp, 'index.html'), scrubReport(readFileSync(path.join(reportDir, 'index.html'), 'utf8'), pin))
    staged.push('index.html')
    for (const file of staged) check(file, readFileSync(path.join(tmp, file)), pin)
    rmSync(outDir, { recursive: true, force: true })
    renameSync(tmp, outDir)
    return staged
  } catch (err) {
    rmSync(tmp, { recursive: true, force: true })
    throw err
  }
}

if (import.meta.main) {
  const out = process.argv[2]
  if (!out) throw new Error('usage: node scripts/failureArtifact.ts <out dir>')
  const staged = stageFailureArtifact(path.resolve(import.meta.dirname, '../playwright-report'), path.resolve(out), DEMO_PIN)
  console.log(`Staged for upload (${staged.length}), each checked for the PIN, a phone number, a JWT and pp_rt:\n${staged.map((f) => `  ${f}`).join('\n')}`)
}
