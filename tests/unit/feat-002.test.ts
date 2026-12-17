// FEAT-002 unit tests, through findStale(repo, claims) in the engine's finding module.
import { describe, expect, it } from 'vitest'

import { extractClaims } from '../../packages/engine/src/index.js'
import { findStale } from '../../packages/engine/src/finding.js'

const repo = (files: Record<string, string>, ignored: string[] = []) => ({
  listFiles: async () => Object.keys(files),
  readFile: async (path: string) => {
    const content = files[path]
    if (content === undefined) throw new Error(`missing ${path}`)
    return content
  },
  isIgnored: async (path: string) => ignored.some((rule) => path === rule || path.startsWith(rule.replace(/\/$/, '') + '/')),
})

/** Findings for every markdown file in the fixture. */
async function run(files: Record<string, string>, ignored: string[] = []) {
  const claims = Object.entries(files)
    .filter(([path]) => path.endsWith('.md'))
    .flatMap(([path, content]) => extractClaims(content, path))
  return findStale(repo(files, ignored), claims)
}

describe('path', () => {
  it('flags a missing path and not a present one', async () => {
    const { findings } = await run({ 'CLAUDE.md': '`src/a.ts` and `src/b.ts`', 'src/a.ts': '' })
    expect(findings.map((f) => [f.claimType, f.claimText, f.evidenceStrength])).toEqual([['path', 'src/b.ts', 'proven']])
  })

  it('skips words, placeholders, globs, ignored paths and things the line creates', async () => {
    const { findings } = await run(
      {
        'CLAUDE.md': [
          '`true` `main` `src/<n>.ts` `a/*/b.json` `{id}` `.env` `dist/` `x/y.ts`',
          'Create `src/new.ts`. Old: `src/old.ts`.',
        ].join('\n'),
      },
      ['dist/', 'x/'],
    )
    expect(findings.map((f) => [f.line, f.claimText])).toEqual([[2, 'src/old.ts']])
  })

  it("resolves from the doc's folder or the root, with backslashes, and suggests the single closest file", async () => {
    const { findings } = await run({
      'docs/G.md': '`lib/n.ts` `src/r.ts` `src\\r.ts` `src/rr.ts` `lib/gone.ts` `api.ts`',
      'docs/lib/n.ts': '',
      'src/r.ts': '',
      'pkg/api.ts': '',
    })
    expect(findings.map((f) => [f.claimText, f.suggestion])).toEqual([
      ['src/rr.ts', 'src/r.ts'],
      ['lib/gone.ts', undefined],
    ])
  })
})

describe('link', () => {
  it('flags a missing target or an anchor with no matching GitHub heading slug', async () => {
    const { findings } = await run({
      'CLAUDE.md': [
        '[a](docs/a.md#setup) [b](docs/a.md#setup-1) [c](docs/a.md#c--rust) [d](docs/a.md#привет-мир)',
        '[e](docs/a.md#nope) [f](docs/gone.md) [g](#local) [h](#missing) [i](docs/a.md#%D0%BF%D1%80%D0%B8%D0%B2%D0%B5%D1%82-%D0%BC%D0%B8%D1%80)',
        '## Local',
      ].join('\n'),
      'docs/a.md': '# Setup\n\n# Setup\n\n## C++ & Rust\n\n## Привет `мир`\n',
    })
    expect(findings.map((f) => [f.claimType, f.claimText])).toEqual([
      ['link', 'docs/a.md#nope'],
      ['link', 'docs/gone.md'],
      ['link', '#missing'],
    ])
    expect(findings[0]?.reason).toMatch(/nope/)
  })
})

