// FEAT-005 acceptance tests: CLI fix.
//
// Public interface under test (cli index, apps/cli/src/index.ts):
//   run(argv, { cwd, terminal? }) -> { exitCode, stdout, stderr } (may be a promise)
//     argv is what follows the program name, e.g. ['fix', '--dry-run']
//   PROPOSED (new):
//   - `terminal?: { ask(hunk): Answer | Promise<Answer> }` in run's options. Present means a terminal is
//     attached; absent means no terminal (the bin passes one only when stdin and stdout are TTYs).
//     `fix` calls ask once per hunk, in doc order, after the doc is read and before it is written.
//     hunk: { file: string (repo-root relative, '/'), line: number, before: string, after: string }
//       before/after: the whole doc line, without its line ending.
//     Answer: 'yes' | 'no' | 'all' (every remaining hunk in this file) | 'quit'.
//   - `fixable(finding): boolean` exported from the cli index: true when `fix` would make a hunk for
//     this finding (proven, a fixable claim type, has a suggestion). finding has the engine Finding shape.
//   - `fix` exits 0 when it ran (whether or not hunks were applied), 2 on error or with no terminal and no `--yes`.
// Fixtures are real folders on disk; git fixtures are committed git repos.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import * as cliModule from '../../apps/cli/src/index.js'

const cli = cliModule as Record<string, unknown>

interface RunResult {
  exitCode: number
  stdout: string
  stderr: string
}
type Answer = 'yes' | 'no' | 'all' | 'quit'
interface Hunk {
  file: string
  line: number
  before: string
  after: string
}
interface Terminal {
  ask(hunk: Hunk): Answer | Promise<Answer>
}

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

const lines = (...parts: string[]) => parts.join('\n') + '\n'

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    stdio: 'pipe',
  })

const commitAll = (root: string, message = 'fixture') => {
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '--no-verify', '-m', message)
}

const write = (root: string, files: Record<string, string>) => {
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content)
  }
}

/** A fixture folder with these files; a committed git repo unless `git: false`. */
function fixture(files: Record<string, string>, options: { git?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'unstale-feat-005-'))
  made.push(root)
  write(root, files)
  if (options.git !== false) {
    git(root, 'init', '-q')
    commitAll(root)
  }
  return root
}

/** A terminal that gives these answers in order ('no' once they run out) and records every hunk it was asked about. */
function scripted(answers: Answer[], onAsk?: (hunk: Hunk) => void) {
  const hunks: Hunk[] = []
  const terminal: Terminal = {
    ask(hunk) {
      hunks.push(hunk)
      onAsk?.(hunk)
      return answers[hunks.length - 1] ?? 'no'
    },
  }
  return { terminal, hunks }
}

async function fix(args: string[], cwd: string, terminal?: Terminal): Promise<RunResult> {
  const run = cli['run']
  expect(run, 'the cli exports run(argv, { cwd })').toBeTypeOf('function')
  const options = terminal ? { cwd, terminal } : { cwd }
  const result = await (run as (argv: string[], options: { cwd: string; terminal?: Terminal }) => RunResult | Promise<RunResult>)(
    ['fix', ...args],
    options,
  )
  expect(result.exitCode, 'run gives an exit code').toBeTypeOf('number')
  return { exitCode: result.exitCode, stdout: String(result.stdout ?? ''), stderr: String(result.stderr ?? '') }
}

const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8')
const output = (result: RunResult) => `${result.stdout}\n${result.stderr}`

