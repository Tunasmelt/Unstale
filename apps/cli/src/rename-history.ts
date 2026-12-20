import { git } from './disk-source.js'

/** Every path git saw renamed, mapped to its newest new name; empty outside a git repo. */
export function renameHistory(root: string): Map<string, string> {
  const renames = new Map<string, string>()
  const result = git(root, ['log', '-M', '--diff-filter=R', '--name-status', '--format=', '-z', '--no-color'])
  if (!result || result.status !== 0) return renames
  const tokens = result.stdout.split('\0').map((token) => token.replace(/^\n+/, ''))
  for (let i = 0; i < tokens.length; i++) {
    if (!/^R\d*$/.test(tokens[i] ?? '')) continue
    const from = tokens[i + 1]
    const to = tokens[i + 2]
    i += 2
    // The log is newest first: the first rename of a path is its latest.
    if (from && to && !renames.has(from)) renames.set(from, to)
  }
  return renames
}

/** The path a renamed path lives at now: follow renames until one exists. */
export function followRename(renames: Map<string, string>, path: string, exists: (path: string) => boolean): string | undefined {
  const seen = new Set<string>()
  let current = path
  for (let next = renames.get(current); next !== undefined && !seen.has(next); next = renames.get(current)) {
    seen.add(next)
    current = next
    if (exists(current)) return current
  }
  return undefined
}
