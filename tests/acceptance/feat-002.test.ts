// FEAT-002 acceptance tests: core claim checks.
//
// Public interface under test (engine index):
//   check(repoSource) -> report (may be a promise)
//   repo source: listFiles(), readFile(path), isIgnored(path); paths are repo-root relative with '/'
//   report.findings: Finding[]; report.skips: { file, line?, reason }[]
//   finding: { file, line, claimType, claimText, evidenceStrength, reason, suggestion? }
//   claimType: 'path' | 'link' | 'command' | 'dependency' | 'envVar' | 'packageManager'
//   evidenceStrength: 'proven' | 'likely'
import { describe, expect, it } from 'vitest'

import * as engine from '../../packages/engine/src/index.js'

type ClaimType = 'path' | 'link' | 'command' | 'dependency' | 'envVar' | 'packageManager'

interface Finding {
  file: string
  line: number
  claimType: ClaimType
  claimText: string
  evidenceStrength: 'proven' | 'likely'
  reason: string
  suggestion?: string
}

interface Report {
  findings: Finding[]
  skips: { file: string; line?: number; reason: string }[]
}

/** A path is ignored when it equals a rule or sits below a rule that names a folder. */
const matchesRule = (path: string, rule: string) => {
  const bare = rule.replace(/\/$/, '')
  return path === bare || path === rule || path.startsWith(bare + '/')
}

async function check(files: Record<string, string>, ignored: string[] = []) {
  const run = (engine as Record<string, unknown>)['check']
  expect(run, 'the engine exports check(repoSource)').toBeTypeOf('function')
  const repoSource = {
    listFiles: async () => Object.keys(files),
    readFile: async (path: string) => {
      const content = Object.hasOwn(files, path) ? files[path] : undefined
      if (content === undefined) throw new Error(`no such file in repo source: ${path}`)
      return content
    },
    isIgnored: async (path: string) => ignored.some((rule) => matchesRule(path, rule)),
  }
  const report = await (run as (source: typeof repoSource) => Report | Promise<Report>)(repoSource)
  expect(Array.isArray(report.findings), 'the report lists findings').toBe(true)
  return report
}

const lines = (...parts: string[]) => parts.join('\n')
const sh = (...commands: string[]) => ['```sh', ...commands, '```'].join('\n')
const pkg = (body: Record<string, unknown>) => JSON.stringify(body, null, 2)

/** Findings of one claim type, ordered by file and line. */
const findingsOf = (report: Report, claimType: ClaimType) =>
  report.findings
    .filter((finding) => finding.claimType === claimType)
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line)

/** The caller-visible shape of one finding; reason must be a non-empty line. */
const finding = (fields: Partial<Finding> & Pick<Finding, 'line' | 'claimType' | 'claimText' | 'evidenceStrength'>) =>
  expect.objectContaining({ file: 'CLAUDE.md', reason: expect.stringMatching(/\S/), ...fields })

describe('FEAT-002 claim type path', () => {
  it('[REQ-006.a] a missing `src/auth.ts` gives one proven path finding; a present one gives none', async () => {
    const doc = 'Auth lives in `src/auth.ts`.'
    const missing = await check({ 'CLAUDE.md': doc })
    expect(missing.findings).toEqual([finding({ line: 1, claimType: 'path', claimText: 'src/auth.ts', evidenceStrength: 'proven' })])

    const present = await check({ 'CLAUDE.md': doc, 'src/auth.ts': 'export {}\n' })
    expect(present.findings).toEqual([])
  })

  it('[REQ-006.b] inline code `strict`, `main` and `true` are not claims', async () => {
    const report = await check({
      'CLAUDE.md': lines('Use `strict` mode on `main`; set it to `true`.', 'Old file: `src/missing.ts`.'),
    })
    expect(report.findings).toEqual([finding({ line: 2, claimType: 'path', claimText: 'src/missing.ts', evidenceStrength: 'proven' })])
  })
})

describe('FEAT-002 claim type link', () => {
  it('[REQ-007.a] a link to `docs/a.md#install` with no "Install" heading gives a proven link finding naming the anchor', async () => {
    const report = await check({
      'CLAUDE.md': lines('See [install](docs/a.md#install).', 'See [usage](docs/a.md#usage).'),
      'docs/a.md': lines('# A', '', '## Usage', '', 'Run it.'),
    })
    expect(findingsOf(report, 'link')).toEqual([
      finding({ line: 1, claimType: 'link', claimText: 'docs/a.md#install', evidenceStrength: 'proven', reason: expect.stringMatching(/install/i) }),
    ])
  })
})

