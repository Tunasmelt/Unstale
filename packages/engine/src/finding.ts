import { checkMcpTool, checkSlashCommand, mcpToolClaims, slashCommandClaim } from './check/agent-wiring.js'
import { checkCiBacking, claimsCiBacking } from './check/ci-backing.js'
import { checkCliFlag, commandWords } from './check/cli-flag.js'
import { checkCodeBlockImport } from './check/code-block-import.js'
import { checkCommandLine, isCommandLine } from './check/command.js'
import { checkConfigKey, configKeyClaim } from './check/config-key.js'
import { checkDefaultBranch } from './check/default-branch.js'
import { checkDependency, dependencyClaim } from './check/dependency.js'
import { checkEnvVar, envVarClaim, envVarsInShell } from './check/env-var.js'
import { checkLink } from './check/link.js'
import { checkPath } from './check/path.js'
import { checkQualifiedSymbol, qualifiedSymbolClaim } from './check/qualified-symbol.js'
import { checkReplacedTool } from './check/replaced-tool.js'
import { checkToolVersion } from './check/tool-version.js'
import type { ExtractedClaim, Skip } from './extract.js'
import type { Branches, RepoSource } from './repo-source.js'

/** Claim types with no benchmark result yet: off unless turned on (REQ-031). */
export const UNMEASURED = [
  'cliFlag',
  'configKey',
  'qualifiedSymbol',
  'agentWiring',
  'ciBacking',
  'defaultBranch',
  'toolVersion',
  'codeBlockImport',
  'replacedTool',
] as const
export type UnmeasuredClaimType = (typeof UNMEASURED)[number]

export type FindingClaimType = 'path' | 'link' | 'command' | 'dependency' | 'envVar' | 'packageManager' | UnmeasuredClaimType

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
  /** Command names its `bin` field installs. */
  bins: Set<string>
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
  branches(): Promise<Branches | undefined>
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
export async function findStale(
  repo: RepoSource,
  claims: ExtractedClaim[],
  turnedOn: Iterable<string> = [],
): Promise<{ findings: Finding[]; skips: Skip[] }> {
  const on = new Set(turnedOn)
  const files = await repo.listFiles()
  const fileSet = new Set(files)
  const dirs = new Set<string>()
  for (const file of files) for (let dir = dirOf(file); dir && !dirs.has(dir); dir = dirOf(dir)) dirs.add(dir)

  const ignored = new Map<string, Promise<boolean>>()
  const contents = new Map<string, Promise<string | undefined>>()
  let manifests: Promise<Manifest[]> | undefined
  let branches: Promise<Branches | undefined> | undefined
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
            bins: binNames(json),
          })
        }
        return found
      })()
      return manifests
    },
    branches() {
      branches ??= repo.branches ? repo.branches().catch(() => undefined) : Promise.resolve(undefined)
      return branches
    },
    find(claim, fields) {
      const { suggestion, ...rest } = fields
      findings.push({ file: claim.file, line: claim.line, ...rest, ...(suggestion === undefined ? {} : { suggestion }) })
    },
    skip(claim, reason) {
      skips.push({ file: claim.file, line: claim.line, reason })
    },
  }

  /** The unmeasured checks of a command claim, each only when turned on. */
  const commandChecks = async (claim: ExtractedClaim, isCommand: boolean) => {
    for (const words of commandWords(claim.text)) {
      if (on.has('cliFlag')) await checkCliFlag(ctx, claim, words)
      if (on.has('defaultBranch')) await checkDefaultBranch(ctx, claim, words)
      if (on.has('replacedTool')) await checkReplacedTool(ctx, claim, words, isCommand)
    }
    if (on.has('toolVersion')) await checkToolVersion(ctx, claim)
    if (isCommand && on.has('ciBacking') && (await claimsCiBacking(ctx, claim))) await checkCiBacking(ctx, claim, claim.text)
  }

  for (const claim of claims) {
    if (claim.source === 'codeImport') {
      if (on.has('codeBlockImport')) await checkCodeBlockImport(ctx, claim)
    } else if (claim.source === 'link') {
      await checkLink(ctx, claim)
    } else if (claim.source === 'command') {
      await checkCommandLine(ctx, claim)
      for (const name of envVarsInShell(claim.text)) await checkEnvVar(ctx, claim, name)
      await commandChecks(claim, true)
    } else if (claim.source === 'import') {
      await checkPath(ctx, claim)
    } else {
      const slash = slashCommandClaim(claim.text)
      const qualified = qualifiedSymbolClaim(claim.text)
      const configKey = configKeyClaim(claim.text)
      if (slash !== undefined || isRoute(claim.text)) {
        // A slash command or a URL route, not a repo path.
        if (slash !== undefined && on.has('agentWiring')) await checkSlashCommand(ctx, claim, slash)
      } else if (isCommandLine(claim.text)) {
        await checkCommandLine(ctx, claim)
      } else if (qualified) {
        if (on.has('qualifiedSymbol')) await checkQualifiedSymbol(ctx, claim, qualified)
      } else {
        const dependency = dependencyClaim(claim.text)
        const envVar = envVarClaim(claim.text)
        if (dependency) await checkDependency(ctx, claim, dependency)
        else if (envVar) await checkEnvVar(ctx, claim, envVar)
        else await checkPath(ctx, claim)
        if (configKey && on.has('configKey')) await checkConfigKey(ctx, claim, configKey)
      }
      if (on.has('agentWiring')) for (const { token, server } of mcpToolClaims(claim.text)) await checkMcpTool(ctx, claim, token, server)
      await commandChecks(claim, isCommandLine(claim.text))
    }
  }
  return { findings, skips }
}

/** `/a/b` with no file extension at the end: a URL route, not a repo path. */
const isRoute = (text: string) => /^\/[\w-]+(?:\/[\w:{}-]*)*\/?$/.test(text.trim())

/** The command names a package.json `bin` field installs. */
function binNames(json: Record<string, unknown>): Set<string> {
  const bin = json['bin']
  if (typeof bin === 'string' && typeof json['name'] === 'string') return new Set([json['name'].split('/').pop() as string])
  return new Set(keys(bin))
}
