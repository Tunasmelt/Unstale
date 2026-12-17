import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { check, checkEvidenceStrength, ENGINE_VERSION, type Finding, type RepoSource } from '../../engine/src/index.js'

export { checkEvidenceStrength }

export type LabelValue = 'stale' | 'not-stale' | 'unsure'

/** One human label, keyed by repo, file, claim type and claim text; no line, so a moved finding keeps its label. */
export interface Label {
  repo: string
  file: string
  claimType: string
  claimText: string
  label: LabelValue
}

/** One manifest entry: a public repo pinned to a full commit SHA. */
export interface Entry {
  url: string
  sha: string
}

export interface ClaimTypeResult {
  findings: number
  stale: number
  notStale: number
  unsure: number
  unlabelled: number
  /** Percent over stale and not-stale labels, one decimal; null when none. */
  precision: number | null
}

export interface BenchResult {
  date: string
  engineVersion: string
  repos: Entry[]
  complete: boolean
  partial: boolean
  unreachable: string[]
  orphaned: Label[]
  claimTypes: Record<string, ClaimTypeResult>
}

export type OpenRepo = (entry: Entry) => RepoSource | Promise<RepoSource>

const key = (repo: string, file: string, claimType: string, claimText: string) => JSON.stringify([repo, file, claimType, claimText])

/** Check every repo in the manifest and count its findings against the labels. */
export async function benchmark(options: { repos: Entry[]; labels: Label[]; openRepo: OpenRepo; date?: string }): Promise<BenchResult> {
  const labels = new Map(options.labels.map((l) => [key(l.repo, l.file, l.claimType, l.claimText), l]))
  const used = new Set<string>()
  const read = new Set<string>()
  const unreachable: string[] = []
  const claimTypes: Record<string, ClaimTypeResult> = {}

  for (const entry of options.repos) {
    let findings: Finding[]
    try {
      findings = (await check(await options.openRepo(entry))).findings
    } catch {
      unreachable.push(entry.url)
      continue
    }
    read.add(entry.url)
    for (const finding of findings) {
      const numbers = (claimTypes[finding.claimType] ??= { findings: 0, stale: 0, notStale: 0, unsure: 0, unlabelled: 0, precision: null })
      numbers.findings++
      const k = key(entry.url, finding.file, finding.claimType, finding.claimText)
      const value = labels.get(k)?.label
      if (value) used.add(k)
      if (value === 'stale') numbers.stale++
      else if (value === 'not-stale') numbers.notStale++
      else if (value === 'unsure') numbers.unsure++
      else numbers.unlabelled++
    }
  }

  const sorted: Record<string, ClaimTypeResult> = {}
  for (const name of Object.keys(claimTypes).sort()) {
    const numbers = claimTypes[name] as ClaimTypeResult
    const labelled = numbers.stale + numbers.notStale
    numbers.precision = labelled ? Math.round((numbers.stale / labelled) * 1000) / 10 : null
    sorted[name] = numbers
  }
  return {
    date: options.date ?? new Date().toISOString().slice(0, 10),
    engineVersion: ENGINE_VERSION,
    repos: options.repos.map(({ url, sha }) => ({ url, sha })),
    complete: Object.values(sorted).every((n) => n.unlabelled === 0),
    partial: unreachable.length > 0,
    unreachable,
    orphaned: options.labels.filter((l) => read.has(l.repo) && !used.has(key(l.repo, l.file, l.claimType, l.claimText))),
    claimTypes: sorted,
  }
}

type Parsed<T> = { success: true; data: T } | { success: false; error: string }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const isUrl = (value: unknown) => {
  if (typeof value !== 'string') return false
  try {
    return ['https:', 'http:'].includes(new URL(value).protocol)
  } catch {
    return false
  }
}

/** An array schema whose items pass `check`; check returns a problem or undefined. */
function arrayOf<T>(name: string, problemOf: (item: Record<string, unknown>) => string | undefined) {
  return {
    safeParse(value: unknown): Parsed<T[]> {
      if (!Array.isArray(value)) return { success: false, error: `${name} is not an array` }
      for (const [i, item] of value.entries()) {
        const problem = isObject(item) ? problemOf(item) : 'is not an object'
        if (problem) return { success: false, error: `${name} entry ${i + 1} ${problem}` }
      }
      return { success: true, data: value as T[] }
    },
  }
}

/** `repos.json`: every entry has a repo URL and a full 40-character commit SHA. */
export const manifestSchema = arrayOf<Entry>('repos.json', (e) => {
  if (!isUrl(e['url'])) return 'has no repo URL'
  if (typeof e['sha'] !== 'string' || !/^[0-9a-f]{40}$/.test(e['sha'])) return 'has no 40-character commit SHA'
  return undefined
})

const LABELS = new Set<unknown>(['stale', 'not-stale', 'unsure'])

/** `labels.json`: one label per finding, keyed by repo, file, claim type and claim text. */
export const labelsSchema = arrayOf<Label>('labels.json', (l) => {
  for (const field of ['repo', 'file', 'claimType', 'claimText']) if (typeof l[field] !== 'string') return `has no ${field}`
  return LABELS.has(l['label']) ? undefined : 'has a label other than stale, not-stale or unsure'
})

