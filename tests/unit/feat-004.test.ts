// FEAT-004 unit tests, through the engine strength table and the bench and seed modules.
import { describe, expect, it } from 'vitest'

import { check } from '../../packages/engine/src/index.js'
import { checkEvidenceStrength, STRENGTH } from '../../packages/engine/src/strength.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll } from 'vitest'

import { benchmark, labelsSchema, manifestSchema, renderBenchmark, run } from '../../packages/bench/src/bench.js'
import { seed } from '../../packages/bench/src/seed.js'

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

const SHA = 'ab'.repeat(20)
const url = (n: number) => `https://example.invalid/r${n}`
const label = (repo: string, claimText: string, value: 'stale' | 'not-stale' | 'unsure') => ({ repo, file: 'CLAUDE.md', claimType: 'path', claimText, label: value })

const numbers = (stale: number, notStale: number) => ({ stale, notStale, precision: stale + notStale ? (stale / (stale + notStale)) * 100 : null })

const source = (files: Record<string, string>) => ({
  listFiles: async () => Object.keys(files),
  readFile: async (path: string) => {
    const content = files[path]
    if (content === undefined) throw new Error(`no such file: ${path}`)
    return content
  },
  isIgnored: async () => false,
})

describe('strength table', () => {
  it('sets path, link, command, dependency and packageManager proven and envVar likely', () => {
    expect(STRENGTH).toEqual({ path: 'proven', link: 'proven', command: 'proven', dependency: 'proven', packageManager: 'proven', envVar: 'likely' })
  })

  it('gives each finding the strength of its claim type', async () => {
    const report = await check(source({ 'CLAUDE.md': 'Old: `src/gone.ts`. See [x](docs/gone.md).\n', 'src/a.ts': '' }))
    expect(report.findings.length).toBeGreaterThan(1)
    for (const finding of report.findings) expect(finding.evidenceStrength).toBe((STRENGTH as Record<string, string>)[finding.claimType])
  })
})

describe('checkEvidenceStrength', () => {
  const at = (stale: number, notStale: number, strength: 'proven' | 'likely' | 'off') =>
    checkEvidenceStrength({ claimTypes: { path: numbers(stale, notStale) } }, { path: strength }).ok

  it('allows proven at 95% with 30 labelled findings, not below', () => {
    expect(at(57, 3, 'proven')).toBe(true)
    expect(at(29, 0, 'proven')).toBe(false)
    expect(at(56, 4, 'proven')).toBe(false)
  })

  it('allows likely from 80%, and off always', () => {
    expect(at(4, 1, 'likely')).toBe(true)
    expect(at(3, 1, 'likely')).toBe(false)
    expect(at(0, 5, 'off')).toBe(true)
  })

  it('treats an unmeasured claim type as off, and checks the engine table when no setting is passed', () => {
    expect(checkEvidenceStrength({ claimTypes: {} }, { envVar: 'likely' }).problems).toEqual([expect.objectContaining({ claimType: 'envVar' })])
    const problems = checkEvidenceStrength({ claimTypes: {} }).problems.map((p) => p.claimType)
    expect(problems.sort()).toEqual(Object.keys(STRENGTH).sort())
  })
})

