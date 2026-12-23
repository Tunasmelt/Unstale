// FEAT-007 unit tests: tool version ranges, then the three checks through the engine's check(repo, { turnedOn }).
import { describe, expect, it } from 'vitest'

import { check } from '../../packages/engine/src/index.js'
import { allows, parseRange } from '../../packages/engine/src/check/tool-version.js'

const repo = (files: Record<string, string>) => ({
  listFiles: async () => Object.keys(files),
  readFile: async (path: string) => {
    const content = files[path]
    if (content === undefined) throw new Error(`missing ${path}`)
    return content
  },
  isIgnored: async () => false,
})

const ALL = ['toolVersion', 'codeBlockImport', 'replacedTool']
const run = (files: Record<string, string>, turnedOn = ALL) => check(repo(files), { turnedOn })
const pkg = (value: unknown) => JSON.stringify(value)

describe('version ranges', () => {
  it.each([
    ['>=20', '18', false],
    ['>=20', '>=18', false],
    ['>=20', '>=22', true],
    ['^19.0.0', '17', false],
    ['^19.0.0', '19', true],
    ['18', '18', true],
    ['18.17.0', '18', true],
    ['18.17.0', '20', false],
    ['>=18 <21 || 22', '20.1', true],
    ['~1.2.3', '1.3', false],
  ])('repo %s allows doc %s: %s', (repo, doc, expected) => {
    const repoRange = parseRange(repo)
    const docRange = parseRange(doc)
    expect(repoRange && docRange && allows(repo, repoRange, docRange)).toBe(expected)
  })

  it('does not parse words, emails or tags', () => {
    for (const text of ['latest', 'example.com', 'lts/*', 'workspace:*']) expect(parseRange(text)).toBeUndefined()
  })
})

describe('toolVersion', () => {
  it('flags nvm use, node@ and package@ against the repo and stays off unless turned on', async () => {
    const files = {
      'CLAUDE.md': '`nvm use 18` `node@20` `npm i react@17` `pnpm@9` `python3.11`\n',
      'package.json': pkg({ engines: { node: '>=20' }, dependencies: { react: '^19.0.0' }, packageManager: 'pnpm@9.1.0' }),
      '.python-version': '3.12\n',
    }
    const { findings } = await run(files)
    expect(findings.filter((f) => f.claimType === 'toolVersion').map((f) => f.claimText)).toEqual(['nvm use 18', 'react@17', 'python3.11'])
    expect((await run(files, [])).findings.filter((f) => f.claimType === 'toolVersion')).toEqual([])
  })
})

describe('codeBlockImport', () => {
  it('flags a missing name and a missing module, ignores outside packages, skips a language with no parser', async () => {
    const doc = [
      '```ts',
      "import { parse, tokenize } from './src/parser'",
      "import def from './src/gone'",
      "import { z } from 'zod'",
      '```',
      '```python',
      'from src.util import helper',
      '```',
      '```go',
      'import "fmt"',
      '```',
    ].join('\n')
    const files = { 'CLAUDE.md': doc, 'src/parser.ts': 'export const tokenize = 1', 'src/util.py': 'def helper():\n  pass\n' }
    const { findings, skips } = await run(files)
    expect(findings.filter((f) => f.claimType === 'codeBlockImport').map((f) => [f.line, f.claimText])).toEqual([
      [2, 'parse from ./src/parser'],
      [3, './src/gone'],
    ])
    expect(skips.map((s) => s.line)).toEqual([10])
    expect((await run(files, [])).findings).toEqual([])
  })
})

describe('replacedTool', () => {
  it('flags a replaced tool only when it is in no manifest and its successor is', async () => {
    const doc = '`npx tslint .` `pnpm exec node-sass in.scss` `jscs src`\n'
    const files = { 'CLAUDE.md': doc, 'package.json': pkg({ devDependencies: { eslint: '9', sass: '1', jscs: '3' } }) }
    const { findings } = await run(files)
    expect(findings.filter((f) => f.claimType === 'replacedTool').map((f) => [f.claimText, f.suggestion])).toEqual([
      ['npx tslint .', 'eslint'],
      ['pnpm exec node-sass in.scss', 'sass'],
    ])
  })
})