describe('dependency and env var', () => {
  it('flags a scoped package in no manifest, suggesting one a single edit away; workspace names count', async () => {
    const { findings } = await run({
      'CLAUDE.md': '`@clerk/nextjs` `@types/node` `@acme/ui` `@types/nod` `@x/y@2`',
      'package.json': JSON.stringify({ devDependencies: { '@types/node': '1' } }),
      'ui/package.json': JSON.stringify({ name: '@acme/ui' }),
    })
    expect(findings.map((f) => [f.claimType, f.claimText, f.evidenceStrength, f.suggestion])).toEqual([
      ['dependency', '@clerk/nextjs', 'proven', undefined],
      ['dependency', '@types/nod', 'proven', '@types/node'],
      ['dependency', '@x/y@2', 'proven', undefined],
    ])
  })

  it('flags an env var in no .env example and no source file as likely', async () => {
    const { findings } = await run({
      'CLAUDE.md': '`A_KEY` `B_KEY` `C_KEY` `NOUNDERSCORE`\n```sh\nD_KEY=1 pnpm x\n```',
      '.env.sample': 'A_KEY=\n',
      'src/x.ts': 'process.env.B_KEY',
      'docs/other.md': 'C_KEY',
    })
    expect(findings.filter((f) => f.claimType === 'envVar').map((f) => [f.claimText, f.evidenceStrength])).toEqual([
      ['C_KEY', 'likely'],
      ['D_KEY', 'likely'],
    ])
  })
})

const sh = (...lines: string[]) => ['```sh', ...lines, '```'].join('\n')
const pkg = (body: object) => JSON.stringify(body)

describe('command and package manager', () => {
  it('resolves scripts by nearest manifest, filter, dir and yarn workspace; built-ins are not claims', async () => {
    const { findings } = await run({
      'CLAUDE.md': sh(
        'pnpm tset', // 2
        'pnpm run lint', // 3
        'pnpm --filter=@a/eng test', // 4
        'pnpm -C packages/eng build', // 5
        'yarn workspace @a/eng test', // 6
        'npm test', // 7
        'npm run-script x', // 8
        'pnpm install && pnpm add y', // 9
        'pnpm -r build', // 10
      ),
      'package.json': pkg({ scripts: { test: '', lint: '' } }),
      'packages/eng/package.json': pkg({ name: '@a/eng', scripts: { test: '' } }),
      'yarn.lock': '',
      'pnpm-lock.yaml': '',
    })
    expect(findings.map((f) => [f.line, f.claimText, f.suggestion])).toEqual([
      [2, 'pnpm tset', 'test'],
      [5, 'pnpm -C packages/eng build', undefined],
      [8, 'npm run-script x', undefined],
    ])
  })

  it('flags a manager other than the single lockfile, and skips with a reason when it cannot tell', async () => {
    const one = await run({ 'CLAUDE.md': sh('yarn add x', 'npm ci', 'pnpm i'), 'package.json': pkg({}), 'bun.lock': '' })
    expect(one.findings.map((f) => [f.claimType, f.suggestion])).toEqual([
      ['packageManager', 'bun add x'],
      ['packageManager', 'bun install --frozen-lockfile'],
      ['packageManager', 'bun install'],
    ])
    const none = await run({ 'CLAUDE.md': sh('pnpm build'), 'pnpm-lock.yaml': '' })
    expect(none.findings).toEqual([])
    expect(none.skips.map((s) => s.line)).toEqual([2, 2])
  })

  it('checks make targets against the Makefile', async () => {
    const { findings, skips } = await run({
      'CLAUDE.md': sh('make build', 'make tset', 'make -C sub x'),
      Makefile: '.PHONY: build test\nbuild: dep\n\tgo build\ntest:\n\tgo test\n',
    })
    expect(findings.map((f) => [f.line, f.claimText, f.suggestion])).toEqual([[3, 'make tset', 'test']])
    expect(skips.map((s) => s.line)).toEqual([4])
  })
})

describe('inline code routing', () => {
  it('treats inline package manager commands as command claims, not paths', async () => {
    const { findings } = await run({ 'CLAUDE.md': 'Run `pnpm test:e2e`.', 'package.json': pkg({ scripts: {} }), 'pnpm-lock.yaml': '' })
    expect(findings.map((f) => [f.claimType, f.claimText])).toEqual([['command', 'pnpm test:e2e']])
  })
})
