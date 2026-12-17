import type { ExtractedClaim } from '../extract.js'
import { dirOf, joinPath, oneEditAway, type Context, type Manifest } from '../finding.js'
import { STRENGTH } from '../strength.js'
import { checkPackageManager, MANAGERS } from './package-manager.js'

/** Package manager commands that are not script runs. */
const BUILT_IN = new Set(
  (
    'install i add remove rm uninstall un ci update up upgrade upgrade-interactive exec dlx x create init publish ' +
    'unpublish link unlink ln outdated list ls ll why audit config c set get info view show pack prune rebuild rb ' +
    'store patch patch-commit import fetch env help login logout whoami version setup server workspaces bin root ' +
    'cache dedupe doctor fund explain pm deploy licenses self-update approve-builds catalog deprecate dist-tag ' +
    'owner team token profile search s docs bugs repo edit explore it cit install-test query sbom completion plugin ' +
    'node constraints dlx'
  ).split(' '),
)
/** npm runs a script only through these. */
const NPM_SCRIPT_RUNNERS: Record<string, string> = { test: 'test', t: 'test', tst: 'test', start: 'start', stop: 'stop', restart: 'restart' }
const VALUED_FLAGS = new Set(['--filter', '-F', '-C', '--dir', '--prefix', '--cwd', '--workspace', '--reporter', '--loglevel'])
const PATTERN = /[*{}!]|\.\.\./

export const isCommandLine = (text: string) => /^(?:npm|pnpm|yarn|bun|make)\s/.test(text.trim())

/** A command line split into its commands, with leading `VAR=value` assignments dropped. */
function segments(text: string): string[][] {
  return text
    .split(/\s*(?:&&|\|\||;|\|)\s*/)
    .map((part) => part.trim().split(/\s+/).filter(Boolean))
    .map((tokens) => {
      let start = 0
      while (/^[A-Za-z_]\w*=/.test(tokens[start] ?? '')) start++
      return tokens.slice(start)
    })
    .filter((tokens) => tokens.length)
}

export async function checkCommandLine(ctx: Context, claim: ExtractedClaim): Promise<void> {
  for (const tokens of segments(claim.text)) {
    const first = tokens[0] ?? ''
    // A `cd` moves every later command somewhere this check does not follow.
    if (first === 'cd') return
    const text = tokens.join(' ')
    if (MANAGERS.has(first)) {
      await checkScript(ctx, claim, tokens, text)
      await checkPackageManager(ctx, claim, tokens, text)
    } else if (first === 'make') await checkMake(ctx, claim, tokens, text)
  }
}

interface ScriptRun {
  script: string
  filter?: string | undefined
  dir?: string | undefined
  root?: boolean
}

/** The script a package manager command runs, or undefined when it runs none. */
function scriptRun(tokens: string[]): ScriptRun | undefined {
  const [manager, ...rest] = tokens
  const run: Partial<ScriptRun> = {}
  const positional: string[] = []
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i] ?? ''
    if (!token.startsWith('-') || positional.length >= 2) {
      positional.push(token)
      if (positional.length >= 3) break
      continue
    }
    const [flag = '', inline] = token.split(/=(.*)/s)
    const value = () => inline ?? rest[++i]
    if (flag === '-r' || flag === '--recursive' || flag === '--workspaces' || flag === '-ws') return undefined
    if (flag === '--filter' || flag === '-F') run.filter = value()
    else if (flag === '--workspace' || (flag === '-w' && manager === 'npm')) run.filter = value()
    else if (flag === '-w' || flag === '--workspace-root') run.root = true
    else if (flag === '-C' || flag === '--dir' || flag === '--prefix' || flag === '--cwd') run.dir = value()
    else if (VALUED_FLAGS.has(flag) && inline === undefined) i++
  }
  const [firstWord, secondWord, after] = positional
  let sub = firstWord
  let next = secondWord
  if (manager === 'yarn' && sub === 'workspace') {
    run.filter = next
    ;[sub, next] = [after, undefined]
    if (sub === 'run') return undefined
  }
  if (!sub) return undefined
  let script: string | undefined
  if (sub === 'run' || sub === 'run-script') script = next
  else if (manager === 'npm') script = NPM_SCRIPT_RUNNERS[sub]
  else if (BUILT_IN.has(sub) || (manager === 'bun' && (sub === 'test' || /[./]/.test(sub)))) script = undefined
  else script = sub
  return script ? { ...run, script } : undefined
}

