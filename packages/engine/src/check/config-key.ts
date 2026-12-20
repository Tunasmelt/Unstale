import type { ExtractedClaim } from '../extract.js'
import { dirOf, joinPath, type Context } from '../finding.js'

const KEY = /^[A-Za-z_$][\w$-]*(?:\.[A-Za-z_$][\w$-]*)+$/
const CONFIG_FILE = /^(?:[\w.-]+\/)*[\w.-]+\.(json|jsonc|json5|ya?ml|toml)$/i
const NOT_A_KEY = /\.(?:json|jsonc|json5|ya?ml|toml|[jt]sx?|mjs|cjs|md|lock|txt|sh)$/i

/** The dotted key path inline code names, or undefined. */
export const configKeyClaim = (text: string) => (KEY.test(text) && !NOT_A_KEY.test(text) ? text : undefined)

/** Comments and trailing commas removed, as tsconfig-style JSON allows them. */
const looseJson = (text: string): unknown =>
  JSON.parse(
    text
      .replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m.startsWith('"') ? m : ''))
      .replace(/,(\s*[}\]])/g, '$1'),
  )

function hasJsonKey(value: unknown, keys: string[]): boolean {
  let current = value
  for (const key of keys) {
    if (!current || typeof current !== 'object' || !Object.prototype.hasOwnProperty.call(current, key)) return false
    current = (current as Record<string, unknown>)[key]
  }
  return true
}

const unquote = (key: string) => key.trim().replace(/^(["'])(.*)\1$/, '$2')

/** Key paths of a YAML file's block mappings. */
function yamlKeys(text: string): Set<string> {
  const found = new Set<string>()
  const stack: { indent: number; key: string }[] = []
  for (const line of text.split(/\r?\n/)) {
    const match = /^(\s*)(?:-\s+)?((?:"[^"]*"|'[^']*'|[^\s:#][^:#]*?)):(?:\s|$)/.exec(line)
    if (!match) continue
    const indent = (match[1] ?? '').length
    while (stack.length && (stack[stack.length - 1] as { indent: number }).indent >= indent) stack.pop()
    stack.push({ indent, key: unquote(match[2] ?? '') })
    found.add(stack.map((s) => s.key).join('.'))
  }
  return found
}

/** Key paths of a TOML file: tables and their keys. */
function tomlKeys(text: string): Set<string> {
  const found = new Set<string>()
  let table: string[] = []
  const add = (parts: string[]) => parts.forEach((_, i) => found.add(parts.slice(0, i + 1).join('.')))
  for (const line of text.split(/\r?\n/)) {
    const header = /^\s*\[\[?([^\]]+)\]\]?/.exec(line)
    if (header) {
      table = (header[1] ?? '').split('.').map(unquote)
      add(table)
      continue
    }
    const key = /^\s*([\w."'-]+)\s*=/.exec(line)
    if (key) add([...table, ...(key[1] ?? '').split('.').map(unquote)])
  }
  return found
}

export async function checkConfigKey(ctx: Context, claim: ExtractedClaim, key: string): Promise<void> {
  const line = await ctx.lineOf(claim)
  const named = [...line.matchAll(/`([^`]+)`/g)].map((m) => (m[1] ?? '').trim()).filter((text) => CONFIG_FILE.test(text))
  let file: string | undefined
  for (const name of named) {
    const candidates = [joinPath(dirOf(claim.file), name), joinPath('', name)]
    file = candidates.find((c): c is string => c !== undefined && ctx.fileSet.has(c))
    if (!file && !name.includes('/')) file = ctx.files.find((f) => f.endsWith('/' + name))
    if (file) break
  }
  if (!file) return
  const text = await ctx.read(file)
  if (text === undefined) return
  const keys = key.split('.')
  let present: boolean
  if (/\.json5?$|\.jsonc$/i.test(file)) {
    let value: unknown
    try {
      value = looseJson(text)
    } catch {
      ctx.skip(claim, `config key ${key} not checked: ${file} could not be parsed`)
      return
    }
    present = hasJsonKey(value, keys)
  } else present = (/\.toml$/i.test(file) ? tomlKeys(text) : yamlKeys(text)).has(key)
  if (present) return
  ctx.find(claim, {
    claimType: 'configKey',
    claimText: claim.text,
    evidenceStrength: 'likely',
    reason: `key ${key} is not in ${file}`,
  })
}
