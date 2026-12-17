// FEAT-004 acceptance tests: benchmark.
//
// Public interface under test. Proposed here; no interface was agreed before this run.
//
// packages/bench/src/bench.ts
//   manifestSchema: Zod schema of `repos.json`, an array of { url, sha }; safeParse(value) -> { success }
//   benchmark({ repos, labels, openRepo, date? }) -> BenchResult (may be a promise)
//     repos: { url, sha }[]  (the manifest entries)
//     labels: Label[]        (the `labels.json` array)
//     openRepo({ url, sha }) -> RepoSource (engine interface); throws or rejects when the repo is deleted or unreachable.
//       Injected so tests use fixture sets and never clone over the network.
//   Label: { repo, file, claimType, claimText, label: 'stale' | 'not-stale' | 'unsure' }  (repo is the manifest url; no line)
//   BenchResult: {
//     date, engineVersion, repos: { url, sha }[],
//     complete: boolean        false when any finding is unlabelled
//     partial: boolean         true when a repo could not be read
//     unreachable: string[]    urls of repos left out
//     orphaned: Label[]        labels whose finding no longer appears
//     claimTypes: { [claimType]: { findings, stale, notStale, unsure, unlabelled, precision } }
//       precision: percent 0..100 over stale + not-stale labels; unsure is left out
//   }
//   run(argv, { cwd, openRepo, date? }) -> { exitCode, stdout, stderr } (may be a promise)
//     `pnpm bench`: reads `repos.json` and `labels.json` from cwd and prints, per claim type,
//     findings, labelled stale, precision and unlabelled count
//   checkEvidenceStrength(result, setting?) -> { ok: boolean, problems: { claimType }[] }
//     setting: { [claimType]: 'proven' | 'likely' | 'off' }; when left out, the engine's strength table is used
//
// packages/engine/src/strength.ts
//   exports a per-claim-type strength table { [claimType]: 'proven' | 'likely' | 'off' } (ISS-004);
//   each check takes a finding's evidenceStrength from it
//   renderBenchmark(result) -> string, the content of `docs/BENCHMARK.md`
//
// packages/bench/src/seed.ts
//   seed({ files, breaks }) -> { claimTypes: { [claimType]: { seeded, caught, catchRate } } } (may be a promise)
//     files: the fixture repo as { path: content }
//     break: { claimType, delete?: string[], write?: { path: content } }, applied alone to a copy of files
//     catchRate: percent 0..100
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

type LabelValue = 'stale' | 'not-stale' | 'unsure'

interface Label {
  repo: string
  file: string
  claimType: string
  claimText: string
  label: LabelValue
}

interface Entry {
  url: string
  sha: string
}

interface ClaimTypeResult {
  findings: number
  stale: number
  notStale: number
  unsure: number
  unlabelled: number
  precision: number | null
}

interface BenchResult {
  date: string
  engineVersion: string
  repos: Entry[]
  complete: boolean
  partial: boolean
  unreachable: string[]
  orphaned: Label[]
  claimTypes: Record<string, ClaimTypeResult>
}

interface RunResult {
  exitCode: number
  stdout: string
  stderr: string
}

type Files = Record<string, string>
type OpenRepo = (entry: Entry) => unknown

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

/** Load a module that may not exist yet; a missing module fails on an assertion, not an import error. */
async function load(path: string): Promise<Record<string, unknown>> {
  try {
    return (await import(/* @vite-ignore */ new URL(path, import.meta.url).href)) as Record<string, unknown>
  } catch {
    return {}
  }
}

async function exported<T>(path: string, name: string): Promise<T> {
  const value = (await load(path))[name]
  expect(value, `${path} exports ${name}`).toBeDefined()
  return value as T
}

const BENCH = '../../packages/bench/src/bench.ts'
const SEED = '../../packages/bench/src/seed.ts'
const ENGINE = '../../packages/engine/src/index.ts'
const STRENGTH = '../../packages/engine/src/strength.ts'
const DATE = '2026-12-16'

const lines = (...parts: string[]) => parts.join('\n') + '\n'
const sha = (n: number) => n.toString(16).padStart(2, '0').repeat(20)
const entry = (n: number): Entry => ({ url: `https://example.invalid/fixture/repo-${n}`, sha: sha(n) })

/** A repo source over an in-memory fixture. */
const repoSource = (files: Files) => ({
  listFiles: async () => Object.keys(files),
  readFile: async (path: string) => {
    const content = Object.hasOwn(files, path) ? files[path] : undefined
    if (content === undefined) throw new Error(`no such file in repo source: ${path}`)
    return content
  },
  isIgnored: async () => false,
})

