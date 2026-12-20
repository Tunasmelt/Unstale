// FEAT-006 unit tests: the claim recognizers and the symbol reader of the unmeasured claim types.
import { describe, expect, it } from 'vitest'

import { REPORT_VERSION, reportSchema } from '../../apps/cli/src/index.js'
import { check, UNMEASURED } from '../../packages/engine/src/index.js'
import { mcpToolClaims, slashCommandClaim } from '../../packages/engine/src/check/agent-wiring.js'
import { configKeyClaim } from '../../packages/engine/src/check/config-key.js'
import { branchNames } from '../../packages/engine/src/check/default-branch.js'
import { qualifiedSymbolClaim } from '../../packages/engine/src/check/qualified-symbol.js'
import { definedNames } from '../../packages/engine/src/symbols.js'

const source = (files: Record<string, string>) => ({
  listFiles: async () => Object.keys(files),
  readFile: async (path: string) => {
    const content = files[path]
    if (content === undefined) throw new Error(`no such file: ${path}`)
    return content
  },
  isIgnored: async () => false,
})

describe('claim recognizers', () => {
  it('reads a qualified symbol from `file:name` and `file#name` only', () => {
    expect(qualifiedSymbolClaim('src/auth.ts:verifyToken')).toEqual({ path: 'src/auth.ts', name: 'verifyToken' })
    expect(qualifiedSymbolClaim('src/auth.ts#signIn')).toEqual({ path: 'src/auth.ts', name: 'signIn' })
    expect(qualifiedSymbolClaim('localhost:3000')).toBeUndefined()
  })

  it('reads a slash command only when the code is exactly `/name`', () => {
    expect(slashCommandClaim('/deploy')).toBe('deploy')
    expect(slashCommandClaim('/api/users')).toBeUndefined()
    expect(slashCommandClaim('run /deploy')).toBeUndefined()
  })

  it('reads the server of an mcp tool token', () => {
    expect(mcpToolClaims('use mcp__github__create_issue now')).toEqual([{ token: 'mcp__github__create_issue', server: 'github' }])
  })

  it('reads a dotted key, not a file name', () => {
    expect(configKeyClaim('compilerOptions.strict')).toBe('compilerOptions.strict')
    expect(configKeyClaim('tsconfig.json')).toBeUndefined()
  })

  it('reads default branch names from git commands only, not from a branch being created', () => {
    expect(branchNames(['git', 'checkout', 'master'])).toEqual(['master'])
    expect(branchNames(['git', 'pull', 'origin', 'main'])).toEqual(['main'])
    expect(branchNames(['git', 'checkout', '-b', 'main'])).toEqual([])
    expect(branchNames(['git', 'checkout', 'feature-x'])).toEqual([])
    expect(branchNames(['hg', 'checkout', 'master'])).toEqual([])
  })
})

describe('definedNames', () => {
  it('follows `export *` and `export { x } from` through relative imports', async () => {
    const files: Record<string, string> = {
      'a/index.ts': "export { one } from './one'\nexport * from './two.js'\n",
      'a/one.ts': 'export function one() {}\n',
      'a/two.ts': 'export const two = 2\nexport type Three = 3\n',
    }
    const names = await definedNames('a/index.ts', async (p) => files[p], new Set(Object.keys(files)))
    expect([...names].sort()).toEqual(['Three', 'one', 'two'])
  })

  it('reads Python defs and classes', async () => {
    const names = await definedNames('m.py', async () => 'def run():\n  pass\nclass Job:\n  pass\nLIMIT = 3\n', new Set(['m.py']))
    expect([...names].sort()).toEqual(['Job', 'LIMIT', 'run'])
  })
})

describe('unmeasured claim types in the engine', () => {
  const repo = source({ 'CLAUDE.md': 'Ship with `/deploy`.\n' })

  it('give nothing unless turned on', async () => {
    expect((await check(repo)).findings).toEqual([])
    const on = await check(repo, { turnedOn: ['agentWiring'] })
    expect(on.findings.map((f) => f.claimType)).toEqual(['agentWiring'])
  })

  it('make default branch claims skips when the repo source has no branch names', async () => {
    const report = await check(source({ 'CLAUDE.md': 'Use `git checkout master`.\n' }), { turnedOn: ['defaultBranch'] })
    expect(report.findings).toEqual([])
    expect(report.skips).toEqual([expect.objectContaining({ file: 'CLAUDE.md', line: 1 })])
  })
})

describe('reportSchema', () => {
  it.each([...UNMEASURED])('accepts a --json report with a %s finding', (claimType) => {
    const report = {
      reportVersion: REPORT_VERSION,
      agentDocs: ['CLAUDE.md'],
      findings: [{ file: 'CLAUDE.md', line: 1, claimType, claimText: 'x', evidenceStrength: 'likely', reason: 'r' }],
      skips: [],
      suppressed: 0,
      notes: [],
      summary: { findings: 1, byClaimType: { [claimType]: 1 }, byEvidenceStrength: { proven: 0, likely: 1 }, suppressed: 0, skips: 0 },
    }
    expect(reportSchema.safeParse(report).success).toBe(true)
  })
})
