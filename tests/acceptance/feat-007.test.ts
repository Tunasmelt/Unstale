// FEAT-007 acceptance tests: value checks.
//
// Public interface under test (cli index, apps/cli/src/index.ts):
//   run(['check', '--json'], { cwd }) -> { exitCode, stdout, stderr }; stdout is the `--json` report
//   (findings: { file, line, claimType, claimText, evidenceStrength, reason, suggestion? }[], skips: { file, line?, reason }[]).
//   `.unstale.yml` `claimTypes:` turns claim types on or off (block form, `name: on`).
// PROPOSED (new):
//   - Claim type names, used in findings' claimType, in `.unstale.yml` claimTypes and in the engine ClaimType enum:
//     tool version `toolVersion`, code-block import `codeBlockImport`, replaced tool `replacedTool`.
//   - All three are unmeasured, so off by default (REQ-031); these fixtures turn them on in `.unstale.yml`.
//   - The `--json` report schema accepts the three new claimType values.
//   - A code-block import finding's line is a line inside the fenced code block that holds the import.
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

const NEW_TYPES = ['toolVersion', 'codeBlockImport', 'replacedTool']
const ALL_ON = ['version: 1', 'claimTypes:', ...NEW_TYPES.map((t) => `  ${t}: on`)].join('\n') + '\n'

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

const lines = (...parts: string[]) => parts.join('\n') + '\n'
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    cwd,
    stdio: 'pipe',
  })

const write = (root: string, files: Record<string, string>) => {
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, content)
  }
}

/** A committed git repo on branch `main` with these files; `.unstale.yml` turns every new claim type on. */
function fixture(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'unstale-feat-007-repo-'))
  made.push(root)
  write(root, { '.unstale.yml': ALL_ON, ...files })
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '--no-verify', '-m', 'fixture')
  return root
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

describe('FEAT-007 tool version', () => {
  it('[REQ-038.a] `nvm use 18` with `engines.node` of `>=20` gives a tool version finding; `.nvmrc` 18 and doc 18 give none', async () => {
    const doc = { 'CLAUDE.md': lines('# Guide', 'Switch Node with `nvm use 18`.') }

    const conflict = await check(
      fixture({ ...doc, 'package.json': json({ name: 'app', private: true, engines: { node: '>=20' } }) }),
    )
    const versions = ofType(conflict, 'toolVersion')
    expect(versions.map((f) => `${f.file}:${f.line}`), show(conflict)).toEqual(['CLAUDE.md:2'])
    expect(versions[0]?.claimText).toContain('18')

    const agree = await check(fixture({ ...doc, '.nvmrc': '18\n', 'package.json': json({ name: 'app', private: true }) }))
    expect(ofType(agree, 'toolVersion'), show(agree)).toEqual([])
    expect(at(agree, 'CLAUDE.md', 2), show(agree)).toEqual([])
  })

  it('[REQ-038.b] `react@17` when the manifest says `^19` gives a tool version finding', async () => {
    const root = fixture({
      'CLAUDE.md': lines('# Guide', 'Install with `npm install react@17`.', 'Or with `npm install react@19`.'),
      'package.json': json({ name: 'app', private: true, dependencies: { react: '^19.0.0' } }),
    })
    const report = await check(root)
    const versions = ofType(report, 'toolVersion')
    expect(versions.map((f) => `${f.file}:${f.line}`), show(report)).toEqual(['CLAUDE.md:2'])
    expect(versions[0]?.claimText).toContain('react@17')
  })
})

