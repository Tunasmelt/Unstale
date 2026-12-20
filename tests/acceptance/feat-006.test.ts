// FEAT-006 acceptance tests: extended existence checks.
//
// Public interface under test (cli index, apps/cli/src/index.ts):
//   run(['check', '--json'], { cwd }) -> { exitCode, stdout, stderr }; stdout is the `--json` report
//   (findings: { file, line, claimType, claimText, evidenceStrength, reason, suggestion? }[], skips: { file, line?, reason }[]).
//   `.unstale.yml` `claimTypes:` turns claim types on or off (block form, `name: on`).
// PROPOSED (new):
//   - Claim type names, used in findings' claimType, in `.unstale.yml` claimTypes and in the engine ClaimType enum:
//     CLI flag `cliFlag`, config key `configKey`, qualified symbol `qualifiedSymbol`, agent wiring `agentWiring`,
//     CI backing `ciBacking`, default branch `defaultBranch`.
//   - All six are unmeasured, so off by default (REQ-031); turning one on in `.unstale.yml` gives its findings.
//   - The `--json` report schema accepts the six new claimType values.
//   - Default branch reads local and remote branch names from the repo source (the CLI disk source asks `git`).
// Fixtures are committed git repos on disk with `main` as the branch.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import * as cliModule from '../../apps/cli/src/index.js'

const cli = cliModule as Record<string, unknown>

interface Finding {
  file: string
  line: number
  claimType: string
  claimText: string
  evidenceStrength: string
  reason: string
  suggestion?: string
}
interface Skip {
  file: string
  line?: number
  reason: string
}
interface Report {
  findings: Finding[]
  skips: Skip[]
}

const NEW_TYPES = ['cliFlag', 'configKey', 'qualifiedSymbol', 'agentWiring', 'ciBacking', 'defaultBranch']
const ALL_ON = ['version: 1', 'claimTypes:', ...NEW_TYPES.map((t) => `  ${t}: on`)].join('\n') + '\n'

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

const tempDir = (tag: string) => {
  const dir = mkdtempSync(join(tmpdir(), `unstale-feat-006-${tag}-`))
  made.push(dir)
  return dir
}

const write = (root: string, files: Record<string, string>) => {
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content)
  }
}

/** A committed git repo on branch `main` with these files; `.unstale.yml` turns every new claim type on unless `config` says otherwise. */
function fixture(files: Record<string, string>, options: { config?: string | null } = {}) {
  const root = tempDir('repo')
  const config = options.config === undefined ? ALL_ON : options.config
  write(root, config === null ? files : { '.unstale.yml': config, ...files })
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '--no-verify', '-m', 'fixture')
  return root
}

/** Give the repo a remote `origin` holding `main`, fetched, so local and remote branches are known. */
function withRemote(root: string) {
  const bare = tempDir('remote')
  git(bare, 'init', '-q', '--bare', '-b', 'main')
  git(root, 'remote', 'add', 'origin', bare)
  git(root, 'push', '-q', 'origin', 'main')
  git(root, 'fetch', '-q', 'origin')
  return bare
}

async function check(cwd: string): Promise<Report> {
  const run = cli['run']
  expect(run, 'the cli exports run(argv, { cwd })').toBeTypeOf('function')
  const result = (await (run as (argv: string[], options: { cwd: string }) => unknown)(['check', '--json'], { cwd })) as {
    exitCode: number
    stdout: string
    stderr: string
  }
  expect(result.exitCode, `check runs (stderr: ${result.stderr})`).toBe(0)
  const report = JSON.parse(result.stdout) as Report
  return { findings: report.findings ?? [], skips: report.skips ?? [] }
}

const at = (report: Report, file: string, line: number) => report.findings.filter((f) => f.file === file && f.line === line)
const ofType = (report: Report, claimType: string) => report.findings.filter((f) => f.claimType === claimType)
const show = (report: Report) => JSON.stringify(report, null, 2)