/** Opens fixture repos by url; any url not in the set is unreachable. */
const openFrom =
  (set: Record<string, Files>): OpenRepo =>
  async (e: Entry) => {
    const files = set[e.url]
    if (!files) throw new Error(`repository not found: ${e.url}`)
    return repoSource(files)
  }

/** A CLAUDE.md whose n lines each name a missing path: n path findings, claim texts `src/gone-1.ts` .. `src/gone-n.ts`. */
const stalePaths = (n: number, start = 1): Files => ({
  'CLAUDE.md': lines(...Array.from({ length: n }, (_, i) => `Old: \`src/gone-${start + i}.ts\`.`)),
  'src/index.ts': 'export {}\n',
})
const gone = (i: number) => `src/gone-${i}.ts`

const label = (repo: string, claimText: string, value: LabelValue, file = 'CLAUDE.md'): Label => ({
  repo,
  file,
  claimType: 'path',
  claimText,
  label: value,
})

/** Labels for path claims 1..n in one repo, from a list of values in order. */
const labelsFor = (repo: string, values: LabelValue[]) => values.map((value, i) => label(repo, gone(i + 1), value))
const times = (n: number, value: LabelValue): LabelValue[] => Array.from({ length: n }, () => value)

async function benchmark(options: { repos: Entry[]; labels: Label[]; openRepo: OpenRepo }) {
  const run = await exported<(o: unknown) => BenchResult | Promise<BenchResult>>(BENCH, 'benchmark')
  expect(run).toBeTypeOf('function')
  const result = await run({ ...options, date: DATE })
  expect(result.claimTypes, 'the result lists claim types').toBeTypeOf('object')
  return result
}

const pathOf = (result: BenchResult) => {
  const numbers = result.claimTypes['path']
  expect(numbers, 'the result has numbers for claim type path').toBeDefined()
  return numbers as ClaimTypeResult
}

/** One fixture repo with `values.length` path findings labelled in order. */
async function oneRepo(values: LabelValue[], extraLabels: Label[] = []) {
  const repo = entry(1)
  return benchmark({
    repos: [repo],
    labels: [...labelsFor(repo.url, values), ...extraLabels],
    openRepo: openFrom({ [repo.url]: stalePaths(values.length) }),
  })
}

describe('FEAT-004 manifest', () => {
  it('[REQ-019.a] the manifest validates: every entry has a repo URL and a 40-character SHA', async () => {
    const schema = await exported<{ safeParse: (v: unknown) => { success: boolean } }>(BENCH, 'manifestSchema')
    expect(schema.safeParse, 'manifestSchema has safeParse').toBeTypeOf('function')

    const good = Array.from({ length: 20 }, (_, i) => entry(i + 1))
    expect(schema.safeParse(good).success, 'a manifest of 20 pinned repos validates').toBe(true)

    const broken = (change: (e: Record<string, unknown>) => void) =>
      good.map((e, i) => {
        const copy: Record<string, unknown> = { ...e }
        if (i === 7) change(copy)
        return copy
      })
    expect(schema.safeParse(broken((e) => delete e['url'])).success, 'an entry without a url fails').toBe(false)
    expect(schema.safeParse(broken((e) => (e['url'] = 'not a url'))).success, 'an entry whose url is not a URL fails').toBe(false)
    expect(schema.safeParse(broken((e) => delete e['sha'])).success, 'an entry without a sha fails').toBe(false)
    expect(schema.safeParse(broken((e) => (e['sha'] = sha(8).slice(0, 7)))).success, 'a short sha fails').toBe(false)
    expect(schema.safeParse(broken((e) => (e['sha'] = sha(8) + 'a'))).success, 'a 41-character sha fails').toBe(false)
    expect(schema.safeParse(broken((e) => (e['sha'] = 'main'.padEnd(40, 'x')))).success, 'a non-hex sha fails').toBe(false)

    const shipped = await load('../../packages/bench/repos.json')
    const manifest = (shipped['default'] ?? undefined) as unknown
    expect(manifest, 'packages/bench/repos.json exists').toBeDefined()
    expect(schema.safeParse(manifest).success, 'the shipped manifest validates').toBe(true)
    expect((manifest as unknown[]).length, 'the shipped manifest pins at least 20 repos').toBeGreaterThanOrEqual(20)
  })
})

