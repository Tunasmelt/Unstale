import type { ExtractedClaim } from '../extract.js'
import { dirOf, joinPath, type Context } from '../finding.js'

/** Half-open version intervals [lo, hi), versions encoded as integers. */
interface Interval {
  lo: number
  hi: number
}
export type Range = Interval[]

const encode = (major: number, minor = 0, patch = 0) => major * 1e10 + minor * 1e5 + patch
const ALL: Interval = { lo: 0, hi: Infinity }
const PARTIAL = /^v?(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:[-+][\w.-]*)?$/

/** The lowest version and the first version above an x-range such as `18`, `18.2` or `18.2.3`. */
function bounds(text: string): { lo: number; hi: number; parts: number[] } | undefined {
  const match = PARTIAL.exec(text)
  if (!match) return undefined
  const parts: number[] = []
  for (const part of match.slice(1, 4)) {
    if (part === undefined || /[xX*]/.test(part)) break
    parts.push(Number(part))
  }
  const [major, minor, patch] = parts
  if (major === undefined) return { lo: 0, hi: Infinity, parts }
  if (minor === undefined) return { lo: encode(major), hi: encode(major + 1), parts }
  if (patch === undefined) return { lo: encode(major, minor), hi: encode(major, minor + 1), parts }
  return { lo: encode(major, minor, patch), hi: encode(major, minor, patch) + 1, parts }
}

function comparator(token: string): Interval | undefined {
  if (token === '*' || token === 'x' || token === 'X') return ALL
  const [, op = '', rest = ''] = /^(>=|<=|[<>=^~])?(.*)$/.exec(token) ?? []
  const b = bounds(rest)
  if (!b) return undefined
  const [major = 0, minor, patch] = b.parts
  switch (op) {
    case '>=':
      return { lo: b.lo, hi: Infinity }
    case '>':
      return { lo: b.hi, hi: Infinity }
    case '<':
      return { lo: 0, hi: b.lo }
    case '<=':
      return { lo: 0, hi: b.hi }
    case '^': {
      if (!b.parts.length) return ALL
      const hi =
        major > 0 || minor === undefined ? encode(major + 1) : minor > 0 || patch === undefined ? encode(0, minor + 1) : encode(0, 0, (patch ?? 0) + 1)
      return { lo: b.lo, hi }
    }
    case '~':
      if (!b.parts.length) return ALL
      return { lo: b.lo, hi: minor === undefined ? encode(major + 1) : encode(major, minor + 1) }
    default:
      return { lo: b.lo, hi: b.hi }
  }
}

/** A semver range (`>=18 <21 || 22`, `^19.0.0`, `1 - 2`), or undefined when the text is not one. */
export function parseRange(text: string): Range | undefined {
  const range: Range = []
  for (const part of text.trim().split('||')) {
    const hyphen = /^\s*(\S+)\s+-\s+(\S+)\s*$/.exec(part)
    if (hyphen) {
      const from = bounds(hyphen[1] ?? '')
      const to = bounds(hyphen[2] ?? '')
      if (!from || !to) return undefined
      range.push({ lo: from.lo, hi: to.hi })
      continue
    }
    const tokens = part.trim().replace(/(>=|<=|[<>=^~])\s+/g, '$1').split(/\s+/).filter(Boolean)
    if (!tokens.length) return undefined
    let current: Interval = ALL
    for (const token of tokens) {
      const next = comparator(token)
      if (!next) return undefined
      current = { lo: Math.max(current.lo, next.lo), hi: Math.min(current.hi, next.hi) }
    }
    range.push(current)
  }
  return range
}

const EXACT = /^v?=?\s*(\d+)\.(\d+)\.(\d+)$/

/**
 * Whether the repo's version setting allows the doc's range. A pinned version (`18.17.0`) must be in the doc's
 * range; a range must hold every version the doc's range allows (EC-31).
 */
export function allows(repoText: string, repo: Range, doc: Range): boolean {
  const exact = EXACT.exec(repoText.trim())
  if (exact) {
    const point = encode(Number(exact[1]), Number(exact[2]), Number(exact[3]))
    return doc.some(({ lo, hi }) => lo <= point && point < hi)
  }
  const merged: Interval[] = []
  for (const interval of [...repo].filter(({ lo, hi }) => lo < hi).sort((a, b) => a.lo - b.lo)) {
    const last = merged[merged.length - 1]
    if (last && interval.lo <= last.hi) last.hi = Math.max(last.hi, interval.hi)
    else merged.push({ ...interval })
  }
  return doc.filter(({ lo, hi }) => lo < hi).every((d) => merged.some((r) => r.lo <= d.lo && d.hi <= r.hi))
}

interface VersionClaim {
  tool: string
  range: string
  text: string
}

