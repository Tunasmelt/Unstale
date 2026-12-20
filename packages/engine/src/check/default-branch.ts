import type { ExtractedClaim } from '../extract.js'
import type { Context } from '../finding.js'

/** Names a doc uses for a repo's default branch; only these are checked. */
const DEFAULT_NAMES = new Set(['main', 'master', 'trunk', 'develop', 'development', 'dev'])
const SUBCOMMANDS = new Set(['checkout', 'switch', 'merge', 'rebase', 'pull', 'push', 'reset', 'diff', 'log'])
const CREATES = new Set(['-b', '-B', '-c', '-C', '--orphan', '--create', '--force-create'])

/** The default-branch names a `git` command's words point at. */
export function branchNames(words: string[]): string[] {
  if (words[0] !== 'git') return []
  const index = words.findIndex((word, i) => i > 0 && SUBCOMMANDS.has(word))
  if (index < 0) return []
  const rest = words.slice(index + 1)
  if (rest.some((word) => CREATES.has(word)) || rest.includes('--')) return []
  const names = new Set<string>()
  for (const word of rest) {
    if (word.startsWith('-')) continue
    for (const part of word.split(/\.{2,3}|:/)) {
      const bare = part.replace(/^\+/, '').split('/').pop() ?? ''
      if (DEFAULT_NAMES.has(bare)) names.add(bare)
    }
  }
  return [...names]
}

export async function checkDefaultBranch(ctx: Context, claim: ExtractedClaim, words: string[]): Promise<void> {
  const names = branchNames(words)
  if (!names.length) return
  const branches = await ctx.branches()
  const text = words.join(' ')
  if (!branches) {
    ctx.skip(claim, `branch in "${text}" not checked: branch names are unavailable in the repo source`)
    return
  }
  if (branches.shallow || !branches.hasRemote) {
    ctx.skip(claim, `branch in "${text}" not checked: ${branches.shallow ? 'shallow clone' : 'no remote'}`)
    return
  }
  const all = new Set([...branches.local, ...branches.remote.map((name) => name.split('/').slice(1).join('/'))])
  const present = [...all].filter((name) => DEFAULT_NAMES.has(name))
  for (const name of names) {
    if (all.has(name)) continue
    ctx.find(claim, {
      claimType: 'defaultBranch',
      claimText: text,
      evidenceStrength: 'likely',
      reason: `no local or remote branch ${name}`,
      suggestion: present.length === 1 ? present[0] : undefined,
    })
  }
}