// A repo package with bin `mytool`; its source knows `sync` and `--dry-run`.
const MYTOOL = {
  'packages/mytool/package.json': JSON.stringify({ name: 'mytool', version: '1.0.0', bin: { mytool: 'bin/cli.js' } }, null, 2) + '\n',
  'packages/mytool/bin/cli.js': lines(
    '#!/usr/bin/env node',
    "const args = process.argv.slice(2)",
    "if (args[0] === 'sync') {",
    "  const dryRun = args.includes('--dry-run')",
    "  console.log(dryRun ? 'would sync' : 'synced')",
    '}',
  ),
}
const MYTOOL_WITH_FORCE = {
  ...MYTOOL,
  'packages/mytool/bin/cli.js': lines(
    '#!/usr/bin/env node',
    "const args = process.argv.slice(2)",
    "if (args[0] === 'sync') {",
    "  const force = args.includes('--force')",
    "  console.log(force ? 'forced sync' : 'synced')",
    '}',
  ),
}

describe('FEAT-006 claim types off until measured', () => {
  it('[REQ-031.a] an unmeasured claim type gives no finding by default and gives one once turned on in `.unstale.yml`', async () => {
    const files = { 'CLAUDE.md': lines('# Guide', 'Resync with `mytool sync --force`.'), ...MYTOOL }

    const byDefault = await check(fixture(files, { config: null }))
    expect(ofType(byDefault, 'cliFlag'), show(byDefault)).toEqual([])
    expect(at(byDefault, 'CLAUDE.md', 2).filter((f) => f.claimText.includes('--force')), show(byDefault)).toEqual([])

    const turnedOn = await check(fixture(files, { config: lines('version: 1', 'claimTypes:', '  cliFlag: on') }))
    const flags = ofType(turnedOn, 'cliFlag')
    expect(flags, show(turnedOn)).toHaveLength(1)
    expect(flags[0]).toMatchObject({ file: 'CLAUDE.md', line: 2 })
  })
})

describe('FEAT-006 CLI flag', () => {
  it('[REQ-032.a] with repo bin `mytool`, `mytool sync --force` gives a CLI flag finding when no `--force` is in source, none when present', async () => {
    const doc = { 'CLAUDE.md': lines('# Guide', 'Resync with `mytool sync --force`.') }

    const absent = await check(fixture({ ...doc, ...MYTOOL }))
    const flags = ofType(absent, 'cliFlag')
    expect(flags, show(absent)).toHaveLength(1)
    expect(flags[0]).toMatchObject({ file: 'CLAUDE.md', line: 2 })
    expect(flags[0]?.claimText).toContain('--force')

    const present = await check(fixture({ ...doc, ...MYTOOL_WITH_FORCE }))
    expect(ofType(present, 'cliFlag'), show(present)).toEqual([])
  })
})

describe('FEAT-006 config key', () => {
  it('[REQ-033.a] a line naming `tsconfig.json` and `compilerOptions.strictest`, key absent, gives a config key finding', async () => {
    const root = fixture({
      'CLAUDE.md': lines(
        '# Guide',
        'In `tsconfig.json`, `compilerOptions.strictest` is on.',
        'In `tsconfig.json`, `compilerOptions.strict` is on.',
      ),
      'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, target: 'ES2022' } }, null, 2) + '\n',
    })
    const report = await check(root)
    const keys = ofType(report, 'configKey')
    expect(keys, show(report)).toHaveLength(1)
    expect(keys[0]).toMatchObject({ file: 'CLAUDE.md', line: 2 })
    expect(keys[0]?.claimText).toContain('compilerOptions.strictest')
  })
})

describe('FEAT-006 qualified symbol', () => {
  it('[REQ-034.a] `src/auth.ts:verifyToken` where the file lacks it gives a qualified symbol finding; a missing file gives one path finding only', async () => {
    const root = fixture({
      'CLAUDE.md': lines(
        '# Guide',
        'Tokens: `src/auth.ts:verifyToken`.',
        'Sign in: `src/auth.ts#signIn`.',
        'Gone: `src/gone.ts:verifyToken`.',
      ),
      'src/auth.ts': lines('export function signIn(user: string) {', '  return user', '}'),
    })
    const report = await check(root)

    const missingSymbol = at(report, 'CLAUDE.md', 2)
    expect(missingSymbol.map((f) => f.claimType), show(report)).toEqual(['qualifiedSymbol'])
    expect(missingSymbol[0]?.claimText).toContain('verifyToken')

    expect(at(report, 'CLAUDE.md', 3), 'a defined symbol is no finding').toEqual([])

    const missingFile = at(report, 'CLAUDE.md', 4)
    expect(missingFile.map((f) => f.claimType), `one path finding and no second finding:\n${show(report)}`).toEqual(['path'])
  })
})

