// FEAT-001 acceptance tests: agent doc discovery and claim extraction.
//
// Public interface under test (engine index):
//   check(repoSource) -> report (may be a promise)
//   repo source: listFiles(), readFile(path), isIgnored(path); paths are repo-root relative with '/'
//   report: { entryDocs: string[], agentDocs: string[], claims: ExtractedClaim[], skips: { file, line?, reason }[] }
import { describe, expect, it } from 'vitest'

import * as engine from '../../packages/engine/src/index.js'

interface Claim {
  file: string
  line: number
  source: 'inlineCode' | 'link' | 'import' | 'command'
  text: string
}

interface Report {
  entryDocs: string[]
  agentDocs: string[]
  claims: Claim[]
  skips: { file: string; line?: number; reason: string }[]
}

async function check(files: Record<string, string>, ignored: string[] = []) {
  const run = (engine as Record<string, unknown>)['check']
  expect(run, 'the engine exports check(repoSource)').toBeTypeOf('function')
  const reads: string[] = []
  const repoSource = {
    listFiles: async () => Object.keys(files),
    readFile: async (path: string) => {
      reads.push(path)
      const content = Object.hasOwn(files, path) ? files[path] : undefined
      if (content === undefined) throw new Error(`no such file in repo source: ${path}`)
      return content
    },
    isIgnored: async (path: string) => ignored.includes(path),
  }
  const report = await (run as (source: typeof repoSource) => Report | Promise<Report>)(repoSource)
  return { report, reads }
}

const lines = (...parts: string[]) => parts.join('\n')

/** Claims of one agent doc, ordered by line. */
const claimsOf = (report: Report, file = 'CLAUDE.md') =>
  report.claims.filter((claim) => claim.file === file).sort((a, b) => a.line - b.line)

const claim = (line: number, source: Claim['source'], text: string, file = 'CLAUDE.md') => ({ file, line, source, text })

describe('FEAT-001 entry docs and agent docs', () => {
  it('[REQ-001.a] finds exactly the entry docs that are not gitignored', async () => {
    const expected = ['README.md', 'apps/web/CLAUDE.md', '.cursor/rules/style.mdc', '.github/copilot-instructions.md']
    const files = Object.fromEntries([...expected, 'node_modules/x/README.md'].map((path) => [path, '# Doc\n']))
    const { report } = await check(files, ['node_modules/x/README.md'])
    expect([...report.entryDocs].sort()).toEqual([...expected].sort())
  })

  it('[REQ-002.a] the agent doc set follows relative links transitively and nothing else', async () => {
    const { report } = await check({
      'CLAUDE.md': 'See [A](docs/A.md).\n',
      'docs/A.md': 'See [B](B.md).\n',
      'docs/B.md': '# B\n',
      'docs/C.md': '# C\n',
    })
    expect([...report.agentDocs].sort()).toEqual(['CLAUDE.md', 'docs/A.md', 'docs/B.md'])
  })

  it('[REQ-002.b] agent docs that link to each other are each included once', async () => {
    const { report } = await check({
      'CLAUDE.md': 'See [A](docs/A.md).\n',
      'docs/A.md': 'Back to [the entry doc](../CLAUDE.md).\n',
    })
    expect([...report.agentDocs].sort()).toEqual(['CLAUDE.md', 'docs/A.md'])
    expect(report.claims).toHaveLength(2)
  })

  it('[REQ-002.c] the agent doc set follows `@path` imports transitively, relative to the importing doc', async () => {
    const { report } = await check({
      'CLAUDE.md': '@docs/rules.md\n',
      'docs/rules.md': '@./style.md\n',
      'docs/style.md': '# Style\n',
    })
    expect([...report.agentDocs].sort()).toEqual(['CLAUDE.md', 'docs/rules.md', 'docs/style.md'])
  })
})