/** sha256 of every file under root (outside .git), keyed by path. */
function hashes(root: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const path = dir ? `${dir}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (entry.name !== '.git') walk(path)
      } else if (entry.isFile()) out[path] = createHash('sha256').update(readFileSync(join(root, path))).digest('hex')
    }
  }
  walk('')
  return out
}

// Two fixable path findings: each names a file whose single same-name file lives in lib/.
const CONFIG = 'Config: `src/config.ts`.'
const CONFIG_FIXED = 'Config: `lib/config.ts`.'
const LOGGER = 'Logger: `src/logger.ts`.'
const LOGGER_FIXED = 'Logger: `lib/logger.ts`.'
const LIB = { 'lib/config.ts': 'export const config = {}\n', 'lib/logger.ts': 'export const log = console.log\n' }

describe('FEAT-005 approval', () => {
  it('[REQ-025.a] with two fixable findings and the answers yes then no, only the first line changes', async () => {
    const root = fixture({ 'CLAUDE.md': lines('# Guide', CONFIG, LOGGER), ...LIB })
    const { terminal, hunks } = scripted(['yes', 'no'])
    const result = await fix([], root, terminal)
    expect(result.exitCode).toBe(0)
    expect(hunks.map((h) => `${h.file}:${h.line}`)).toEqual(['CLAUDE.md:2', 'CLAUDE.md:3'])
    expect(read(root, 'CLAUDE.md')).toBe(lines('# Guide', CONFIG_FIXED, LOGGER))
  })
})

describe('FEAT-005 suggestion source', () => {
  it('[REQ-026.a] when `src/auth.ts` was renamed to `src/auth/index.ts` in git history, the hunk proposes the new path', async () => {
    const auth = lines('export function signIn(user: string) {', '  return `signed in ${user}`', '}', '', 'export const session = new Map()')
    const root = fixture({ 'CLAUDE.md': lines('Auth lives in `src/auth.ts`.'), 'src/auth.ts': auth, 'src/other/index.ts': 'export {}\n' })
    mkdirSync(join(root, 'src', 'auth'))
    git(root, 'mv', 'src/auth.ts', 'src/auth/index.ts')
    commitAll(root, 'move auth')

    const { terminal, hunks } = scripted(['yes'])
    const result = await fix([], root, terminal)
    expect(result.exitCode).toBe(0)
    expect(hunks).toHaveLength(1)
    expect(hunks[0]).toMatchObject({ file: 'CLAUDE.md', line: 1, before: 'Auth lives in `src/auth.ts`.', after: 'Auth lives in `src/auth/index.ts`.' })
    expect(read(root, 'CLAUDE.md')).toBe(lines('Auth lives in `src/auth/index.ts`.'))
  })

  it('[REQ-026.b] with two files of the same name and no rename history there is no hunk', async () => {
    const root = fixture({
      'CLAUDE.md': lines('Util: `src/util.ts`.', CONFIG),
      'a/util.ts': 'export const a = 1\n',
      'b/util.ts': 'export const b = 2\n',
      ...LIB,
    })
    const { terminal, hunks } = scripted(['yes', 'yes'])
    const result = await fix([], root, terminal)
    expect(result.exitCode).toBe(0)
    expect(hunks.map((h) => `${h.file}:${h.line}`), 'only the line with one candidate gets a hunk').toEqual(['CLAUDE.md:2'])
    expect(read(root, 'CLAUDE.md')).toBe(lines('Util: `src/util.ts`.', CONFIG_FIXED))
  })
})

describe('FEAT-005 safe writes', () => {
  it('[REQ-027.a] a doc edited between read and write is not written and is reported', async () => {
    const root = fixture({ 'CLAUDE.md': lines('# Guide', CONFIG), ...LIB })
    const edited = lines('# Guide', CONFIG, 'A line the owner added meanwhile.')
    const { terminal, hunks } = scripted(['yes'], () => writeFileSync(join(root, 'CLAUDE.md'), edited))
    const result = await fix([], root, terminal)
    expect(hunks, 'the hunk was shown').toHaveLength(1)
    expect(read(root, 'CLAUDE.md'), 'the edited doc is left as the owner wrote it').toBe(edited)
    const reported = output(result)
      .split('\n')
      .some((l) => l.includes('CLAUDE.md') && /changed|modified|edited/i.test(l))
    expect(reported, `the output reports CLAUDE.md as changed since it was read:\n${output(result)}`).toBe(true)
  })

  it('[REQ-027.b] a CRLF doc stays CRLF and the bytes outside the hunk are identical', async () => {
    const before = ['# Guide  ', '', CONFIG, 'Trailing\ttab and  spaces  ', ''].join('\r\n')
    const root = fixture({ 'CLAUDE.md': before, ...LIB })
    git(root, 'config', 'core.autocrlf', 'false')
    const result = await fix(['--yes'], root)
    expect(result.exitCode).toBe(0)
    const expected = ['# Guide  ', '', CONFIG_FIXED, 'Trailing\ttab and  spaces  ', ''].join('\r\n')
    expect(readFileSync(join(root, 'CLAUDE.md')).equals(Buffer.from(expected, 'utf8'))).toBe(true)
  })

  it('[REQ-027.c] an agent doc that is a symlink to a file outside the repo root is not written', async () => {
    const outside = mkdtempSync(join(tmpdir(), 'unstale-feat-005-outside-'))
    made.push(outside)
    const target = join(outside, 'shared-claude.md')
    writeFileSync(target, lines(LOGGER))
    const root = fixture({ 'AGENTS.md': lines(CONFIG), ...LIB }, { git: false })
    symlinkSync(target, join(root, 'CLAUDE.md'))
    git(root, 'init', '-q')
    commitAll(root)
    const outsideBefore = hashes(outside)

    const result = await fix(['--yes'], root)
    expect(result.exitCode).toBe(0)
    expect(read(root, 'AGENTS.md'), 'the doc inside the repo root is fixed').toBe(lines(CONFIG_FIXED))
    expect(hashes(outside), 'the file outside the repo root is not written').toEqual(outsideBefore)
    expect(readFileSync(target, 'utf8')).toBe(lines(LOGGER))
  })
})

describe('FEAT-005 modes', () => {
  it('[REQ-028.a] `--dry-run` leaves every file hash unchanged and prints a unified diff', async () => {
    const root = fixture({ 'CLAUDE.md': lines('# Guide', CONFIG), ...LIB })
    const before = hashes(root)
    const { terminal } = scripted(['yes', 'yes'])
    const result = await fix(['--dry-run'], root, terminal)
    expect(result.exitCode).toBe(0)
    expect(hashes(root)).toEqual(before)
    expect(result.stdout).toMatch(/^--- .*CLAUDE\.md/m)
    expect(result.stdout).toMatch(/^\+\+\+ .*CLAUDE\.md/m)
    expect(result.stdout).toMatch(/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/m)
    expect(result.stdout.split('\n')).toContain(`-${CONFIG}`)
    expect(result.stdout.split('\n')).toContain(`+${CONFIG_FIXED}`)
  })

  it('[REQ-028.b] with no terminal and no `--yes` the exit code is 2 and nothing is written', async () => {
    const files = { 'CLAUDE.md': lines('# Guide', CONFIG), ...LIB }
    const root = fixture(files)
    const before = hashes(root)
    const result = await fix([], root)
    expect(result.exitCode).toBe(2)
    expect(hashes(root)).toEqual(before)

    // The same repo with `--yes` and no terminal is fixed: the exit code 2 came from the missing terminal.
    const withYes = await fix(['--yes'], fixture(files))
    expect(withYes.exitCode).toBe(0)
  })
})

describe('FEAT-005 summary', () => {
  it('[REQ-029.a] after one applied hunk the summary reads 1 fixed and the right remaining count', async () => {
    // Line 2 is fixed, line 3 is declined, line 4 has no suggestion: 2 findings remain.
    const root = fixture({ 'CLAUDE.md': lines('# Guide', CONFIG, LOGGER, 'Gone: `src/qqzzvv-gone.ts`.'), ...LIB })
    const { terminal, hunks } = scripted(['yes', 'no'])
    const result = await fix([], root, terminal)
    expect(result.exitCode).toBe(0)
    expect(hunks).toHaveLength(2)
    expect(read(root, 'CLAUDE.md')).toBe(lines('# Guide', CONFIG_FIXED, LOGGER, 'Gone: `src/qqzzvv-gone.ts`.'))
    expect(result.stdout, 'summary: 1 fixed').toMatch(/(?:^|\D)1 fixed\b|\bfixed:? 1(?:\D|$)/im)
    expect(result.stdout, 'summary: 2 remaining').toMatch(/(?:^|\D)2 remaining\b|\bremaining:? 2(?:\D|$)/im)
  })
})

describe('FEAT-005 fixable findings', () => {
  it('[REQ-030.a] a likely finding with a suggestion gives no hunk', () => {
    const fixable = cli['fixable']
    expect(fixable, 'the cli exports fixable(finding)').toBeTypeOf('function')
    const finding = {
      file: 'CLAUDE.md',
      line: 1,
      claimType: 'path',
      claimText: 'src/config.ts',
      reason: 'no file or folder src/config.ts in the repo source',
      suggestion: 'lib/config.ts',
    }
    const isFixable = fixable as (finding: unknown) => boolean
    expect(isFixable({ ...finding, evidenceStrength: 'proven' }), 'the proven twin is fixable').toBe(true)
    expect(isFixable({ ...finding, evidenceStrength: 'likely' })).toBe(false)
  })
})

describe('FEAT-005 edge cases', () => {
  it('[EC-23] two findings on one line are shown as one combined hunk', async () => {
    const root = fixture({ 'CLAUDE.md': lines('See `src/config.ts` and `src/logger.ts`.'), ...LIB })
    const { terminal, hunks } = scripted(['yes'])
    const result = await fix([], root, terminal)
    expect(result.exitCode).toBe(0)
    expect(hunks).toHaveLength(1)
    expect(hunks[0]?.after).toBe('See `lib/config.ts` and `lib/logger.ts`.')
    expect(read(root, 'CLAUDE.md')).toBe(lines('See `lib/config.ts` and `lib/logger.ts`.'))
  })

  it("[EC-24] when the claim text appears twice on the line, only the occurrence at the finding's column is replaced", async () => {
    const root = fixture({ 'CLAUDE.md': lines('The old src/config.ts moved; see `src/config.ts`.'), ...LIB })
    const { terminal, hunks } = scripted(['yes'])
    const result = await fix([], root, terminal)
    expect(result.exitCode).toBe(0)
    expect(hunks).toHaveLength(1)
    expect(read(root, 'CLAUDE.md')).toBe(lines('The old src/config.ts moved; see `lib/config.ts`.'))
  })

  it('[EC-25] a doc with uncommitted changes can be fixed; a warning is shown once', async () => {
    const root = fixture({ 'CLAUDE.md': lines(CONFIG), ...LIB })
    writeFileSync(join(root, 'CLAUDE.md'), lines(CONFIG, LOGGER))
    const { terminal, hunks } = scripted(['yes', 'yes'])
    const result = await fix([], root, terminal)
    expect(result.exitCode).toBe(0)
    expect(hunks).toHaveLength(2)
    expect(read(root, 'CLAUDE.md')).toBe(lines(CONFIG_FIXED, LOGGER_FIXED))
    const warnings = output(result).match(/uncommitted|not committed/gi) ?? []
    expect(warnings.length, `one warning about uncommitted changes:\n${output(result)}`).toBe(1)
  })

  it('[EC-26] in a folder that is not a git repo, `fix` works without rename history and warns that there is no undo', async () => {
    const root = fixture({ 'CLAUDE.md': lines(CONFIG), ...LIB }, { git: false })
    const { terminal, hunks } = scripted(['yes'])
    const result = await fix([], root, terminal)
    expect(result.exitCode).toBe(0)
    expect(hunks).toHaveLength(1)
    expect(read(root, 'CLAUDE.md')).toBe(lines(CONFIG_FIXED))
    expect(output(result), 'warns that there is no undo').toMatch(/undo/i)
  })
})