describe('FEAT-002 claim type command', () => {
  it('[REQ-008.a] `pnpm test:e2e` with no such script gives a proven command finding; `--filter engine` resolves against the engine package', async () => {
    const report = await check({
      'CLAUDE.md': sh('pnpm test:e2e', 'pnpm --filter engine test', 'pnpm --filter engine build'),
      'package.json': pkg({ name: 'root', scripts: { build: 'tsc -b', lint: 'eslint .' } }),
      'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
      'packages/engine/package.json': pkg({ name: 'engine', scripts: { test: 'vitest run' } }),
    })
    expect(findingsOf(report, 'command')).toEqual([
      finding({ line: 2, claimType: 'command', claimText: 'pnpm test:e2e', evidenceStrength: 'proven' }),
      finding({ line: 4, claimType: 'command', claimText: 'pnpm --filter engine build', evidenceStrength: 'proven' }),
    ])
  })

  it('[REQ-008.b] `pnpm install`, `pnpm add x` and `npm ci` never give a command finding', async () => {
    const report = await check({
      'CLAUDE.md': sh('pnpm install', 'pnpm add x', 'npm ci', 'pnpm nope'),
      'package.json': pkg({ name: 'root', scripts: { build: 'tsc -b' } }),
      'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    })
    expect(findingsOf(report, 'command')).toEqual([finding({ line: 5, claimType: 'command', claimText: 'pnpm nope', evidenceStrength: 'proven' })])
  })
})

describe('FEAT-002 claim type dependency', () => {
  it('[REQ-009.a] `@clerk/nextjs` in no manifest gives a proven dependency finding', async () => {
    const report = await check({
      'CLAUDE.md': 'Auth uses `@clerk/nextjs`; types come from `@types/node`.',
      'package.json': pkg({ name: 'root', devDependencies: { '@types/node': '^22.0.0' } }),
    })
    expect(findingsOf(report, 'dependency')).toEqual([
      finding({ line: 1, claimType: 'dependency', claimText: '@clerk/nextjs', evidenceStrength: 'proven' }),
    ])
  })
})

describe('FEAT-002 claim type env var', () => {
  it('[REQ-010.a] `CLERK_SECRET_KEY` absent from `.env.example` and source gives a likely env var finding; present in either gives none', async () => {
    const doc = 'Set `CLERK_SECRET_KEY` before you start.'
    const base = { 'CLAUDE.md': doc, 'package.json': pkg({ name: 'root' }), 'src/index.ts': 'export const port = process.env.PORT\n' }

    const absent = await check(base)
    expect(findingsOf(absent, 'envVar')).toEqual([
      finding({ line: 1, claimType: 'envVar', claimText: 'CLERK_SECRET_KEY', evidenceStrength: 'likely' }),
    ])

    const inEnvExample = await check({ ...base, '.env.example': 'CLERK_SECRET_KEY=\n' })
    expect(findingsOf(inEnvExample, 'envVar')).toEqual([])

    const inSource = await check({ ...base, 'src/auth.ts': 'export const key = process.env.CLERK_SECRET_KEY\n' })
    expect(findingsOf(inSource, 'envVar')).toEqual([])
  })
})

describe('FEAT-002 claim type package manager', () => {
  it('[REQ-011.a] `npm install` with only `pnpm-lock.yaml` gives a proven package manager finding suggesting `pnpm install`', async () => {
    const report = await check({
      'CLAUDE.md': sh('npm install'),
      'package.json': pkg({ name: 'root', scripts: { build: 'tsc -b' } }),
      'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
    })
    expect(findingsOf(report, 'packageManager')).toEqual([
      finding({ line: 2, claimType: 'packageManager', claimText: 'npm install', evidenceStrength: 'proven', suggestion: 'pnpm install' }),
    ])
  })
})

describe('FEAT-002 finding detail', () => {
  it('[REQ-012.a] `src/auht.ts` when `src/auth.ts` exists gives a finding whose suggestion is `src/auth.ts`', async () => {
    const report = await check({ 'CLAUDE.md': lines('# Guide', '', 'Auth lives in `src/auht.ts`.'), 'src/auth.ts': 'export {}\n' })
    expect(report.findings).toEqual([
      {
        file: 'CLAUDE.md',
        line: 3,
        claimType: 'path',
        claimText: 'src/auht.ts',
        evidenceStrength: 'proven',
        reason: expect.stringMatching(/^[^\n]*\S[^\n]*$/),
        suggestion: 'src/auth.ts',
      },
    ])
  })
})

describe('FEAT-002 edge cases', () => {
  it('[EC-9] a path with placeholders or globs is not checked', async () => {
    const report = await check({
      'CLAUDE.md': lines('Add `src/<name>.ts`.', 'Each `apps/*/package.json`.', 'Route `src/routes/{id}.ts`.', 'Old file: `src/missing.ts`.'),
    })
    expect(report.findings).toEqual([finding({ line: 4, claimType: 'path', claimText: 'src/missing.ts', evidenceStrength: 'proven' })])
  })

  it('[EC-10] a path that matches a gitignore rule is not checked', async () => {
    const rules = ['.env', 'dist/', 'node_modules/']
    const report = await check(
      {
        'CLAUDE.md': lines('Copy `.env`.', 'Build to `dist/`.', 'Patch `node_modules/x`.', 'Old file: `src/missing.ts`.'),
        '.gitignore': rules.join('\n') + '\n',
      },
      rules,
    )
    expect(report.findings).toEqual([finding({ line: 4, claimType: 'path', claimText: 'src/missing.ts', evidenceStrength: 'proven' })])
  })

  it('[EC-11] a line that says to create the thing is not checked', async () => {
    const report = await check({
      'CLAUDE.md': lines(
        '```sh', // 1
        'touch src/new.ts', // 2
        'mkdir -p src/newdir', // 3
        '```', // 4
        'Create `src/created.ts` for the handler.', // 5
        'Old file: `src/missing.ts`.', // 6
      ),
    })
    expect(report.findings).toEqual([finding({ line: 6, claimType: 'path', claimText: 'src/missing.ts', evidenceStrength: 'proven' })])
  })

  it("[EC-12] a path is stale only if it fails relative to both the doc's folder and the repo root", async () => {
    const guide = 'docs/guide/GUIDE.md'
    const report = await check({
      'CLAUDE.md': 'Read [the guide](docs/guide/GUIDE.md).',
      [guide]: lines('Near: `lib/near.ts`.', 'Root: `src/root.ts`.', 'Gone: `lib/gone.ts`.'),
      'docs/guide/lib/near.ts': 'export {}\n',
      'src/root.ts': 'export {}\n',
    })
    expect(findingsOf(report, 'path')).toEqual([
      finding({ file: guide, line: 3, claimType: 'path', claimText: 'lib/gone.ts', evidenceStrength: 'proven' }),
    ])
  })

  it("[EC-13] heading anchors are matched with GitHub's heading-slug rules", async () => {
    const report = await check({
      'CLAUDE.md': lines(
        '[a](docs/a.md#setup)', // 1
        '[b](docs/a.md#setup-1)', // 2
        '[c](docs/a.md#whats-new-v2)', // 3
        '[d](docs/a.md#привет-мир)', // 4
        '[e](docs/a.md#c--rust)', // 5
        '[f](docs/a.md#setup-2)', // 6
      ),
      'docs/a.md': lines('# Setup', '', '# Setup', '', '## What’s new? (v2)', '', '## Привет мир', '', '## C++ & Rust'),
    })
    expect(findingsOf(report, 'link')).toEqual([
      finding({ line: 6, claimType: 'link', claimText: 'docs/a.md#setup-2', evidenceStrength: 'proven' }),
    ])
  })

  it('[EC-14] with no `package.json`, or with two lockfiles, command and package manager claims are skips with a reason', async () => {
    const noManifest = await check({ 'CLAUDE.md': sh('pnpm test'), 'yarn.lock': '# yarn lockfile v1\n' })
    expect(findingsOf(noManifest, 'command')).toEqual([])
    expect(findingsOf(noManifest, 'packageManager')).toEqual([])
    expect(noManifest.skips).toContainEqual(expect.objectContaining({ file: 'CLAUDE.md', line: 2, reason: expect.stringMatching(/\S/) }))

    const twoLockfiles = await check({
      'CLAUDE.md': sh('npm run build'),
      'package.json': pkg({ name: 'root', scripts: { build: 'tsc -b' } }),
      'pnpm-lock.yaml': "lockfileVersion: '9.0'\n",
      'package-lock.json': '{}\n',
    })
    expect(findingsOf(twoLockfiles, 'packageManager')).toEqual([])
    expect(twoLockfiles.skips).toContainEqual(expect.objectContaining({ file: 'CLAUDE.md', line: 2, reason: expect.stringMatching(/\S/) }))
  })

  it('[EC-15] a Windows-style backslash path is treated as the same path', async () => {
    const report = await check({
      'CLAUDE.md': lines('Auth: `src\\auth.ts`.', 'Gone: `src\\gone.ts`.'),
      'src/auth.ts': 'export {}\n',
    })
    expect(findingsOf(report, 'path')).toEqual([
      finding({ line: 2, claimType: 'path', claimText: expect.stringMatching(/^src[\\/]gone\.ts$/), evidenceStrength: 'proven' }),
    ])
  })
})
