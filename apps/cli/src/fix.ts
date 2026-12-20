import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, posix, sep } from 'node:path'

import { dirOf, distance, joinPath, type Finding } from '../../../packages/engine/src/finding.js'
import { runCheck } from './check.js'
import { diskSource, git } from './disk-source.js'
import { editLine, joinLines, type Replacement, splitLines, unifiedDiff } from './hunk.js'
import { clean } from './print.js'
import { followRename, renameHistory } from './rename-history.js'

export type Answer = 'yes' | 'no' | 'all' | 'quit'

/** One proposed edit: the whole doc line before and after, without its line ending. */
export interface Hunk {
  file: string
  line: number
  before: string
  after: string
}

/** An attached terminal: asked once per hunk, in doc order. */
export interface Terminal {
  ask(hunk: Hunk): Answer | Promise<Answer>
}

export interface FixOptions {
  dir?: string | undefined
  dryRun: boolean
  yes: boolean
  terminal?: Terminal | undefined
}

const FIXABLE_TYPES = new Set<string>(['path', 'link', 'command', 'packageManager'])

/** True when `fix` makes a hunk for this finding: proven, a fixable claim type, and a suggestion. */
export function fixable(finding: Pick<Finding, 'claimType' | 'evidenceStrength'> & { suggestion?: string | undefined }): boolean {
  return finding.evidenceStrength === 'proven' && FIXABLE_TYPES.has(finding.claimType) && typeof finding.suggestion === 'string' && finding.suggestion !== ''
}