describe('FEAT-006 agent wiring', () => {
  it('[REQ-035.a] `/deploy` with no such skill or command gives an agent wiring finding; `/help` and `/api/users` are not claims', async () => {
    const root = fixture({
      'CLAUDE.md': lines('# Guide', 'Ship with `/deploy`.', 'Release with `/release`.', 'Run `/ship`.', 'Ask `/help`.', 'The API is `/api/users`.'),
      '.claude/commands/release.md': lines('Cut a release.'),
      '.claude/skills/ship/SKILL.md': lines('---', 'name: ship', 'description: Ship it.', '---', 'Ship it.'),
    })
    const report = await check(root)

    const wiring = ofType(report, 'agentWiring')
    expect(wiring.map((f) => `${f.file}:${f.line}`), show(report)).toEqual(['CLAUDE.md:2'])
    expect(wiring[0]?.claimText).toContain('/deploy')

    expect(at(report, 'CLAUDE.md', 5), '`/help` is not a claim').toEqual([])
    expect(at(report, 'CLAUDE.md', 6), '`/api/users` is not a claim').toEqual([])
  })

  it('[REQ-035.b] `mcp__github__create_issue` with no `github` server in `.mcp.json` gives an agent wiring finding', async () => {
    const root = fixture({
      'CLAUDE.md': lines('# Guide', 'File bugs with `mcp__github__create_issue`.', 'List work with `mcp__linear__list_issues`.'),
      '.mcp.json': JSON.stringify({ mcpServers: { linear: { command: 'npx', args: ['linear-mcp'] } } }, null, 2) + '\n',
    })
    const report = await check(root)
    const wiring = ofType(report, 'agentWiring')
    expect(wiring.map((f) => `${f.file}:${f.line}`), show(report)).toEqual(['CLAUDE.md:2'])
    expect(wiring[0]?.claimText).toContain('mcp__github__create_issue')
  })
})

describe('FEAT-006 CI backing', () => {
  it('[REQ-036.a] a line linking `ci.yml` with `pnpm check:docs`, where that text is in no workflow, gives a CI backing finding', async () => {
    const root = fixture({
      'CLAUDE.md': lines(
        '# Guide',
        'CI runs [ci.yml](.github/workflows/ci.yml) with `pnpm check:docs`.',
        'CI runs [ci.yml](.github/workflows/ci.yml) with `pnpm test`.',
      ),
      'package.json': JSON.stringify({ name: 'app', private: true, packageManager: 'pnpm@9.0.0', scripts: { test: 'vitest', 'check:docs': 'node docs.js' } }, null, 2) + '\n',
      'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
      '.github/workflows/ci.yml': lines('name: ci', 'on: [push]', 'jobs:', '  test:', '    runs-on: ubuntu-latest', '    steps:', '      - run: pnpm test'),
    })
    const report = await check(root)
    const ci = ofType(report, 'ciBacking')
    expect(ci.map((f) => `${f.file}:${f.line}`), show(report)).toEqual(['CLAUDE.md:2'])
    expect(ci[0]?.claimText).toContain('pnpm check:docs')
  })
})

describe('FEAT-006 default branch', () => {
  it('[REQ-037.a] `git checkout master` in a repo source with only `main` gives a default branch finding with the suggestion `main`', async () => {
    const root = fixture({ 'CLAUDE.md': lines('# Guide', 'Start from `git checkout master`.', 'Or from `git checkout main`.') })
    withRemote(root)
    const report = await check(root)
    const branch = ofType(report, 'defaultBranch')
    expect(branch.map((f) => `${f.file}:${f.line}`), show(report)).toEqual(['CLAUDE.md:2'])
    expect(branch[0]?.claimText).toContain('master')
    expect(branch[0]?.suggestion).toBe('main')
  })
})

