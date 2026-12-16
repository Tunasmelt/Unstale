// FEAT-003 acceptance tests: CLI check.
//
// Public interface under test (cli index, apps/cli/src/index.ts):
//   run(argv, { cwd }) -> { exitCode, stdout, stderr } (may be a promise)
//     argv is what follows the program name, e.g. ['check', '--json', 'packages/b']
//   reportSchema: the published schema of the `--json` report; has safeParse(value) -> { success }
//   `--json` report: { <version key>, findings: { file, line, claimType, evidenceStrength, ... }[], ... }
//     file is repo-root relative with '/'
// Fixtures are real folders on disk; git fixtures are committed git repos.
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

const lines = (...parts: string[]) => parts.join('\n') + '\n'
const sh = (...commands: string[]) => ['```sh', ...commands, '```'].join('\n')
const pkg = (body: Record<string, unknown>) => JSON.stringify(body, null, 2) + '\n'

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    stdio: 'pipe',
  })

/** A fixture folder with these files; a committed git repo unless `git: false`. */
function fixture(files: Record<string, string>, options: { git?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'unstale-feat-003-'))
  made.push(root)
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content)
  }
  if (options.git !== false) {
    git(root, 'init', '-q')
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '--no-verify', '-m', 'fixture')
  }
  return root
}

async function check(args: string[], cwd: string): Promise<RunResult> {
  const run = cli['run']
  expect(run, 'the cli exports run(argv, { cwd })').toBeTypeOf('function')
  const result = await (run as (argv: string[], options: { cwd: string }) => RunResult | Promise<RunResult>)(['check', ...args], { cwd })
  expect(result.exitCode, 'run gives an exit code').toBeTypeOf('number')
  return { exitCode: result.exitCode, stdout: String(result.stdout ?? ''), stderr: String(result.stderr ?? '') }
}

/** Every `file:line` the printed report names, as a sorted unique list. */
const fileLines = (text: string) => [...new Set([...text.matchAll(/([\w./-]+\.(?:md|mdc)):(\d+)/g)].map((m) => `${m[1]}:${m[2]}`))].sort()

interface JsonFinding {
  file: string
  line: number
  evidenceStrength: string
}

/** The `--json` report: stdout must be one JSON document and nothing else. */
function jsonReport(result: RunResult) {
  let parsed: unknown
  expect(() => (parsed = JSON.parse(result.stdout)), 'stdout is one JSON document').not.toThrow()
  expect(parsed).toBeTypeOf('object')
  const report = parsed as { findings: JsonFinding[] } & Record<string, unknown>
  expect(Array.isArray(report.findings), 'the json report lists findings').toBe(true)
  return report
}

const jsonFileLines = (report: { findings: JsonFinding[] }) => [...new Set(report.findings.map((f) => `${f.file}:${f.line}`))].sort()

/** The number on the summary line that names suppressed findings; 0 when there is none. */
function suppressedCount(text: string) {
  const line = text.split('\n').find((l) => /suppress/i.test(l))
  if (!line) return 0
  const match = /(\d+)\D{0,20}suppress|suppress\w*\D{0,20}?(\d+)/i.exec(line)
  expect(match, `the suppressed summary line has a count: ${line}`).not.toBeNull()
  return Number(match?.[1] ?? match?.[2])
}

/** Three known stale claims: two paths (lines 4, 5) and a link anchor (line 6). */
const threeStale = () =>
  fixture({
    'CLAUDE.md': lines(
      '# Guide', // 1
      '', // 2
      'Auth lives in `src/auth.ts`.', // 3
      'Old: `src/gone-a.ts`.', // 4
      'Old: `src/gone-b.ts`.', // 5
      'See [install](docs/setup.md#install).', // 6
    ),
    'docs/setup.md': lines('# Setup', '', 'Run it.'),
    'src/auth.ts': 'export {}\n',
  })
const THREE_STALE = ['CLAUDE.md:4', 'CLAUDE.md:5', 'CLAUDE.md:6']

