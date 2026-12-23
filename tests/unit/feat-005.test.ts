// FEAT-005 unit tests: hunk building, rename history and fixable.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { editLine, splitLines, unifiedDiff } from '../../apps/cli/src/hunk.js'
import { fixable, run } from '../../apps/cli/src/index.js'
import { followRename, renameHistory } from '../../apps/cli/src/rename-history.js'

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

describe('splitLines', () => {
  it('keeps each line ending so joining gives the same text', () => {
    const text = 'a\r\nb\nc\rd'
    const lines = splitLines(text)
    expect(lines.map((l) => l.text)).toEqual(['a', 'b', 'c', 'd'])
    expect(lines.map((l) => l.text + l.end).join('')).toBe(text)
  })
})

describe('editLine', () => {
  it('replaces the backticked occurrence before a bare one', () => {
    expect(editLine('old src/a.ts; see `src/a.ts`.', [{ claimText: 'src/a.ts', replacement: 'lib/a.ts' }])).toBe('old src/a.ts; see `lib/a.ts`.')
  })

  it('applies two replacements on one line', () => {
    expect(
      editLine('`x/a.ts` and `x/b.ts`', [
        { claimText: 'x/b.ts', replacement: 'y/b.ts' },
        { claimText: 'x/a.ts', replacement: 'y/a.ts' },
      ]),
    ).toBe('`y/a.ts` and `y/b.ts`')
  })

  it('gives undefined when the claim text is not on the line', () => {
    expect(editLine('nothing here', [{ claimText: 'src/a.ts', replacement: 'lib/a.ts' }])).toBeUndefined()
  })
})

describe('unifiedDiff', () => {
  it('prints file headers and one @@ block per hunk', () => {
    expect(unifiedDiff('CLAUDE.md', [{ line: 2, before: 'old', after: 'new' }])).toBe('--- a/CLAUDE.md\n+++ b/CLAUDE.md\n@@ -2,1 +2,1 @@\n-old\n+new\n')
  })
})

describe('rename history', () => {
  it('follows a rename chain to a path that exists', () => {
    const root = mkdtempSync(join(tmpdir(), 'unstale-unit-005-'))
    made.push(root)
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=u', '-c', 'user.email=u@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'pipe' })
    const put = (path: string, content: string) => {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), content)
    }
    put('a.ts', 'export const value = "a long enough body to be found as a rename"\n')
    git('init', '-q')
    git('add', '-A')
    git('commit', '-q', '-m', 'one')
    mkdirSync(join(root, 'b'))
    git('mv', 'a.ts', 'b/a.ts')
    git('commit', '-q', '-m', 'two')
    git('mv', 'b/a.ts', 'c.ts')
    git('commit', '-q', '-m', 'three')
    const history = renameHistory(root)
    expect(followRename(history, 'a.ts', (p) => p === 'c.ts')).toBe('c.ts')
    expect(followRename(history, 'zz.ts', () => true)).toBeUndefined()
  })

  it('is empty outside a git repo', () => {
    const root = mkdtempSync(join(tmpdir(), 'unstale-unit-005-'))
    made.push(root)
    expect(renameHistory(root).size).toBe(0)
  })
})

describe('fix through run', () => {
  it('swaps only the script name in a stale command', async () => {
    const root = mkdtempSync(join(tmpdir(), 'unstale-unit-005-'))
    made.push(root)
    writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { build: 'tsc' } }))
    writeFileSync(join(root, 'CLAUDE.md'), 'Run `npm run biuld` first.\n')
    const result = await run(['fix', '--yes'], { cwd: root })
    expect(result.exitCode).toBe(0)
    expect(readFileSync(join(root, 'CLAUDE.md'), 'utf8')).toBe('Run `npm run build` first.\n')
    expect(result.stdout).toMatch(/1 fixed, 0 remaining/)
  })
})

describe('fixable', () => {
  const finding = { file: 'CLAUDE.md', line: 1, claimText: 'src/a.ts', reason: 'gone', evidenceStrength: 'proven', suggestion: 'lib/a.ts' } as const
  it('needs proven, a fixable claim type and a suggestion', () => {
    expect(fixable({ ...finding, claimType: 'path' })).toBe(true)
    expect(fixable({ ...finding, claimType: 'dependency' })).toBe(false)
    expect(fixable({ ...finding, claimType: 'path', suggestion: undefined })).toBe(false)
  })
})
