import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

import {
  check as engineCheck,
  extractDoc,
  UNMEASURED,
  type ExtractedClaim,
  type Finding,
  type RepoSource,
  type Skip,
} from '../../../packages/engine/src/index.js'
import { findStale } from '../../../packages/engine/src/finding.js'
import { type Config, ignoreMatcher, parseConfig } from './config.js'
import { diskSource, gitRoot } from './disk-source.js'

export interface CheckResult {
  agentDocs: string[]
  findings: Finding[]
  skips: Skip[]
  suppressed: number
  notes: string[]
  /** The repo root, real path; every finding's file is relative to it. */
  root: string
  /** True when the repo root is a git work tree. */
  git: boolean
}

export class UsageError extends Error {}

const real = (path: string) => {
  try {
    return realpathSync(path)
  } catch {
    throw new UsageError(`no such folder: ${path}`)
  }
}

const IGNORE_LINE = /^\s*<!--\s*unstale-ignore\s*-->\s*$/
const IGNORE_FILE = /<!--\s*unstale-ignore-file\s*-->/

/** Split findings into kept and suppressed by `<!-- unstale-ignore -->` (next line) and `<!-- unstale-ignore-file -->` (whole doc). */
async function suppress(repo: RepoSource, findings: Finding[]): Promise<{ kept: Finding[]; suppressed: number }> {
  const docs = new Map<string, string[]>()
  const linesOf = async (file: string) => {
    let lines = docs.get(file)
    if (!lines) {
      lines = await repo.readFile(file).then(
        (text) => text.replace(/\r\n?/g, '\n').split('\n'),
        () => [],
      )
      docs.set(file, lines)
    }
    return lines
  }
  const kept: Finding[] = []
  let suppressed = 0
  for (const finding of findings) {
    const lines = await linesOf(finding.file)
    const previous = lines[finding.line - 2]
    if (lines.some((l) => IGNORE_FILE.test(l)) || (previous !== undefined && IGNORE_LINE.test(previous))) suppressed++
    else kept.push(finding)
  }
  return { kept, suppressed }
}

function readConfig(root: string): Config {
  const path = join(root, '.unstale.yml')
  return existsSync(path) ? parseConfig(readFileSync(path, 'utf8')) : { ignore: [], claimTypes: {}, entryDocs: [] }
}

/** Check the repo that holds `dir` (or `cwd`); an explicit `dir` narrows which agent docs are reported. */
export async function runCheck(cwd: string, dir?: string): Promise<CheckResult> {
  const start = real(resolve(cwd, dir ?? '.'))
  const top = gitRoot(start)
  const root = top ? real(top) : dir === undefined ? start : real(cwd)
  const notes = top ? [] : ['gitignore rules are unavailable: not a git repo']
  const config = readConfig(root)
  const repo = diskSource(root, { git: Boolean(top), extraIgnored: ignoreMatcher(config.ignore) })
  // Unmeasured claim types are off unless `.unstale.yml` turns them on (REQ-031).
  const turnedOnTypes = UNMEASURED.filter((type) => config.claimTypes[type] === true)
  const report = await engineCheck(repo, { turnedOn: turnedOnTypes })

  // Entry docs added in `.unstale.yml` that discovery did not find.
  const listed = new Set(await repo.listFiles())
  const extra: string[] = []
  for (const doc of config.entryDocs.map((d) => d.replace(/^\.?\//, ''))) {
    if (listed.has(doc) && !report.agentDocs.includes(doc) && !extra.includes(doc) && !(await repo.isIgnored(doc))) extra.push(doc)
  }
  const claims: ExtractedClaim[] = []
  for (const doc of extra) {
    const extracted = extractDoc(await repo.readFile(doc), doc)
    claims.push(...extracted.claims, ...extracted.codeImports)
  }
  const added = claims.length ? await findStale(repo, claims, turnedOnTypes) : { findings: [], skips: [] }

  const scope = dir === undefined ? '' : relative(root, start).split(sep).join('/')
  if (scope.startsWith('..')) throw new UsageError(`${dir} is outside the repo root`)
  const inScope = (file: string) => !scope || file === scope || file.startsWith(`${scope}/`)
  const turnedOn = (finding: Finding) => config.claimTypes[finding.claimType] !== false

  const { kept, suppressed } = await suppress(
    repo,
    [...report.findings, ...added.findings].filter((f) => inScope(f.file) && turnedOn(f)),
  )
  return {
    agentDocs: [...report.agentDocs, ...extra].filter(inScope),
    findings: kept,
    skips: [...report.skips, ...added.skips].filter((s) => inScope(s.file)),
    suppressed,
    notes,
    root,
    git: Boolean(top),
  }
}