describe('FEAT-006 edge cases', () => {
  it('[EC-27] a flag of an outside tool (`git --no-verify`, `pnpm --filter`) is not checked', async () => {
    const root = fixture({
      'CLAUDE.md': lines('# Guide', 'Commit with `git commit --no-verify`.', 'Build with `pnpm --filter web build`.', 'Resync with `mytool sync --force`.'),
      ...MYTOOL,
    })
    const report = await check(root)
    const flags = ofType(report, 'cliFlag')
    expect(flags.map((f) => `${f.file}:${f.line}`), `only the repo bin's flag is checked:\n${show(report)}`).toEqual(['CLAUDE.md:4'])
  })

  it('[EC-28] a symbol re-exported through an index file counts as present', async () => {
    const root = fixture({
      'CLAUDE.md': lines(
        '# Guide',
        'Tokens: `src/auth/index.ts:verifyToken`.',
        'Sessions: `src/auth/index.ts:startSession`.',
        'Missing: `src/auth/index.ts:revokeToken`.',
      ),
      'src/auth/token.ts': lines('export function verifyToken(token: string) {', '  return token.length > 0', '}'),
      'src/auth/session.ts': lines('export const startSession = () => new Map()'),
      'src/auth/index.ts': lines("export { verifyToken } from './token'", "export * from './session'"),
    })
    const report = await check(root)
    const symbols = ofType(report, 'qualifiedSymbol')
    expect(symbols.map((f) => `${f.file}:${f.line}`), show(report)).toEqual(['CLAUDE.md:4'])
  })

  it('[EC-29] for a file in a language with no parser (Go, Rust), qualified symbol claims are skips with a reason', async () => {
    const root = fixture({
      'CLAUDE.md': lines('# Guide', 'Server: `cmd/server/main.go:StartServer`.', 'Parser: `src/lib.rs:parse`.', 'Tokens: `src/auth.ts:verifyToken`.'),
      'cmd/server/main.go': lines('package main', '', 'func main() {}'),
      'src/lib.rs': lines('pub fn other() {}'),
      'src/auth.ts': lines('export const signIn = () => true'),
    })
    const report = await check(root)
    expect(ofType(report, 'qualifiedSymbol').map((f) => `${f.file}:${f.line}`), show(report)).toEqual(['CLAUDE.md:4'])
    for (const line of [2, 3]) {
      expect(at(report, 'CLAUDE.md', line), `line ${line} gives no finding`).toEqual([])
      const skip = report.skips.find((s) => s.file === 'CLAUDE.md' && s.line === line)
      expect(skip, `line ${line} is a skip:\n${show(report)}`).toBeDefined()
      expect(skip?.reason.trim().length, 'the skip has a reason').toBeGreaterThan(0)
    }
  })

  it('[EC-30] in a shallow clone or with no remote, default branch claims are skips', async () => {
    const doc = { 'CLAUDE.md': lines('# Guide', 'Start from `git checkout master`.') }

    const noRemote = fixture(doc)
    const local = await check(noRemote)
    expect(ofType(local, 'defaultBranch'), show(local)).toEqual([])
    expect(local.skips.some((s) => s.file === 'CLAUDE.md' && s.line === 2), `no remote: the claim is a skip:\n${show(local)}`).toBe(true)

    const source = fixture(doc)
    withRemote(source)
    const shallow = join(tempDir('shallow'), 'clone')
    git(tmpdir(), 'clone', '-q', '--depth', '1', `file://${source}`, shallow)
    const clone = await check(shallow)
    expect(ofType(clone, 'defaultBranch'), show(clone)).toEqual([])
    expect(clone.skips.some((s) => s.file === 'CLAUDE.md' && s.line === 2), `shallow clone: the claim is a skip:\n${show(clone)}`).toBe(true)
  })

  it('[EC-34] built-in slash commands (`/compact`, `/clear`) are left out; any other unresolved one is likely at most', async () => {
    const root = fixture({ 'CLAUDE.md': lines('# Guide', 'Run `/compact` often.', 'Then `/clear`.', 'Ship with `/deploy`.') })
    const report = await check(root)
    expect(at(report, 'CLAUDE.md', 2), '`/compact` is left out').toEqual([])
    expect(at(report, 'CLAUDE.md', 3), '`/clear` is left out').toEqual([])
    const wiring = ofType(report, 'agentWiring')
    expect(wiring.map((f) => `${f.file}:${f.line}`), show(report)).toEqual(['CLAUDE.md:4'])
    expect(wiring[0]?.evidenceStrength).toBe('likely')
  })
})