/** The package.json a script run resolves to: its `--filter` or dir target, else the nearest one above the doc. */
function resolveManifest(manifests: Manifest[], doc: string, run: ScriptRun): Manifest | string {
  if (run.root) return manifests.find((manifest) => manifest.dir === '') ?? 'no package.json at the repo root'
  if (run.filter !== undefined) {
    if (PATTERN.test(run.filter)) return `filter ${run.filter} is a pattern`
    const path = joinPath('', run.filter.replace(/\/+$/, ''))
    const match =
      manifests.find((manifest) => manifest.name === run.filter) ??
      manifests.find((manifest) => manifest.dir === path && run.filter?.includes('/')) ??
      manifests.filter((manifest) => manifest.dir.split('/').pop() === run.filter).at(0)
    return match ?? `no package matches filter ${run.filter}`
  }
  if (run.dir !== undefined) {
    for (const base of [dirOf(doc), '']) {
      const dir = joinPath(base, run.dir)
      const match = manifests.find((manifest) => manifest.dir === dir)
      if (match) return match
    }
    return `no package.json in ${run.dir}`
  }
  for (let dir: string | undefined = dirOf(doc); dir !== undefined; dir = dir ? dirOf(dir) : undefined) {
    const match = manifests.find((manifest) => manifest.dir === dir)
    if (match) return match
  }
  return `no package.json at or above ${doc}`
}

async function checkScript(ctx: Context, claim: ExtractedClaim, tokens: string[], text: string): Promise<void> {
  const run = scriptRun(tokens)
  if (!run) return
  const manifests = await ctx.manifests()
  if (!manifests.length) {
    ctx.skip(claim, `command "${text}" not checked: no package.json in the repo source`)
    return
  }
  const manifest = resolveManifest(manifests, claim.file, run)
  if (typeof manifest === 'string') {
    ctx.skip(claim, `command "${text}" not checked: ${manifest}`)
    return
  }
  if (manifest.scripts.has(run.script)) return
  ctx.find(claim, {
    claimType: 'command',
    claimText: text,
    evidenceStrength: STRENGTH.command,
    reason: `script ${run.script} is not in ${manifest.path}`,
    suggestion: oneEditAway(run.script, manifest.scripts),
  })
}

const MAKEFILES = ['GNUmakefile', 'makefile', 'Makefile']
const MAKE_VALUED = new Set(['-C', '-f', '--file', '--makefile', '--directory', '-I', '-o', '-W', '--include-dir'])

/** `make` plus a target: stale when the target is in no rule of the Makefile it resolves to. */
async function checkMake(ctx: Context, claim: ExtractedClaim, tokens: string[], text: string): Promise<void> {
  let dir: string | undefined
  let file: string | undefined
  const targets: string[] = []
  for (let i = 1; i < tokens.length; i++) {
    const token = tokens[i] ?? ''
    if (token.startsWith('-')) {
      const [flag = '', inline] = token.split(/=(.*)/s)
      const value = () => inline ?? tokens[++i]
      if (flag === '-C' || flag === '--directory') dir = value()
      else if (flag === '-f' || flag === '--file' || flag === '--makefile') file = value()
      else if (MAKE_VALUED.has(flag) && inline === undefined) i++
    } else if (!token.includes('=')) targets.push(token)
  }
  if (!targets.length) return

  const bases = dir === undefined ? ancestors(dirOf(claim.file)) : [joinPath(dirOf(claim.file), dir), joinPath('', dir)]
  let makefile: string | undefined
  for (const base of bases) {
    if (base === undefined) continue
    const names = file ? [file] : MAKEFILES
    makefile = names.map((name) => joinPath(base, name)).find((path) => path !== undefined && ctx.fileSet.has(path))
    if (makefile) break
  }
  const content = makefile && (await ctx.read(makefile))
  if (!makefile || content === undefined || content === '') {
    ctx.skip(claim, `command "${text}" not checked: no Makefile found`)
    return
  }
  const rules = new Set<string>()
  let unsure = false
  for (const line of content.split(/\r?\n/)) {
    if (/^-?include\s|^\s*\$\(eval/.test(line)) unsure = true
    const match = /^([^\s:#=\t][^:=#]*?)\s*::?(?!=)/.exec(line)
    if (!match?.[1]) continue
    for (const name of match[1].split(/\s+/)) {
      if (/[%$]/.test(name)) unsure = true
      else rules.add(name)
    }
  }
  for (const target of targets) {
    if (rules.has(target)) continue
    if (unsure) {
      ctx.skip(claim, `make target ${target} not checked: ${makefile} has includes or pattern rules`)
      continue
    }
    ctx.find(claim, {
      claimType: 'command',
      claimText: text,
      evidenceStrength: STRENGTH.command,
      reason: `target ${target} is not in ${makefile}`,
      suggestion: oneEditAway(target, rules),
    })
  }
}

/** A folder and every folder above it, ending at the repo root. */
function ancestors(dir: string): string[] {
  const all = [dir]
  while (dir) all.push((dir = dirOf(dir)))
  return all
}
