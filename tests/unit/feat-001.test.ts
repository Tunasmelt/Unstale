// FEAT-001 unit tests, through the engine index.
import { describe, expect, it } from 'vitest'

import { check, extractClaims } from '../../packages/engine/src/index.js'

const repo = (files: Record<string, string>, ignored: string[] = []) => ({
  listFiles: async () => Object.keys(files),
  readFile: async (path: string) => {
    if (files[path] === 'unreadable') throw new Error('denied')
    return files[path] ?? ''
  },
  isIgnored: async (path: string) => ignored.includes(path),
})

describe('check', () => {
  it('matches entry docs in any case, those with a path only at the root', async () => {
    const report = await check(
      repo({ 'a/agents.MD': '', '.claude/skills/x/skill.md': '', 'a/.github/copilot-instructions.md': '' }),
    )
    expect(report.entryDocs).toEqual(['a/agents.MD', '.claude/skills/x/skill.md'])
  })

  it('follows encoded and root-relative links, not ignored files, and reports what it could not process', async () => {
    const report = await check(
      repo(
        {
          'CLAUDE.md': '[a](/docs/my%20a.md#top) [b](out.md) [c](locked.md)\n' + '['.repeat(30) + ']'.repeat(30),
          'docs/my a.md': '',
          'out.md': '',
          'locked.md': 'unreadable',
        },
        ['out.md'],
      ),
    )
    expect(report.agentDocs).toEqual(['CLAUDE.md', 'docs/my a.md', 'locked.md'])
    expect(report.skips).toEqual([
      { file: 'CLAUDE.md', line: 2, reason: 'nested deeper than the parser limit' },
      { file: 'locked.md', reason: 'could not be read: denied' },
    ])
  })
})

const commands = (...body: string[]) =>
  extractClaims(['```console', ...body, '```'].join('\n'), 'a.md').map((claim) => [claim.line, claim.text])

describe('imports, tags and reference links', () => {
  const found = (...body: string[]) => extractClaims(body.join('\n'), 'a.md').map((claim) => [claim.line, claim.source, claim.text])

  it('needs a path for an import', () => {
    expect(found('@types/node @file.md @./x. @docs/y.md,')).toEqual([
      [1, 'import', './x'],
      [1, 'import', 'docs/y.md'],
    ])
  })

  it('skips frontmatter, reads shell tags in any case and reports a used definition once, at its path', () => {
    expect(found('---', 'd: `x`', '---', '```Shell-Session', 'ls', '```', '[a] and [a]', '', '[a]:', './a.md')).toEqual([
      [5, 'command', 'ls'],
      [10, 'link', './a.md'],
    ])
  })

  it('keeps the link text as written and survives many claims in one paragraph', () => {
    expect(found('[a](<my file.md>)')).toEqual([[1, 'link', 'my file.md']])
    expect(extractClaims('`a` '.repeat(200_000), 'a.md')).toHaveLength(200_000)
  })
})

describe('shell blocks', () => {
  it('takes only `$ ` lines when there are any, and does not let a heredoc body switch that on', () => {
    expect(commands('$ cat <<EOF', '> $ hidden', '> EOF', 'output << here', '$ ls')).toEqual([
      [2, 'cat <<EOF'],
      [6, 'ls'],
    ])
    expect(commands('cat <<EOF', '$ hidden', 'EOF', 'ls')).toEqual([
      [2, 'cat <<EOF'],
      [5, 'ls'],
    ])
    expect(commands('echo "<<x" $((1<<n))', 'ls')).toEqual([
      [2, 'echo "<<x" $((1<<n))'],
      [3, 'ls'],
    ])
  })
})