describe('FEAT-003 report', () => {
  it('[REQ-013.a] a fixture repo with three known stale claims prints exactly those three findings as `file:line` and a summary of 3', async () => {
    const result = await check([], threeStale())
    expect(fileLines(result.stdout)).toEqual(THREE_STALE)
    const summary = result.stdout
      .split('\n')
      .filter((l) => /finding/i.test(l) && !/\.(?:md|mdc):\d/.test(l))
      .some((l) => /(?:^|\D)3(?:\D|$)/.test(l))
    expect(summary, `a summary line counts 3 findings:\n${result.stdout}`).toBe(true)
  })

  it('[REQ-014.a] `--json` output parses and validates against the published schema', async () => {
    const result = await check(['--json'], threeStale())
    const report = jsonReport(result)

    const schema = cli['reportSchema'] as { safeParse?: (value: unknown) => { success: boolean } } | undefined
    expect(schema?.safeParse, 'the cli publishes reportSchema with safeParse').toBeTypeOf('function')
    const safeParse = (value: unknown) => (schema as { safeParse: (value: unknown) => { success: boolean } }).safeParse(value)
    expect(safeParse(report).success, 'the json report validates').toBe(true)
    expect(safeParse({}).success, 'the schema rejects an empty object').toBe(false)

    const versionKey = Object.keys(report).find((key) => /version/i.test(key))
    expect(versionKey, 'the json report carries its shape version').toBeDefined()
    expect(['string', 'number']).toContain(typeof report[versionKey as string])

    expect(jsonFileLines(report)).toEqual(THREE_STALE)
  })
})

describe('FEAT-003 exit code', () => {
  it('[REQ-015.a] proven findings exit 0 without `--fail` and 1 with it; only likely findings exit 0 with `--fail`', async () => {
    const proven = threeStale()
    expect((await check([], proven)).exitCode).toBe(0)
    expect((await check(['--fail'], proven)).exitCode).toBe(1)

    const likely = fixture({
      'CLAUDE.md': lines('Set `CLERK_SECRET_KEY` before you start.'),
      'package.json': pkg({ name: 'root' }),
      'src/index.ts': 'export const port = process.env.PORT\n',
    })
    const likelyReport = jsonReport(await check(['--json'], likely))
    expect(likelyReport.findings.length, 'the likely fixture has findings').toBeGreaterThan(0)
    expect(likelyReport.findings.every((f) => f.evidenceStrength === 'likely')).toBe(true)
    expect((await check(['--fail'], likely)).exitCode).toBe(0)
  })
})

describe('FEAT-003 suppression', () => {
  it('[REQ-016.a] an ignore comment above a stale line removes it from the findings and adds 1 to the suppressed count', async () => {
    const plain = await check([], fixture({ 'CLAUDE.md': lines('Old: `src/gone-a.ts`.', 'Old: `src/gone-b.ts`.') }))
    expect(fileLines(plain.stdout)).toEqual(['CLAUDE.md:1', 'CLAUDE.md:2'])
    const before = suppressedCount(plain.stdout)

    const ignored = await check(
      [],
      fixture({ 'CLAUDE.md': lines('<!-- unstale-ignore -->', 'Old: `src/gone-a.ts`.', 'Old: `src/gone-b.ts`.') }),
    )
    expect(fileLines(ignored.stdout)).toEqual(['CLAUDE.md:3'])
    expect(suppressedCount(ignored.stdout)).toBe(before + 1)
  })
})