describe('benchmark', () => {
  const docs = { 'CLAUDE.md': 'Old: `src/x.ts`. Old: `src/y.ts`. Old: `src/x.ts`.\n' }
  const open = async (e: { url: string }) => {
    if (e.url !== url(1)) throw new Error('gone')
    return source(docs)
  }

  it('counts findings by claim type, matches labels by repo, file, claim type and text, and names orphans and unreachable repos', async () => {
    const labels = [label(url(1), 'src/x.ts', 'stale'), label(url(1), 'src/y.ts', 'unsure'), label(url(1), 'src/z.ts', 'stale'), label(url(2), 'src/x.ts', 'stale')]
    const result = await benchmark({ repos: [{ url: url(1), sha: SHA }, { url: url(2), sha: SHA }], labels, openRepo: open, date: '2026-01-02' })
    expect(result.claimTypes['path']).toEqual({ findings: 3, stale: 2, notStale: 0, unsure: 1, unlabelled: 0, precision: 100 })
    expect(result.orphaned.map((l) => l.claimText)).toEqual(['src/z.ts'])
    expect(result).toEqual(expect.objectContaining({ date: '2026-01-02', complete: true, partial: true, unreachable: [url(2)] }))
  })

  it('gives precision null and an incomplete result when nothing is labelled', async () => {
    const result = await benchmark({ repos: [{ url: url(1), sha: SHA }], labels: [], openRepo: open, date: '2026-01-02' })
    expect(result.claimTypes['path']).toEqual(expect.objectContaining({ findings: 3, unlabelled: 3, precision: null }))
    expect(result.complete).toBe(false)
  })

  it('renders BENCHMARK.md with date, engine version, repos, unsure and per claim type numbers', async () => {
    const result = await benchmark({ repos: [{ url: url(1), sha: SHA }], labels: [label(url(1), 'src/x.ts', 'stale')], openRepo: open, date: '2026-01-02' })
    const text = renderBenchmark(result)
    expect(text).toContain('2026-01-02')
    expect(text).toContain(`${url(1)}`)
    expect(text).toMatch(/\| path \| 3 \| 2 \| 0 \| 0 \| 1 \| 100% \|/)
    expect(text).toMatch(/incomplete/i)
  })
})

describe('schemas', () => {
  it('accepts a pinned manifest and rejects a bad sha or url', () => {
    expect(manifestSchema.safeParse([{ url: url(1), sha: SHA }]).success).toBe(true)
    expect(manifestSchema.safeParse([{ url: url(1), sha: SHA.toUpperCase() }]).success).toBe(false)
    expect(manifestSchema.safeParse([{ url: 'nope', sha: SHA }]).success).toBe(false)
    expect(manifestSchema.safeParse({}).success).toBe(false)
  })

  it('accepts labels of stale, not-stale and unsure only', () => {
    expect(labelsSchema.safeParse([label(url(1), 'a', 'unsure')]).success).toBe(true)
    expect(labelsSchema.safeParse([{ ...label(url(1), 'a', 'stale'), label: 'maybe' }]).success).toBe(false)
  })
})

describe('run', () => {
  const dir = (repos: unknown, labels: unknown) => {
    const d = mkdtempSync(join(tmpdir(), 'unstale-unit-004-'))
    made.push(d)
    writeFileSync(join(d, 'repos.json'), JSON.stringify(repos))
    writeFileSync(join(d, 'labels.json'), JSON.stringify(labels))
    return d
  }
  const open = async () => source({ 'CLAUDE.md': 'Old: `src/x.ts`.\n' })

  it('exits 0 and prints per claim type numbers when every finding is labelled, and writes BENCHMARK.md with --write', async () => {
    const cwd = dir([{ url: url(1), sha: SHA }], [label(url(1), 'src/x.ts', 'stale')])
    const result = await run(['--write', 'out.md'], { cwd, openRepo: open, date: '2026-01-02' })
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toMatch(/path\s+1\s+1\s+100%\s+0/)
    const { readFileSync } = await import('node:fs')
    expect(readFileSync(join(cwd, 'out.md'), 'utf8')).toContain('2026-01-02')
  })

  it('exits 2 on an invalid manifest', async () => {
    const result = await run([], { cwd: dir([{ url: url(1), sha: 'main' }], []), openRepo: open })
    expect(result.exitCode).toBe(2)
    expect(result.stderr).toMatch(/repos\.json/)
  })
})

describe('seed', () => {
  it('counts a break as caught when the broken copy has a new finding of its claim type', async () => {
    const files = { 'CLAUDE.md': 'See `src/a.ts`.\n', 'src/a.ts': '', 'src/b.ts': '' }
    const report = await seed({ files, breaks: [{ claimType: 'path', delete: ['src/a.ts'] }, { claimType: 'path', write: { 'src/c.ts': '' } }] })
    expect(report.claimTypes['path']).toEqual({ seeded: 2, caught: 1, catchRate: 50 })
  })
})
