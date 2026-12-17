import { checkCommandLine, isCommandLine } from './check/command.js'
import { checkDependency, dependencyClaim } from './check/dependency.js'
import { checkEnvVar, envVarClaim, envVarsInShell } from './check/env-var.js'
import { checkLink } from './check/link.js'
import { checkPath } from './check/path.js'
import type { ExtractedClaim, Skip } from './extract.js'
import type { RepoSource } from './repo-source.js'

export type FindingClaimType = 'path' | 'link' | 'command' | 'dependency' | 'envVar' | 'packageManager'

export interface Finding {
  file: string
  line: number
  claimType: FindingClaimType
  claimText: string
  evidenceStrength: 'proven' | 'likely'
  reason: string
  suggestion?: string
}

export interface Manifest {
  path: string
  dir: string
  name?: string
  scripts: Set<string>
  dependencies: Set<string>
}

/** What every check reads the repo through, and where it records findings and skips. */
export interface Context {
  files: string[]
  fileSet: Set<string>
  dirs: Set<string>
  isIgnored(path: string): Promise<boolean>
  read(path: string): Promise<string | undefined>
  lineOf(claim: ExtractedClaim): Promise<string>
  manifests(): Promise<Manifest[]>
  find(claim: ExtractedClaim, fields: Omit<Finding, 'file' | 'line' | 'suggestion'> & { suggestion?: string | undefined }): void
  skip(claim: ExtractedClaim, reason: string): void
}

/** The folder a repo path is in, '' at the root. */
export const dirOf = (path: string) => path.split('/').slice(0, -1).join('/')

/** Join and normalize repo paths; undefined when the result leaves the repo root. */
export function joinPath(base: string, path: string): string | undefined {
  const parts = path.startsWith('/') ? [] : base.split('/').filter(Boolean)
  for (const part of path.split('/')) {
    if (part === '..') {
      if (parts.pop() === undefined) return undefined
    } else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/')
}

/** Edit distance with adjacent transpositions (optimal string alignment). */
export function distance(a: string, b: string): number {
  const rows: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i])
  for (let j = 1; j <= b.length; j++) (rows[0] as number[])[j] = j
  for (let i = 1; i <= a.length; i++) {
    const row = rows[i] as number[]
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      const prev = rows[i - 1] as number[]
      let best = Math.min((prev[j] as number) + 1, (row[j - 1] as number) + 1, (prev[j - 1] as number) + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, ((rows[i - 2] as number[])[j - 2] as number) + 1)
      row[j] = best
    }
  }
  return (rows[a.length] as number[])[b.length] as number
}

/** The single option one edit away from the target, if exactly one is. */
export function oneEditAway(target: string, options: Iterable<string>): string | undefined {
  const near = new Set<string>()
  for (const option of options) if (option !== target && distance(option, target) <= 1) near.add(option)
  return near.size === 1 ? [...near][0] : undefined
}

const readJson = (text: string | undefined): Record<string, unknown> | undefined => {
  try {
    const value: unknown = JSON.parse(text ?? '')
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}
const keys = (value: unknown) => (value && typeof value === 'object' ? Object.keys(value) : [])

/** Check extracted claims against the repo source: stale claims become findings, unverifiable ones skips. */
export async function findStale(repo: RepoSource, claims: ExtractedClaim[]): Promise<{ findings: Finding[]; skips: Skip[] }> {
  const files = await repo.listFiles()
  const fileSet = new Set(files)
  const dirs = new Set<string>()
  for (const file of files) for (let dir = dirOf(file); dir && !dirs.has(dir); dir = dirOf(dir)) dirs.add(dir)

  const ignored = new Map<string, Promise<boolean>>()
  const contents = new Map<string, Promise<string | undefined>>()
  let manifests: Promise<Manifest[]> | undefined
  const findings: Finding[] = []
  const skips: Skip[] = []

  const ctx: Context = {
    files,
    fileSet,
    dirs,
    isIgnored(path) {
      let result = ignored.get(path)
      if (!result) ignored.set(path, (result = repo.isIgnored(path).catch(() => false)))
      return result
    },
    read(path) {
      let result = contents.get(path)
      if (!result) contents.set(path, (result = repo.readFile(path).catch(() => undefined)))
      return result
    },
    async lineOf(claim) {
      const text = await ctx.read(claim.file)
      return text?.replace(/\r\n?/g, '\n').split('\n')[claim.line - 1] ?? ''
    },
    manifests() {
      manifests ??= (async () => {
        const found: Manifest[] = []
        for (const path of files) {
          if (path !== 'package.json' && !path.endsWith('/package.json')) continue
          if (await ctx.isIgnored(path)) continue
          const json = readJson(await ctx.read(path))
          if (!json) continue
          const dependencies = new Set<string>()
          for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
            for (const name of keys(json[field])) dependencies.add(name)
          }
          found.push({
            path,
            dir: dirOf(path),
            ...(typeof json['name'] === 'string' ? { name: json['name'] } : {}),
            scripts: new Set(keys(json['scripts'])),
            dependencies,
          })
        }
        return found
      })()
      return manifests
    },
    find(claim, fields) {
      const { suggestion, ...rest } = fields
      findings.push({ file: claim.file, line: claim.line, ...rest, ...(suggestion === undefined ? {} : { suggestion }) })
    },
    skip(claim, reason) {
      skips.push({ file: claim.file, line: claim.line, reason })
    },
  }

  for (const claim of claims) {
    if (claim.source === 'link') {
      await checkLink(ctx, claim)
    } else if (claim.source === 'command') {
      await checkCommandLine(ctx, claim)
      for (const name of envVarsInShell(claim.text)) await checkEnvVar(ctx, claim, name)
    } else if (claim.source === 'import') {
      await checkPath(ctx, claim)
    } else if (isCommandLine(claim.text)) {
      await checkCommandLine(ctx, claim)
    } else {
      const dependency = dependencyClaim(claim.text)
      const envVar = envVarClaim(claim.text)
      if (dependency) await checkDependency(ctx, claim, dependency)
      else if (envVar) await checkEnvVar(ctx, claim, envVar)
      else await checkPath(ctx, claim)
    }
  }
  return { findings, skips }
}