describe('FEAT-004 labels', () => {
  it('[REQ-020.a] a label whose finding no longer appears is reported as orphaned and is not counted', async () => {
    const repo = entry(1)
    const orphan = label(repo.url, 'src/removed-long-ago.ts', 'not-stale')
    const result = await oneRepo(['stale', 'stale', 'stale'], [orphan])

    expect(result.orphaned).toEqual([expect.objectContaining({ claimText: 'src/removed-long-ago.ts', label: 'not-stale' })])
    const path = pathOf(result)
    expect(path.findings).toBe(3)
    expect(path.stale).toBe(3)
    expect(path.notStale, 'the orphaned not-stale label is not counted').toBe(0)
    expect(path.precision).toBe(100)
  })
})

describe('FEAT-004 precision', () => {
  it('[REQ-021.a] a fixture set with 4 path findings, 3 labelled stale and 1 not-stale, gives precision 75%', async () => {
    const result = await oneRepo(['stale', 'stale', 'stale', 'not-stale'])
    const path = pathOf(result)
    expect(path).toEqual(expect.objectContaining({ findings: 4, stale: 3, notStale: 1, unlabelled: 0, precision: 75 }))
    expect(result.complete).toBe(true)
  })

  it('[REQ-021.b] one unlabelled finding marks the result incomplete and gives a non-zero exit code', async () => {
    const run = await exported<(argv: string[], o: unknown) => RunResult | Promise<RunResult>>(BENCH, 'run')
    expect(run).toBeTypeOf('function')

    const repos = Array.from({ length: 20 }, (_, i) => entry(i + 1))
    const set = Object.fromEntries(repos.map((r) => [r.url, stalePaths(2)]))
    const allLabels = repos.flatMap((r) => labelsFor(r.url, ['stale', 'stale']))
    const benchDir = (labels: Label[]) => {
      const dir = mkdtempSync(join(tmpdir(), 'unstale-feat-004-'))
      made.push(dir)
      writeFileSync(join(dir, 'repos.json'), JSON.stringify(repos, null, 2) + '\n')
      writeFileSync(join(dir, 'labels.json'), JSON.stringify(labels, null, 2) + '\n')
      return dir
    }
    const bench = async (labels: Label[]) => {
      const result = await run([], { cwd: benchDir(labels), openRepo: openFrom(set), date: DATE })
      expect(result.exitCode, 'run gives an exit code').toBeTypeOf('number')
      return result
    }

    const labelled = await bench(allLabels)
    expect(labelled.exitCode, `every finding labelled exits 0:\n${labelled.stdout}${labelled.stderr}`).toBe(0)
    const pathLine = labelled.stdout.split('\n').find((l) => /\bpath\b/.test(l))
    expect(pathLine, `the printed result has a path line:\n${labelled.stdout}`).toBeDefined()
    expect(pathLine).toMatch(/\b40\b/)
    expect(pathLine).toMatch(/100(?:\.0+)?\s*%/)

    const oneMissing = await bench(allLabels.slice(1))
    expect(oneMissing.exitCode, 'one unlabelled finding gives a non-zero exit code').not.toBe(0)
    expect(oneMissing.stdout + oneMissing.stderr).toMatch(/incomplete/i)

    const result = await benchmark({ repos, labels: allLabels.slice(1), openRepo: openFrom(set) })
    expect(result.complete).toBe(false)
    expect(pathOf(result).unlabelled).toBe(1)
  })
})