describe('FEAT-001 claim extraction', () => {
  it('[REQ-003.a] inline code, a link, an import and a shell command give four claims with their lines', async () => {
    const { report } = await check({
      'CLAUDE.md': lines('# Guide', '', 'Use `src/a.ts`.', '', '[Setup](./setup.md)', '', '@docs/rules.md', '', '```sh', 'pnpm test', '```'),
      'setup.md': '',
      'docs/rules.md': '',
    })
    expect(claimsOf(report)).toEqual([
      claim(3, 'inlineCode', 'src/a.ts'),
      claim(5, 'link', './setup.md'),
      claim(7, 'import', 'docs/rules.md'),
      claim(10, 'command', 'pnpm test'),
    ])
  })

  it('[REQ-003.b] claims inside a table cell carry the line of the row', async () => {
    const { report } = await check({
      'CLAUDE.md': lines('| File | Notes |', '| --- | --- |', '| `src/a.ts` | x |', '| y | [Guide](./guide.md) |'),
    })
    expect(claimsOf(report)).toEqual([claim(3, 'inlineCode', 'src/a.ts'), claim(4, 'link', './guide.md')])
  })

  it('[REQ-003.c] shell blocks honour `$ ` lines, backslash joins and heredoc bodies', async () => {
    const { report } = await check({
      'CLAUDE.md': lines(
        '```sh', // 1
        '$ pnpm build \\', // 2
        '  --filter web', // 3
        'build finished', // 4
        '$ pnpm test', // 5
        '```', // 6
        '', // 7
        '```sh', // 8
        "cat <<'EOF' > notes.txt", // 9
        'pnpm fake', // 10
        'EOF', // 11
        'pnpm lint', // 12
        '```', // 13
      ),
    })
    const commands = claimsOf(report).map((item) => ({ ...item, text: item.text.replace(/\s+/g, ' ') }))
    expect(commands).toEqual([
      claim(2, 'command', 'pnpm build --filter web'),
      claim(5, 'command', 'pnpm test'),
      claim(9, 'command', "cat <<'EOF' > notes.txt"),
      claim(12, 'command', 'pnpm lint'),
    ])
  })

  it('[REQ-003.d] a reference-style link claim reports the line of its definition', async () => {
    const { report } = await check({
      'CLAUDE.md': lines('See the [API][api] docs.', '', 'More prose.', '', '[api]: ./API.md'),
    })
    expect(claimsOf(report)).toEqual([claim(5, 'link', './API.md')])
  })
})

describe('FEAT-001 skips and limits', () => {
  it('[REQ-004.a] content nested deeper than the parser limit is a skip naming the file and line', async () => {
    const { report } = await check({
      'CLAUDE.md': lines('# Guide', '', '> '.repeat(1_000) + '`src/deep.ts`'),
    })
    expect(report.skips).toContainEqual(expect.objectContaining({ file: 'CLAUDE.md', line: 3, reason: expect.stringMatching(/\S/) }))
  })

  it('[REQ-005.a] a 1 MB file of long punctuation runs after `@` is extracted in under 2 seconds', async () => {
    const content = '@' + '.'.repeat(1_048_574) + 'a'
    expect(content).toHaveLength(1_048_576)
    const started = performance.now()
    const { report } = await check({ 'CLAUDE.md': content })
    expect(performance.now() - started).toBeLessThan(2_000)
    expect(report.skips).toEqual([])
  }, 30_000)

  it('[REQ-005.b] a file of 1 MB plus 1 byte is a skip with reason "too large"', async () => {
    const { report } = await check({ 'CLAUDE.md': 'x'.repeat(1_048_577) })
    expect(report.skips).toContainEqual(expect.objectContaining({ file: 'CLAUDE.md', reason: 'too large' }))
  })
})