const percent = (value: number | null) => (value === null ? 'n/a' : `${value}%`)

/** The content of `docs/BENCHMARK.md`; the same result always gives the same text. */
export function renderBenchmark(result: BenchResult): string {
  const rows = Object.keys(result.claimTypes)
    .sort()
    .map((name) => {
      const n = result.claimTypes[name] as ClaimTypeResult
      return `| ${name} | ${n.findings} | ${n.stale} | ${n.notStale} | ${n.unsure} | ${n.unlabelled} | ${percent(n.precision)} |`
    })
  const unlabelled = Object.values(result.claimTypes).reduce((sum, n) => sum + n.unlabelled, 0)
  const state = [result.complete ? 'complete' : `incomplete (${unlabelled} unlabelled findings)`, ...(result.partial ? ['partial'] : [])]
  return [
    '# Benchmark',
    '',
    'Generated by `pnpm bench`; do not edit by hand. Precision is over stale and not-stale labels; unsure labels are counted and left out.',
    '',
    `- Date: ${result.date}`,
    `- Engine version: ${result.engineVersion}`,
    `- Result: ${state.join(', ')}`,
    `- Orphaned labels: ${result.orphaned.length}`,
    '',
    '## Claim types',
    '',
    '| Claim type | Findings | Stale | Not stale | Unsure | Unlabelled | Precision |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
    '## Repos',
    '',
    ...result.repos.map((r) => `- ${r.url} @ ${r.sha}${result.unreachable.includes(r.url) ? ' (unreachable, left out)' : ''}`),
    '',
  ].join('\n')
}

/** Open a manifest entry with a shallow git fetch of its pinned SHA into a temp folder; never inside the repo. */
export function gitOpenRepo(made: string[]): OpenRepo {
  return (entry) => {
    const dir = mkdtempSync(join(tmpdir(), 'unstale-bench-'))
    made.push(dir)
    const git = (...args: string[]) => {
      const done = spawnSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28 })
      if (done.status !== 0) throw new Error(`git ${args[0]} failed for ${entry.url}: ${done.stderr.trim()}`)
      return done.stdout
    }
    git('init', '-q')
    git('fetch', '-q', '--depth', '1', entry.url, entry.sha)
    git('checkout', '-q', 'FETCH_HEAD')
    const files = git('ls-files', '-z').split('\0').filter(Boolean)
    return {
      listFiles: async () => files,
      readFile: async (path) => readFileSync(join(dir, path), 'utf8'),
      isIgnored: async () => false,
    }
  }
}

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'))

/** `pnpm bench`: check the benchmark set and print per claim type numbers; exit 1 when incomplete. `--write <file>` writes BENCHMARK.md. */
export async function run(
  argv: string[],
  options: { cwd?: string; openRepo?: OpenRepo; date?: string } = {},
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const cwd = options.cwd ?? process.cwd()
  const at = argv.indexOf('--write')
  const write = at < 0 ? undefined : argv[at + 1]
  let repos: Entry[]
  let labels: Label[]
  try {
    const manifest = manifestSchema.safeParse(readJson(join(cwd, 'repos.json')))
    if (!manifest.success) throw new Error(manifest.error)
    const labelled = labelsSchema.safeParse(readJson(join(cwd, 'labels.json')))
    if (!labelled.success) throw new Error(labelled.error)
    repos = manifest.data
    labels = labelled.data
  } catch (error) {
    return { exitCode: 2, stdout: '', stderr: `bench: ${error instanceof Error ? error.message : String(error)} (repos.json, labels.json in ${cwd})\n` }
  }

  const made: string[] = []
  let result: BenchResult
  try {
    result = await benchmark({ repos, labels, openRepo: options.openRepo ?? gitOpenRepo(made), ...(options.date ? { date: options.date } : {}) })
  } finally {
    for (const dir of made) rmSync(dir, { recursive: true, force: true })
  }

  const out = ['claim type      findings  stale  precision  unlabelled  unsure']
  for (const [name, n] of Object.entries(result.claimTypes)) {
    out.push(`${name.padEnd(15)} ${String(n.findings).padStart(8)}  ${String(n.stale).padStart(5)}  ${percent(n.precision).padStart(9)}  ${String(n.unlabelled).padStart(10)}  ${String(n.unsure).padStart(6)}`)
  }
  for (const url of result.unreachable) out.push(`unreachable, left out: ${url}`)
  for (const l of result.orphaned) out.push(`orphaned label: ${l.repo} ${l.file} ${l.claimType} ${l.claimText}`)
  for (const p of checkEvidenceStrength(result).problems) {
    out.push(`strength: ${p.claimType} is ${p.strength} in the engine; the numbers allow ${p.allowed}`)
  }
  out.push(`result: ${result.complete ? 'complete' : 'incomplete'}${result.partial ? ', partial' : ''}`)
  if (write) writeFileSync(resolve(cwd, write), renderBenchmark(result))
  return { exitCode: result.complete ? 0 : 1, stdout: out.join('\n') + '\n', stderr: '' }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await run(process.argv.slice(2))
  process.stdout.write(result.stdout)
  process.stderr.write(result.stderr)
  process.exitCode = result.exitCode
}
