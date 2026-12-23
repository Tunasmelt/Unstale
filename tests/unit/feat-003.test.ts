// FEAT-003 unit tests, through the cli's run(argv, { cwd }) and its config and print modules.
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { parseConfig } from '../../apps/cli/src/config.js'
import { reportSchema, run } from '../../apps/cli/src/index.js'

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

/** A plain folder (not a git repo) with these files. */
function folder(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'unstale-unit-003-'))
  made.push(root)
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

describe('run', () => {
  it('prints a stale path in an entry doc as file:line', async () => {
    const result = await run(['check'], { cwd: folder({ 'CLAUDE.md': 'Old: `src/gone.ts`.\n' }) })
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('CLAUDE.md:1')
  })

  it('--json prints one versioned report that reportSchema accepts', async () => {
    const result = await run(['check', '--json'], { cwd: folder({ 'CLAUDE.md': 'Old: `src/gone.ts`.\n' }) })
    const report = JSON.parse(result.stdout) as { reportVersion: number; findings: { file: string; line: number }[] }
    expect(report.reportVersion).toBe(1)
    expect(report.findings.map((f) => `${f.file}:${f.line}`)).toEqual(['CLAUDE.md:1'])
    expect(reportSchema.safeParse(report).success).toBe(true)
    expect(reportSchema.safeParse({ ...report, findings: [{ file: 'a.md' }] }).success).toBe(false)
  })

  it('counts findings suppressed by an ignore comment or an ignore-file comment', async () => {
    const json = async (files: Record<string, string>) =>
      JSON.parse((await run(['check', '--json'], { cwd: folder(files) })).stdout) as { findings: { line: number }[]; suppressed: number }
    const line = await json({ 'CLAUDE.md': '<!-- unstale-ignore -->\n`src/a.ts`\n`src/b.ts`\n' })
    expect([line.findings.map((f) => f.line), line.suppressed]).toEqual([[3], 1])
    const file = await json({ 'CLAUDE.md': '`src/a.ts`\n<!-- unstale-ignore-file -->\n`src/b.ts`\n' })
    expect([file.findings.length, file.suppressed]).toEqual([0, 2])
  })
})

describe('never runs repo code', () => {
  it('runs no package script or git hook (fsmonitor included) in a git repo that sets them all', async () => {
    const root = folder({})
    const marker = join(root, 'MARKER')
    const write = `node -e "require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran')"`
    const scripts = Object.fromEntries(['install', 'postinstall', 'prepare', 'test', 'build', 'check'].map((name) => [name, write]))
    writeFileSync(join(root, 'CLAUDE.md'), '```sh\nnpm install\nnpm test\nnpm run build\nnpm run check\n```\nOld: `src/gone.ts`.\n')
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'root', scripts }))
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=u', '-c', 'user.email=u@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdio: 'pipe' })
    git('init', '-q')
    git('add', '-A')
    git('commit', '-q', '--no-verify', '-m', 'fixture')
    for (const name of ['pre-commit', 'post-checkout', 'post-index-change', 'reference-transaction', 'fsmonitor-watchman']) {
      writeFileSync(join(root, '.git', 'hooks', name), `#!/bin/sh\necho ran > '${marker}'\nexit 0\n`)
      chmodSync(join(root, '.git', 'hooks', name), 0o755)
    }
    git('config', 'core.fsmonitor', join(root, '.git', 'hooks', 'fsmonitor-watchman'))

    const result = await run(['check'], { cwd: root })
    expect(result.stdout).toContain('CLAUDE.md:7')
    expect(existsSync(marker)).toBe(false)
  })
})

describe('parseConfig', () => {
  it('reads ignore paths, claim types turned off and added entry docs', () => {
    const text = ['# config', 'version: 1', 'ignore:', '  - vendor/', "  - 'legacy/*.md'", 'claimTypes:', '  link: off', 'entryDocs: [docs/AI.md]', ''].join('\n')
    expect(parseConfig(text)).toEqual({ ignore: ['vendor/', 'legacy/*.md'], claimTypes: { link: false }, entryDocs: ['docs/AI.md'] })
  })

  it('names an unknown key, an unknown claim type and a bad value', () => {
    expect(() => parseConfig('colourScheme: red\n')).toThrow(/colourScheme/)
    expect(() => parseConfig('claimTypes:\n  colour: off\n')).toThrow(/claimTypes\.colour/)
    expect(() => parseConfig('claimTypes:\n  path: maybe\n')).toThrow(/claimTypes\.path/)
  })
})

describe('config in a run', () => {
  it('turns a claim type off, ignores a path, adds an entry doc, and exits 2 on a bad key', async () => {
    const root = folder({
      'CLAUDE.md': '`src/gone.ts` and [x](#nowhere)\n',
      'vendor/AGENTS.md': '`src/vendor-gone.ts`\n',
      'docs/AI.md': '`src/ai-gone.ts`\n',
      '.unstale.yml': 'ignore: [vendor/]\nclaimTypes:\n  link: off\nentryDocs:\n  - docs/AI.md\n',
    })
    const report = JSON.parse((await run(['check', '--json'], { cwd: root })).stdout) as { findings: { file: string; claimType: string }[] }
    expect(report.findings.map((f) => `${f.file} ${f.claimType}`).sort()).toEqual(['CLAUDE.md path', 'docs/AI.md path'])

    const bad = await run(['check'], { cwd: folder({ 'CLAUDE.md': '`a/b.ts`\n', '.unstale.yml': 'colourScheme: red\n' }) })
    expect(bad.exitCode).toBe(2)
    expect(bad.stderr).toContain('colourScheme')
  })
})