describe('FEAT-007 code-block import', () => {
  it('[REQ-039.a] a code block importing `parse` from `./src/parser`, where `parser.ts` exports no `parse`, gives a code-block import finding; an outside package import is not a claim', async () => {
    const root = fixture({
      'CLAUDE.md': lines(
        '# Guide', // 1
        'Parse a doc like this:', // 2
        '```ts', // 3
        "import { parse } from './src/parser'", // 4
        "import { tokenize } from './src/parser'", // 5
        "import { z } from 'zod'", // 6
        '```', // 7
      ),
      'package.json': json({ name: 'app', private: true }),
      'src/parser.ts': lines('export function tokenize(text: string) {', "  return text.split(' ')", '}'),
    })
    const report = await check(root)
    const imports = ofType(report, 'codeBlockImport')
    expect(imports, show(report)).toHaveLength(1)
    expect(imports[0]?.file).toBe('CLAUDE.md')
    expect(imports[0]?.line, `the finding sits in the code block:\n${show(report)}`).toBeGreaterThanOrEqual(3)
    expect(imports[0]?.line).toBeLessThanOrEqual(7)
    expect(imports[0]?.claimText).toContain('parse')
    expect(imports[0]?.claimText).not.toContain('tokenize')

    expect(at(report, 'CLAUDE.md', 6), 'an outside package import is not a claim').toEqual([])
    expect(report.findings.filter((f) => f.claimText.includes('zod')), 'no finding names the outside package').toEqual([])
  })
})

describe('FEAT-007 replaced tool', () => {
  it('[REQ-040.a] `npx tslint .` with tslint in no manifest and eslint present gives a replaced tool finding with the suggestion eslint', async () => {
    const root = fixture({
      'CLAUDE.md': lines('# Guide', 'Lint with `npx tslint .`.', 'Or with `npx eslint .`.'),
      'package.json': json({ name: 'app', private: true, devDependencies: { eslint: '^9.0.0' } }),
    })
    const report = await check(root)
    const replaced = ofType(report, 'replacedTool')
    expect(replaced.map((f) => `${f.file}:${f.line}`), show(report)).toEqual(['CLAUDE.md:2'])
    expect(replaced[0]?.claimText).toContain('tslint')
    expect(replaced[0]?.suggestion).toBe('eslint')
  })
})

describe('FEAT-007 edge cases', () => {
  it('[EC-31] with ranges on both sides (doc `>=18`, repo `>=20`), the tool version claim is stale when the doc allows a version the repo forbids', async () => {
    const root = fixture({
      'CLAUDE.md': lines('# Guide', 'Needs `node@>=18`.', 'Needs `node@>=20`.', 'Needs `node@>=22`.'),
      'package.json': json({ name: 'app', private: true, engines: { node: '>=20' } }),
    })
    const report = await check(root)
    const versions = ofType(report, 'toolVersion')
    expect(versions.map((f) => `${f.file}:${f.line}`), show(report)).toEqual(['CLAUDE.md:2'])
    expect(versions[0]?.claimText).toContain('>=18')
  })

  it('[EC-35] for a code block in a language with no parser, code-block import claims are skips with a reason', async () => {
    const root = fixture({
      'CLAUDE.md': lines(
        '# Guide', // 1
        'In Rust:', // 2
        '```rust', // 3
        'use crate::parser::parse;', // 4
        '```', // 5
        'In TypeScript:', // 6
        '```ts', // 7
        "import { parse } from './src/parser'", // 8
        '```', // 9
      ),
      'package.json': json({ name: 'app', private: true }),
      'src/parser.rs': lines('pub fn tokenize() {}'),
      'src/parser.ts': lines('export const tokenize = (text: string) => text.split(" ")'),
    })
    const report = await check(root)

    const imports = ofType(report, 'codeBlockImport')
    expect(imports.map((f) => f.file), `only the TS block is checked:\n${show(report)}`).toEqual(['CLAUDE.md'])
    expect(imports[0]?.line).toBeGreaterThanOrEqual(7)

    for (const line of [3, 4, 5]) expect(at(report, 'CLAUDE.md', line), `line ${line} gives no finding`).toEqual([])
    const skip = report.skips.find((s) => s.file === 'CLAUDE.md' && s.line !== undefined && s.line >= 3 && s.line <= 5)
    expect(skip, `the Rust block import is a skip:\n${show(report)}`).toBeDefined()
    expect(skip?.reason.trim().length, 'the skip has a reason').toBeGreaterThan(0)
  })
})
