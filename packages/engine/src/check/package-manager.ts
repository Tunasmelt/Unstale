import type { ExtractedClaim } from '../extract.js'
import type { Context } from '../finding.js'
import { STRENGTH } from '../strength.js'

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun'
export const MANAGERS = new Set<string>(['npm', 'pnpm', 'yarn', 'bun'])

const LOCKFILES: Record<string, PackageManager> = {
  'package-lock.json': 'npm',
  'npm-shrinkwrap.json': 'npm',
  'pnpm-lock.yaml': 'pnpm',
  'yarn.lock': 'yarn',
  'bun.lockb': 'bun',
  'bun.lock': 'bun',
}

/** Lockfiles in the repo source that no gitignore rule covers. */
async function lockfiles(ctx: Context): Promise<{ path: string; manager: PackageManager }[]> {
  const found: { path: string; manager: PackageManager }[] = []
  for (const path of ctx.files) {
    const manager = LOCKFILES[path.split('/').pop() ?? '']
    if (manager && !(await ctx.isIgnored(path))) found.push({ path, manager })
  }
  return found
}

/** The same command for another package manager. */
export function translate(tokens: string[], to: PackageManager): string {
  const [, sub, ...rest] = tokens
  if (sub === 'ci') return to === 'npm' ? 'npm ci' : `${to} install --frozen-lockfile`
  const packages = rest.filter((token) => !token.startsWith('-'))
  if ((sub === 'install' || sub === 'i' || sub === 'add') && packages.length) {
    return [to, to === 'npm' ? 'install' : 'add', ...rest].join(' ')
  }
  if (sub === 'i') return [to, 'install', ...rest].join(' ')
  return [to, ...tokens.slice(1)].join(' ')
}

/** A command line run with a package manager other than the one the repo's single lockfile belongs to. */
export async function checkPackageManager(ctx: Context, claim: ExtractedClaim, tokens: string[], text: string): Promise<void> {
  const manager = tokens[0] as PackageManager
  if (!(await ctx.manifests()).length) {
    ctx.skip(claim, `package manager of "${text}" not checked: no package.json in the repo source`)
    return
  }
  const locks = await lockfiles(ctx)
  if (locks.length !== 1) {
    const why = locks.length ? `${locks.length} lockfiles (${locks.map((lock) => lock.path).join(', ')})` : 'no lockfile'
    ctx.skip(claim, `package manager of "${text}" not checked: the repo source has ${why}`)
    return
  }
  const [lock] = locks
  if (!lock || lock.manager === manager) return
  ctx.find(claim, {
    claimType: 'packageManager',
    claimText: text,
    evidenceStrength: STRENGTH.packageManager,
    reason: `the repo's only lockfile is ${lock.path}, which belongs to ${lock.manager}, not ${manager}`,
    suggestion: translate(tokens, lock.manager),
  })
}