const decode = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** Where a link's path part ends: at its query or anchor. */
const linkPathEnd = (text: string) => {
  const at = text.search(/[?#]/)
  return at < 0 ? text.length : at
}

/** The repo paths a path or link finding names. */
function targetsOf(finding: Finding): string[] {
  if (finding.claimType === 'link') {
    const raw = finding.claimText.slice(0, linkPathEnd(finding.claimText))
    const target = raw ? joinPath(dirOf(finding.file), decode(raw).replace(/\\/g, '/')) : undefined
    return target === undefined ? [] : [target]
  }
  const path = finding.claimText.replace(/\\/g, '/').replace(/\/+$/, '')
  const all = [joinPath(dirOf(finding.file), path), joinPath('', path)]
  return [...new Set(all.filter((p): p is string => p !== undefined))]
}

/** A path or link suggestion: git rename history first, then the engine's (or a unique file of the same name for links). */
function withSuggestion(finding: Finding, renames: Map<string, string>, files: Set<string>): Finding {
  if (finding.claimType !== 'path' && finding.claimType !== 'link') return finding
  const targets = targetsOf(finding).filter((target) => !files.has(target))
  if (!targets.length) return finding
  for (const target of targets) {
    const renamed = followRename(renames, target, (path) => files.has(path))
    if (renamed) return { ...finding, suggestion: renamed }
  }
  if (finding.claimType === 'link' && finding.suggestion === undefined) {
    const name = targets[0]?.split('/').pop() ?? ''
    const sameName = [...files].filter((file) => file.split('/').pop() === name)
    if (sameName.length === 1 && sameName[0]) return { ...finding, suggestion: sameName[0] }
  }
  return finding
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The text that replaces the claim text in the doc, or undefined when there is no safe one. */
function replacementOf(finding: Finding): string | undefined {
  const suggestion = finding.suggestion
  if (suggestion === undefined) return undefined
  const from = dirOf(finding.file) || '.'
  if (finding.claimType === 'path') {
    let path = suggestion
    if (/^\.\.?\//.test(finding.claimText)) {
      path = posix.relative(from, suggestion)
      if (!path.startsWith('.')) path = `./${path}`
    }
    return finding.claimText.endsWith('/') && !path.endsWith('/') ? `${path}/` : path
  }
  if (finding.claimType === 'link') return posix.relative(from, suggestion) + finding.claimText.slice(linkPathEnd(finding.claimText))
  if (finding.claimType === 'command') {
    // The suggestion is the script or target name: swap the one token it is one edit away from.
    const tokens = finding.claimText.split(/\s+/)
    const token = [...tokens].reverse().find((t) => t !== suggestion && distance(t, suggestion) <= 1)
    if (!token) return undefined
    const pattern = new RegExp(`(^|\\s)${escape(token)}(?=\\s|$)`, 'g')
    let at: number | undefined
    for (let match = pattern.exec(finding.claimText); match; match = pattern.exec(finding.claimText)) at = match.index + (match[1] ?? '').length
    if (at === undefined) return undefined
    return finding.claimText.slice(0, at) + suggestion + finding.claimText.slice(at + token.length)
  }
  return suggestion
}

/** Doc text for a terminal: tabs kept, other control characters removed. */
const display = (text: string) => text.split('\t').map(clean).join('\t')

/** Run `unstale fix`: one hunk per line with fixable findings, written only when approved. */
export async function runFix(cwd: string, options: FixOptions): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  if (!options.dryRun && !options.yes && !options.terminal) {
    return { exitCode: 2, stdout: '', stderr: 'fix needs a terminal to ask about each hunk: pass --yes to apply every hunk, or --dry-run to see them\n' }
  }
  const result = await runCheck(cwd, options.dir)
  const { root } = result
  const renames = result.git ? renameHistory(root) : new Map<string, string>()
  const files = new Set(await diskSource(root, { git: result.git }).listFiles())

  // Fixable findings grouped by doc, then by line.
  const docs = new Map<string, Map<number, Finding[]>>()
  for (const finding of result.findings.map((f) => withSuggestion(f, renames, files))) {
    if (!fixable(finding)) continue
    const byLine = docs.get(finding.file) ?? new Map<number, Finding[]>()
    byLine.set(finding.line, [...(byLine.get(finding.line) ?? []), finding])
    docs.set(finding.file, byLine)
  }

  const out: string[] = []
  const err: string[] = []
  if (!options.dryRun && docs.size) {
    if (!result.git) err.push('warning: not a git repo, so there is no undo for these edits')
    else {
      const status = git(root, ['status', '--porcelain', '-z', '--', ...docs.keys()])
      const dirty = (status?.stdout ?? '')
        .split('\0')
        .filter((entry) => entry.length > 3)
        .map((entry) => entry.slice(3))
      if (dirty.length) err.push(`warning: uncommitted changes in ${dirty.map(clean).join(', ')}; fixes are written on top of them`)
    }
  }

  const inside = (full: string) => {
    try {
      const real = realpathSync(full)
      return real === root || real.startsWith(root + sep)
    } catch {
      return false
    }
  }

  let fixed = 0
  let quit = false
  for (const [file, byLine] of docs) {
    if (quit) break
    const shown = clean(file)
    const full = join(root, ...file.split('/'))
    if (!inside(full)) {
      err.push(`${shown}: not written, it points outside the repo root`)
      continue
    }
    const bytes = readFileSync(full)
    const text = bytes.toString('utf8')
    if (!Buffer.from(text, 'utf8').equals(bytes)) {
      err.push(`${shown}: not written, it is not valid UTF-8`)
      continue
    }
    const lines = splitLines(text)
    const hunks: (Hunk & { count: number })[] = []
    for (const [line, findings] of [...byLine].sort(([a], [b]) => a - b)) {
      const before = lines[line - 1]?.text
      if (before === undefined) continue
      const replacements: Replacement[] = []
      for (const finding of findings) {
        const replacement = replacementOf(finding)
        if (replacement !== undefined && replacement !== finding.claimText) replacements.push({ claimText: finding.claimText, replacement })
      }
      if (!replacements.length) continue
      const after = editLine(before, replacements)
      if (after === undefined || after === before) continue
      hunks.push({ file, line, before, after, count: replacements.length })
    }

    if (options.dryRun) {
      out.push(unifiedDiff(shown, hunks.map((h) => ({ line: h.line, before: display(h.before), after: display(h.after) }))).trimEnd())
      continue
    }

    const approved: typeof hunks = []
    let all = options.yes
    for (const hunk of hunks) {
      if (all || !options.terminal) {
        approved.push(hunk)
        continue
      }
      const answer = await options.terminal.ask({ file: hunk.file, line: hunk.line, before: hunk.before, after: hunk.after })
      if (answer === 'quit') {
        quit = true
        break
      }
      if (answer === 'all') all = true
      if (answer === 'yes' || answer === 'all') approved.push(hunk)
    }
    if (!approved.length) continue

    // Write only what was read: a doc changed meanwhile is left as it is.
    if (!inside(full)) {
      err.push(`${shown}: not written, it points outside the repo root`)
      continue
    }
    if (!readFileSync(full).equals(bytes)) {
      err.push(`${shown}: not written, it changed since it was read`)
      continue
    }
    for (const hunk of approved) {
      const line = lines[hunk.line - 1]
      if (line) line.text = hunk.after
    }
    writeFileSync(full, joinLines(lines))
    for (const hunk of approved) {
      fixed += hunk.count
      out.push(`fixed ${shown}:${hunk.line}`)
    }
  }

  if (options.dryRun) {
    const diff = out.filter(Boolean)
    return { exitCode: 0, stdout: diff.length ? diff.join('\n') + '\n' : 'nothing to fix\n', stderr: err.length ? err.join('\n') + '\n' : '' }
  }
  // Check again after writing: the summary counts what is left.
  const remaining = (await runCheck(cwd, options.dir)).findings.length
  out.push(`${fixed} fixed, ${remaining} remaining`)
  return { exitCode: 0, stdout: out.join('\n') + '\n', stderr: err.length ? err.join('\n') + '\n' : '' }
}