const unquote = (word: string) => word.replace(/^["'`(]+|["'`),;]+$/g, '')

/** The tool and package versions a code text names: `nvm use 18`, `node@20`, `react@17`, `python3.11`. */
export function versionClaims(text: string): VersionClaim[] {
  const found: VersionClaim[] = []
  const words = text.trim().split(/\s+/).map(unquote)
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? ''
    if (word === 'nvm' && (words[i + 1] === 'use' || words[i + 1] === 'install') && words[i + 2]) {
      const range = words[i + 2] as string
      if (parseRange(range)) found.push({ tool: 'node', range, text: `nvm ${words[i + 1]} ${range}` })
      i += 2
      continue
    }
    const at = /^(@?[A-Za-z0-9][\w.-]*(?:\/[A-Za-z0-9][\w.-]*)?)@(\S+)$/.exec(word)
    if (at && parseRange(at[2] as string)) {
      found.push({ tool: (at[1] as string).toLowerCase(), range: at[2] as string, text: word })
      continue
    }
    const python = /^python(\d+(?:\.\d+)+)$/.exec(word)
    if (python) found.push({ tool: 'python', range: python[1] as string, text: word })
  }
  return found
}

const MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun'])
const readJson = (text: string | undefined): Record<string, unknown> | undefined => {
  try {
    const value: unknown = JSON.parse(text ?? '')
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}
const field = (value: unknown, key: string) =>
  value && typeof value === 'object' && typeof (value as Record<string, unknown>)[key] === 'string' ? ((value as Record<string, unknown>)[key] as string) : undefined

/** The repo's version settings for a tool: where each is and what it says. */
async function settings(ctx: Context, claim: ExtractedClaim, tool: string): Promise<{ where: string; value: string }[] | 'package'> {
  const found: { where: string; value: string }[] = []
  const firstLine = async (path: string) => (await ctx.read(path))?.split(/\r?\n/)[0]?.trim()
  const toolVersions = async (names: string[]) => {
    const text = await ctx.read('.tool-versions')
    for (const line of text?.split(/\r?\n/) ?? []) {
      const [name = '', value] = line.trim().split(/\s+/)
      if (names.includes(name) && value) found.push({ where: `.tool-versions ${name}`, value })
    }
  }
  const manifests = (await ctx.manifests()).map((manifest) => manifest.path)
  const above: string[] = []
  for (let dir: string | undefined = dirOf(claim.file); dir !== undefined; dir = dir ? dirOf(dir) : undefined) {
    const path = joinPath(dir, 'package.json')
    if (path !== undefined && manifests.includes(path)) above.push(path)
  }
  if (tool === 'node' || tool === 'nodejs') {
    for (const file of ['.nvmrc', '.node-version']) {
      const value = ctx.fileSet.has(file) ? await firstLine(file) : undefined
      if (value) found.push({ where: file, value })
    }
    await toolVersions(['node', 'nodejs'])
    for (const path of above) {
      const value = field(readJson(await ctx.read(path))?.['engines'], 'node')
      if (value) found.push({ where: `${path} engines.node`, value })
    }
    return found
  }
  if (tool === 'python') {
    const value = ctx.fileSet.has('.python-version') ? await firstLine('.python-version') : undefined
    if (value) found.push({ where: '.python-version', value })
    await toolVersions(['python'])
    return found
  }
  if (MANAGERS.has(tool)) {
    for (const path of above) {
      const json = readJson(await ctx.read(path))
      const manager = typeof json?.['packageManager'] === 'string' ? (json['packageManager'] as string) : ''
      const [name, version] = manager.split('@')
      if (name === tool && version) found.push({ where: `${path} packageManager`, value: version.replace(/\+.*$/, '') })
      const engine = field(json?.['engines'], tool)
      if (engine) found.push({ where: `${path} engines.${tool}`, value: engine })
    }
    await toolVersions([tool])
    return found
  }
  return 'package'
}

export async function checkToolVersion(ctx: Context, claim: ExtractedClaim): Promise<void> {
  for (const { tool, range, text } of versionClaims(claim.text)) {
    const doc = parseRange(range)
    if (!doc) continue
    const found = await settings(ctx, claim, tool)
    let conflict: { where: string; value: string } | undefined
    if (found === 'package') {
      // A package: stale only when every manifest that declares it forbids what the doc allows.
      const declared: { where: string; value: string }[] = []
      for (const manifest of await ctx.manifests()) {
        const json = readJson(await ctx.read(manifest.path))
        for (const kind of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
          const value = field(json?.[kind], tool)
          if (value && parseRange(value)) declared.push({ where: `${manifest.path} ${kind}`, value })
        }
      }
      const forbidding = declared.filter(({ value }) => !allows(value, parseRange(value) as Range, doc))
      if (declared.length && forbidding.length === declared.length) conflict = forbidding[0]
    } else {
      conflict = found.find(({ value }) => {
        const repo = parseRange(value)
        return repo !== undefined && !allows(value, repo, doc)
      })
    }
    if (!conflict) continue
    ctx.find(claim, {
      claimType: 'toolVersion',
      claimText: text,
      evidenceStrength: 'likely',
      reason: `${conflict.where} is ${conflict.value}, which forbids versions of ${tool} that ${range} allows`,
    })
  }
}