describe('FEAT-001 edge cases', () => {
  it('[EC-1] CRLF line endings give the same claim lines as LF', async () => {
    const doc = ['# Guide', '', 'Use `src/a.ts`', 'and [B](./b.md).', '', '```sh', 'pnpm test', '```']
    const lf = await check({ 'CLAUDE.md': doc.join('\n') })
    const crlf = await check({ 'CLAUDE.md': doc.join('\r\n') })
    const expected = [claim(3, 'inlineCode', 'src/a.ts'), claim(4, 'link', './b.md'), claim(7, 'command', 'pnpm test')]
    expect(claimsOf(lf.report)).toEqual(expected)
    expect(claimsOf(crlf.report)).toEqual(expected)
  })

  it('[EC-2] a link to a non-markdown file is a claim and is not followed', async () => {
    const { report, reads } = await check({
      'CLAUDE.md': lines('[Logo](./logo.png)', '[Source](./src/a.ts)'),
      'logo.png': 'png',
      'src/a.ts': 'export {}',
    })
    expect(claimsOf(report)).toEqual([claim(1, 'link', './logo.png'), claim(2, 'link', './src/a.ts')])
    expect(report.agentDocs).toEqual(['CLAUDE.md'])
    expect(reads).not.toContain('logo.png')
    expect(reads).not.toContain('src/a.ts')
  })

  it('[EC-3] a link outside the repo root is a claim and its target is never read', async () => {
    const { report, reads } = await check({ 'CLAUDE.md': '[Out](../../x.md)', 'x.md': '# inside the repo root\n' })
    expect(claimsOf(report)).toEqual([claim(1, 'link', '../../x.md')])
    expect(report.agentDocs).toEqual(['CLAUDE.md'])
    expect(reads.filter((path) => path !== 'CLAUDE.md')).toEqual([])
  })

  it('[EC-4] YAML frontmatter at the top of an agent doc is not extracted', async () => {
    const { report } = await check({
      'CLAUDE.md': lines('---', 'description: "`src/front.ts` [x](./front.md) @docs/front.md"', '---', '', 'Use `src/a.ts`.'),
    })
    expect(claimsOf(report)).toEqual([claim(5, 'inlineCode', 'src/a.ts')])
  })

  it('[EC-5] every shell tag, in any letter case, is treated as shell', async () => {
    const tags = ['bash', 'sh', 'shell', 'zsh', 'console', 'shell-session', 'BASH', 'Sh', 'Shell', 'ZSH', 'Console', 'Shell-Session']
    const { report } = await check({ 'CLAUDE.md': tags.flatMap((tag) => ['```' + tag, `run ${tag}`, '```']).join('\n') })
    expect(claimsOf(report)).toEqual(tags.map((tag, index) => claim(index * 3 + 2, 'command', `run ${tag}`)))
  })

  it('[EC-6] only `@` plus a path is an import, not a package name or an email address', async () => {
    const { report } = await check({
      'CLAUDE.md': lines(
        'Install @types/node and @scope/pkg, then write to dev@example.com.', // 1
        '@docs/rules.md', // 2
        '@./notes', // 3
        '@../shared', // 4
        '@~/global.md', // 5
      ),
    })
    expect(claimsOf(report)).toEqual([
      claim(2, 'import', 'docs/rules.md'),
      claim(3, 'import', './notes'),
      claim(4, 'import', '../shared'),
      claim(5, 'import', '~/global.md'),
    ])
  })

  it('[EC-7] remote links are not claims', async () => {
    const { report } = await check({
      'CLAUDE.md': lines('[a](https://example.com/a.md)', '[b](mailto:dev@example.com)', '[c](//example.com/c.md)', '[d](./local.md)'),
    })
    expect(claimsOf(report)).toEqual([claim(4, 'link', './local.md')])
  })

  it('[EC-8] an empty agent doc or one without claims gives zero claims and no skip', async () => {
    const { report } = await check({ 'CLAUDE.md': '', 'README.md': '# Title\n\nOnly prose here.\n' })
    expect([...report.agentDocs].sort()).toEqual(['CLAUDE.md', 'README.md'])
    expect(report.claims).toEqual([])
    expect(report.skips).toEqual([])
  })
})
