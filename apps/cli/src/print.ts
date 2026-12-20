import { ClaimType } from '../../../packages/engine/src/index.js'
import type { CheckResult } from './check.js'

/** Text for a terminal: control characters and bidi overrides removed. */
const UNSAFE = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u202a-\\u202e\\u2066-\\u2069]', 'g')
export const clean = (text: string) => text.replace(UNSAFE, '')

/** The shape version of the `--json` report. */
export const REPORT_VERSION = 1

type Check = (value: unknown) => boolean
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const str: Check = (value) => typeof value === 'string'
const count: Check = (value) => Number.isInteger(value) && (value as number) >= 0
const line: Check = (value) => Number.isInteger(value) && (value as number) >= 1
const oneOf = (...options: string[]): Check => (value) => typeof value === 'string' && options.includes(value)
const list = (item: Check): Check => (value) => Array.isArray(value) && value.every(item)
const record = (item: Check): Check => (value) => isObject(value) && Object.values(value).every(item)
const shape =
  (required: Record<string, Check>, optional: Record<string, Check> = {}): Check =>
  (value) =>
    isObject(value) &&
    Object.entries(required).every(([key, check]) => key in value && check(value[key])) &&
    Object.entries(optional).every(([key, check]) => !(key in value) || check(value[key])) &&
    Object.keys(value).every((key) => key in required || key in optional)

const CLAIM_TYPES = ClaimType.options
const isReport = shape({
  reportVersion: (value) => value === REPORT_VERSION,
  agentDocs: list(str),
  findings: list(
    shape(
      { file: str, line, claimType: oneOf(...CLAIM_TYPES), claimText: str, evidenceStrength: oneOf('proven', 'likely'), reason: str },
      { suggestion: str },
    ),
  ),
  skips: list(shape({ file: str, reason: str }, { line })),
  suppressed: count,
  notes: list(str),
  summary: shape({
    findings: count,
    byClaimType: record(count),
    byEvidenceStrength: shape({ proven: count, likely: count }),
    suppressed: count,
    skips: count,
  }),
})

/** The published schema of the `--json` report (version REPORT_VERSION). */
export const reportSchema = {
  version: REPORT_VERSION,
  safeParse(value: unknown): { success: boolean } {
    return { success: isReport(value) }
  },
}

/** The `--json` report: the same report as the text one, every doc-derived string cleaned. */
export function printJson(result: CheckResult): string {
  const byClaimType: Record<string, number> = {}
  for (const f of result.findings) byClaimType[f.claimType] = (byClaimType[f.claimType] ?? 0) + 1
  const proven = result.findings.filter((f) => f.evidenceStrength === 'proven').length
  const report = {
    reportVersion: REPORT_VERSION,
    agentDocs: result.agentDocs.map(clean),
    findings: result.findings.map((f) => ({
      file: clean(f.file),
      line: f.line,
      claimType: f.claimType,
      claimText: clean(f.claimText),
      evidenceStrength: f.evidenceStrength,
      reason: clean(f.reason),
      ...(f.suggestion === undefined ? {} : { suggestion: clean(f.suggestion) }),
    })),
    skips: result.skips.map((s) => ({ file: clean(s.file), ...(s.line === undefined ? {} : { line: s.line }), reason: clean(s.reason) })),
    suppressed: result.suppressed,
    notes: result.notes,
    summary: {
      findings: result.findings.length,
      byClaimType,
      byEvidenceStrength: { proven, likely: result.findings.length - proven },
      suppressed: result.suppressed,
      skips: result.skips.length,
    },
  }
  return JSON.stringify(report, null, 2) + '\n'
}

/** The text report: findings grouped by agent doc, then a summary. */
export function printText(result: CheckResult): string {
  if (!result.agentDocs.length) return 'no agent docs found\n'
  const out: string[] = []
  const byDoc = new Map<string, typeof result.findings>()
  for (const finding of result.findings) {
    const list = byDoc.get(finding.file) ?? []
    list.push(finding)
    byDoc.set(finding.file, list)
  }
  for (const [file, findings] of byDoc) {
    out.push(clean(file))
    for (const f of findings) {
      const suggestion = f.suggestion ? ` (did you mean ${clean(f.suggestion)}?)` : ''
      out.push(`  ${clean(f.file)}:${f.line}  ${f.claimType}  ${f.evidenceStrength}  ${clean(f.claimText)}: ${clean(f.reason)}${suggestion}`)
    }
    out.push('')
  }

  const tally = (key: (f: (typeof result.findings)[number]) => string) => {
    const counts = new Map<string, number>()
    for (const f of result.findings) counts.set(key(f), (counts.get(key(f)) ?? 0) + 1)
    return [...counts].map(([name, n]) => `${name} ${n}`).join(', ')
  }
  const total = result.findings.length
  const proven = result.findings.filter((f) => f.evidenceStrength === 'proven').length
  const types = total ? `; ${tally((f) => f.claimType)}` : ''
  out.push(`${total} ${total === 1 ? 'finding' : 'findings'} (proven ${proven}, likely ${total - proven}${types})`)
  out.push(`suppressed: ${result.suppressed}`)
  out.push(`skipped: ${result.skips.length}`)
  for (const skip of result.skips) out.push(`  ${clean(skip.file)}${skip.line === undefined ? '' : ` line ${skip.line}`}: ${clean(skip.reason)}`)
  for (const note of result.notes) out.push(`note: ${note}`)
  return out.join('\n') + '\n'
}