describe('FEAT-004 evidence strength', () => {
  const checkStrength = async (result: BenchResult, strength: 'proven' | 'likely') => {
    const check = await exported<(r: BenchResult, s: Record<string, string>) => { ok: boolean; problems: { claimType: string }[] }>(
      BENCH,
      'checkEvidenceStrength',
    )
    expect(check).toBeTypeOf('function')
    return check(result, { path: strength })
  }

  it('[REQ-022.a] a claim type at 90% precision that is set to proven fails the check', async () => {
    const ninety = await oneRepo([...times(27, 'stale'), ...times(3, 'not-stale')])
    expect(pathOf(ninety).precision).toBe(90)

    const proven = await checkStrength(ninety, 'proven')
    expect(proven.ok).toBe(false)
    expect(proven.problems).toEqual([expect.objectContaining({ claimType: 'path' })])
    expect((await checkStrength(ninety, 'likely')).ok, 'likely at 90% passes').toBe(true)

    const full = await oneRepo(times(30, 'stale'))
    expect((await checkStrength(full, 'proven')).ok, 'proven at 100% with 30 labelled findings passes').toBe(true)
  })

  it('[REQ-022.b] a claim type with 10 labelled findings at 100% precision that is set to proven fails the check', async () => {
    const ten = await oneRepo(times(10, 'stale'))
    expect(pathOf(ten)).toEqual(expect.objectContaining({ findings: 10, stale: 10, precision: 100 }))

    const proven = await checkStrength(ten, 'proven')
    expect(proven.ok).toBe(false)
    expect(proven.problems).toEqual([expect.objectContaining({ claimType: 'path' })])
    expect((await checkStrength(ten, 'likely')).ok, 'likely with 10 labelled findings passes').toBe(true)
  })

  it('[ISS-004][REQ-022] a claim type set to likely at 75% precision fails the check', async () => {
    const seventyFive = await oneRepo(['stale', 'stale', 'stale', 'not-stale'])
    expect(pathOf(seventyFive).precision).toBe(75)

    const likely = await checkStrength(seventyFive, 'likely')
    expect(likely.ok, 'likely below 80% fails (ADR-003: off below 80%)').toBe(false)
    expect(likely.problems).toEqual([expect.objectContaining({ claimType: 'path' })])
    expect((await checkStrength(seventyFive, 'off' as 'likely')).ok, 'off at 75% passes').toBe(true)
  })
})

describe('FEAT-004 evidence strength in the engine', () => {
  type Strength = 'proven' | 'likely' | 'off'
  const STRENGTHS = new Set<unknown>(['proven', 'likely', 'off'])
  const isTable = (value: unknown): value is Record<string, Strength> =>
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length > 0 &&
    Object.values(value).every((v) => STRENGTHS.has(v))

  /** The per-claim-type strength table that packages/engine/src/strength.ts exports, whatever its name. */
  const strengthTable = async () => {
    const module = await load(STRENGTH)
    const table = Object.values(module).find(isTable)
    expect(table, `${STRENGTH} exports a per-claim-type strength table`).toBeDefined()
    return table as Record<string, Strength>
  }

  it('[ISS-004][REQ-022] a path finding takes its evidence strength from the engine strength table', async () => {
    const table = await strengthTable()
    expect(table['path'], 'the table sets claim type path').toBeDefined()

    const check = await exported<(repo: unknown) => Promise<{ findings: { claimType: string; claimText: string; evidenceStrength: string }[] }>>(
      ENGINE,
      'check',
    )
    const report = await check(repoSource(stalePaths(1)))
    const finding = report.findings.find((f) => f.claimType === 'path' && f.claimText === gone(1))
    expect(finding, 'the engine reports the missing path').toBeDefined()
    expect(finding!.evidenceStrength).toBe(table['path'])
  })

  it('[ISS-004][REQ-022] with no setting passed, a 90% path result fails the check while the engine table says proven', async () => {
    const table = await strengthTable()
    expect(table['path'], 'the engine sets path to proven').toBe('proven')

    const check = await exported<(r: BenchResult, s?: Record<string, string>) => { ok: boolean; problems: { claimType: string }[] }>(
      BENCH,
      'checkEvidenceStrength',
    )
    expect(check).toBeTypeOf('function')
    const ninety = await oneRepo([...times(27, 'stale'), ...times(3, 'not-stale')])
    expect(pathOf(ninety).precision).toBe(90)

    const result = check(ninety)
    expect(result.ok, 'the engine strengths are checked when no setting is passed').toBe(false)
    expect(result.problems).toEqual(expect.arrayContaining([expect.objectContaining({ claimType: 'path' })]))
  })
})

describe('FEAT-004 BENCHMARK.md', () => {
  it('[REQ-023.a] regenerating `docs/BENCHMARK.md` from the same result gives no diff', async () => {
    const render = await exported<(r: BenchResult) => string>(BENCH, 'renderBenchmark')
    expect(render).toBeTypeOf('function')

    const repos = [entry(1), entry(2)]
    const result = await benchmark({
      repos,
      labels: [...labelsFor(repos[0]!.url, ['stale', 'stale', 'not-stale']), ...labelsFor(repos[1]!.url, ['stale'])],
      openRepo: openFrom({ [repos[0]!.url]: stalePaths(3), [repos[1]!.url]: stalePaths(1) }),
    })

    const first = render(result)
    const stored = JSON.parse(JSON.stringify(result)) as BenchResult
    expect(render(stored), 'the same stored result renders the same file').toBe(first)
    expect(render(result)).toBe(first)

    expect(first).toContain(DATE)
    expect(first).toContain(result.engineVersion)
    for (const r of repos) expect(first).toContain(r.url)
    const pathLine = first.split('\n').find((l) => /\bpath\b/.test(l))
    expect(pathLine, `BENCHMARK.md has a path line:\n${first}`).toBeDefined()
    expect(pathLine).toMatch(/\b4\b/)
    expect(pathLine).toMatch(/75(?:\.0+)?\s*%/)
  })
})