describe('FEAT-003 never runs repo code', () => {
  it('[REQ-017.a] a fixture repo whose `package.json` scripts and git hooks would write a marker file has no marker after `check`', async () => {
    const root = mkdtempSync(join(tmpdir(), 'unstale-feat-003-marker-'))
    made.push(root)
    const marker = join(root, 'MARKER')
    const writeMarker = `node -e "require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran')"`
    const scripts = Object.fromEntries(
      ['preinstall', 'install', 'postinstall', 'prepare', 'prepublish', 'pretest', 'test', 'build', 'check', 'lint', 'start', 'unstale'].map(
        (name) => [name, writeMarker],
      ),
    )
    const repo = fixture({
      'CLAUDE.md': lines(sh('npm install', 'npm test', 'npm run build', 'npm run check'), 'Old: `src/gone.ts`.'),
      'package.json': pkg({ name: 'root', scripts }),
      'package-lock.json': '{}\n',
    })

    const hook = `#!/bin/sh\necho ran > '${marker}'\nexit 0\n`
    const hooks = ['pre-commit', 'post-checkout', 'post-index-change', 'reference-transaction', 'pre-auto-gc', 'post-rewrite', 'fsmonitor-watchman']
    for (const name of hooks) {
      const path = join(repo, '.git', 'hooks', name)
      writeFileSync(path, hook)
      chmodSync(path, 0o755)
    }
    git(repo, 'config', 'core.fsmonitor', join(repo, '.git', 'hooks', 'fsmonitor-watchman'))
    expect(existsSync(marker), 'fixture setup wrote no marker').toBe(false)

    const result = await check([], repo)
    expect(result.exitCode).toBe(0)
    expect(fileLines(result.stdout)).toContain('CLAUDE.md:7')
    expect(existsSync(marker), 'no repo script or git hook ran').toBe(false)
  })
})

describe('FEAT-003 terminal safety', () => {
  it('[REQ-018.a] a doc with an escape sequence in inline code is printed without it', async () => {
    const result = await check([], fixture({ 'CLAUDE.md': lines('Old: `src/\u001bcgone.ts`.') }))
    expect(fileLines(result.stdout)).toEqual(['CLAUDE.md:1'])
    expect(result.stdout, 'the claim text is printed').toMatch(/gone\.ts/)
    // eslint-disable-next-line no-control-regex
    expect(result.stdout).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/)
  })
})

describe('FEAT-003 edge cases', () => {
  it('[EC-16] a folder that is not a git repo is checked; gitignore rules are unavailable and the report says so once', async () => {
    const result = await check([], fixture({ 'CLAUDE.md': lines('Old: `src/gone.ts`.'), '.gitignore': 'dist/\n' }, { git: false }))
    expect(result.exitCode).toBe(0)
    expect(fileLines(result.stdout)).toEqual(['CLAUDE.md:1'])
    const mentions = (result.stdout + '\n' + result.stderr).match(/gitignore/gi) ?? []
    expect(mentions.length, 'the report says once that gitignore rules are unavailable').toBe(1)
  })

  it('[EC-17] with no entry docs the exit code is 0 and the output is "no agent docs found"', async () => {
    const result = await check([], fixture({ 'docs/notes.md': lines('Old: `src/gone.ts`.'), 'src/index.ts': 'export {}\n' }))
    expect(result.exitCode).toBe(0)
    expect(result.stdout.trim()).toBe('no agent docs found')
  })

  it('[EC-18] an invalid `.unstale.yml` gives exit code 2 naming the bad key', async () => {
    const result = await check([], fixture({ 'CLAUDE.md': lines('Old: `src/gone.ts`.'), '.unstale.yml': 'colourScheme: red\n' }))
    expect(result.exitCode).toBe(2)
    expect(result.stdout + result.stderr).toContain('colourScheme')
  })

  it('[EC-19] run from a subfolder, `check` uses the repo root; `[dir]` narrows which agent docs are reported', async () => {
    const repo = fixture({
      'CLAUDE.md': lines('Gone: `src/root-gone.ts`.'), // CLAUDE.md:1
      'packages/a/CLAUDE.md': lines('Real: `packages/b/src/real.ts`.', 'Gone: `src/a-gone.ts`.'), // packages/a/CLAUDE.md:2
      'packages/b/AGENTS.md': lines('Gone: `src/b-gone.ts`.'), // packages/b/AGENTS.md:1
      'packages/b/src/real.ts': 'export {}\n',
    })

    const fromSubfolder = jsonReport(await check(['--json'], join(repo, 'packages', 'a')))
    expect(jsonFileLines(fromSubfolder)).toEqual(['CLAUDE.md:1', 'packages/a/CLAUDE.md:2', 'packages/b/AGENTS.md:1'])

    const narrowed = jsonReport(await check(['--json', 'packages/b'], repo))
    expect(jsonFileLines(narrowed)).toEqual(['packages/b/AGENTS.md:1'])
  })
})
