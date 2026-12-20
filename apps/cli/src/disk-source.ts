import { spawnSync } from 'node:child_process'
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { Branches, RepoSource } from '../../../packages/engine/src/index.js'

// Every git call turns off what could run repo code: hooks, fsmonitor, external helpers.
const SAFE = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'core.pager=cat']
const SKIP_DIRS = new Set(['.git', 'node_modules'])

/** Run git with repo code turned off; undefined when git fails to start. */
export function git(cwd: string, args: string[], input?: string): { status: number | null; stdout: string } | undefined {
  const result = spawnSync('git', [...SAFE, ...args], {
    cwd,
    encoding: 'utf8',
    input: input ?? '',
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat' },
  })
  if (result.error) return undefined
  return { status: result.status, stdout: result.stdout }
}

/** The git work tree root that holds this folder, or undefined when it is not in a git repo. */
export function gitRoot(start: string): string | undefined {
  const result = git(start, ['rev-parse', '--show-toplevel'])
  if (!result || result.status !== 0) return undefined
  return result.stdout.trim() || undefined
}

function walk(root: string, dir: string, out: string[]): void {
  let names: string[]
  try {
    names = readdirSync(join(root, dir))
  } catch {
    return
  }
  for (const name of names) {
    const stat = lstatSync(join(root, dir, name), { throwIfNoEntry: false })
    const path = dir ? `${dir}/${name}` : name
    // Symbolic links are listed, never followed, so a link loop cannot hang the walk.
    if (stat?.isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(root, path, out)
    } else if (stat?.isFile() || stat?.isSymbolicLink()) out.push(path)
  }
}

/** A repo source over a folder on disk; gitignore rules come from git when the folder is a git repo. */
export function diskSource(root: string, options: { git: boolean; extraIgnored?: (path: string) => boolean }): RepoSource {
  let files: string[] | undefined
  let ignored: Set<string> | undefined
  const list = () => {
    if (!files) {
      files = []
      walk(root, '', files)
      files.sort()
    }
    return files
  }
  const gitIgnored = () => {
    if (!ignored) {
      ignored = new Set()
      if (options.git) {
        const result = git(root, ['check-ignore', '--stdin', '-z'], list().join('\0'))
        if (result && result.status === 0) for (const path of result.stdout.split('\0')) if (path) ignored.add(path)
      }
    }
    return ignored
  }
  return {
    async listFiles() {
      return [...list()]
    },
    async readFile(path) {
      return readFileSync(join(root, ...path.split('/')), 'utf8')
    },
    async isIgnored(path) {
      if (options.extraIgnored?.(path)) return true
      const set = gitIgnored()
      if (set.has(path)) return true
      for (let i = path.indexOf('/'); i !== -1; i = path.indexOf('/', i + 1)) if (set.has(path.slice(0, i))) return true
      return false
    },
    async branches() {
      return options.git ? gitBranches(root) : undefined
    },
  }
}

/** Local and remote branch names from git; undefined when git cannot say. */
function gitBranches(root: string): Branches | undefined {
  const refs = git(root, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes'])
  const remotes = git(root, ['remote'])
  const shallow = git(root, ['rev-parse', '--is-shallow-repository'])
  if (!refs || refs.status !== 0 || !remotes || remotes.status !== 0 || !shallow || shallow.status !== 0) return undefined
  const local: string[] = []
  const remote: string[] = []
  for (const ref of refs.stdout.split('\n')) {
    if (ref.startsWith('refs/heads/')) local.push(ref.slice('refs/heads/'.length))
    else if (ref.startsWith('refs/remotes/') && !ref.endsWith('/HEAD')) remote.push(ref.slice('refs/remotes/'.length))
  }
  return { local, remote, hasRemote: remotes.stdout.trim() !== '', shallow: shallow.stdout.trim() === 'true' }
}