describe('FEAT-004 seeded breaks', () => {
  it('[REQ-024.a] with 5 seeded breaks of which 4 are caught, the catch rate is 80%', async () => {
    const seed = await exported<(o: unknown) => unknown>(SEED, 'seed')
    expect(seed).toBeTypeOf('function')

    const files: Files = {
      'CLAUDE.md': lines('Auth: `src/a.ts`.', 'Billing: `src/b.ts`.', 'Cache: `src/c.ts`.', 'Data: `src/d.ts`.'),
      'src/a.ts': 'export {}\n',
      'src/b.ts': 'export {}\n',
      'src/c.ts': 'export {}\n',
      'src/d.ts': 'export {}\n',
      'src/unmentioned.ts': 'export {}\n',
    }
    // Deleting a file an agent doc names is caught; deleting one no agent doc names is not.
    const breaks = ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts', 'src/unmentioned.ts'].map((path) => ({ claimType: 'path', delete: [path] }))

    const report = (await seed({ files, breaks })) as { claimTypes: Record<string, { seeded: number; caught: number; catchRate: number }> }
    expect(report.claimTypes['path']).toEqual(expect.objectContaining({ seeded: 5, caught: 4, catchRate: 80 }))
  })
})

describe('FEAT-004 edge cases', () => {
  it('[EC-20] a benchmark repo that is deleted or unreachable is left out and named; the result is marked partial', async () => {
    const [live, deleted] = [entry(1), entry(2)]
    const result = await benchmark({
      repos: [live, deleted],
      labels: labelsFor(live.url, ['stale', 'stale']),
      openRepo: openFrom({ [live.url]: stalePaths(2) }),
    })
    expect(result.partial).toBe(true)
    expect(result.unreachable).toEqual([deleted.url])
    expect(pathOf(result)).toEqual(expect.objectContaining({ findings: 2, stale: 2, unlabelled: 0, precision: 100 }))

    const whole = await benchmark({ repos: [live], labels: labelsFor(live.url, ['stale', 'stale']), openRepo: openFrom({ [live.url]: stalePaths(2) }) })
    expect(whole.partial, 'with every repo read the result is not partial').toBe(false)
    expect(whole.unreachable).toEqual([])
  })

  it('[EC-21] labels of unsure are left out of precision, counted and shown', async () => {
    const result = await oneRepo(['stale', 'stale', 'stale', 'not-stale', 'unsure'])
    expect(pathOf(result)).toEqual(expect.objectContaining({ findings: 5, stale: 3, notStale: 1, unsure: 1, unlabelled: 0, precision: 75 }))
    expect(result.complete, 'an unsure label is a label').toBe(true)

    const render = await exported<(r: BenchResult) => string>(BENCH, 'renderBenchmark')
    expect(render).toBeTypeOf('function')
    expect(render(result), 'BENCHMARK.md shows unsure labels').toMatch(/unsure/i)
  })

  it('[EC-22] when an engine change moves a finding to another line, its label still matches', async () => {
    const repo = entry(1)
    const labels = labelsFor(repo.url, ['stale', 'not-stale'])
    const before = await benchmark({ repos: [repo], labels, openRepo: openFrom({ [repo.url]: stalePaths(2) }) })
    expect(pathOf(before)).toEqual(expect.objectContaining({ findings: 2, stale: 1, notStale: 1, unlabelled: 0 }))

    const moved: Files = {
      'CLAUDE.md': lines('# Guide', '', 'Some prose first.', '', 'Old: `src/gone-2.ts`.', 'Old: `src/gone-1.ts`.'),
      'src/index.ts': 'export {}\n',
    }
    const after = await benchmark({ repos: [repo], labels, openRepo: openFrom({ [repo.url]: moved }) })
    expect(pathOf(after)).toEqual(expect.objectContaining({ findings: 2, stale: 1, notStale: 1, unlabelled: 0, precision: 50 }))
    expect(after.orphaned).toEqual([])
    expect(after.complete).toBe(true)
  })
})
