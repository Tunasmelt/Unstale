import { ClaimType } from '../../../packages/engine/src/index.js'

/** `.unstale.yml`: paths to ignore, claim types turned on or off, extra entry docs. */
export interface Config {
  ignore: string[]
  claimTypes: Record<string, boolean>
  entryDocs: string[]
}

export class ConfigError extends Error {}

const KEYS = new Set(['version', 'ignore', 'claimTypes', 'entryDocs'])
const SWITCH: Record<string, boolean> = { on: true, true: true, yes: true, off: false, false: false, no: false }

const unquote = (value: string) => {
  const v = value.trim()
  return v.length >= 2 && (v[0] === '"' || v[0] === "'") && v[v.length - 1] === v[0] ? v.slice(1, -1) : v
}
const stripComment = (line: string) => line.replace(/(?:^|\s)#.*$/, '')
const inline = (value: string, open: string, close: string) =>
  value.startsWith(open) && value.endsWith(close) ? value.slice(1, -1).split(',').map((item) => item.trim()).filter(Boolean) : undefined

/** Parse `.unstale.yml` (the YAML subset it needs); a ConfigError names the bad key. */
export function parseConfig(text: string): Config {
  const config: Config = { ignore: [], claimTypes: {}, entryDocs: [] }
  const blocks: { key: string; value: string; children: string[] }[] = []
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = stripComment(raw).replace(/\s+$/, '')
    if (!line.trim() || line.trim() === '---') continue
    const current = blocks[blocks.length - 1]
    if (/^\s/.test(line)) {
      if (!current) throw new ConfigError(`.unstale.yml: unexpected indented line "${line.trim()}"`)
      current.children.push(line.trim())
      continue
    }
    const match = /^([^:]+):(.*)$/.exec(line)
    if (!match) throw new ConfigError(`.unstale.yml: expected "key: value", got "${line}"`)
    const key = unquote(match[1] ?? '')
    if (!KEYS.has(key)) throw new ConfigError(`.unstale.yml: unknown key "${key}" (known keys: ${[...KEYS].join(', ')})`)
    blocks.push({ key, value: (match[2] ?? '').trim(), children: [] })
  }

  for (const { key, value, children } of blocks) {
    if (key === 'version') {
      if (unquote(value) !== '1' || children.length) throw new ConfigError(`.unstale.yml: version must be 1`)
    } else if (key === 'ignore' || key === 'entryDocs') {
      const items = inline(value, '[', ']') ?? (value ? [value] : [])
      for (const child of children) {
        if (!child.startsWith('-')) throw new ConfigError(`.unstale.yml: ${key} must be a list of paths`)
        items.push(child.slice(1))
      }
      config[key] = items.map(unquote).filter(Boolean)
    } else {
      const entries = inline(value, '{', '}') ?? []
      if (value && !entries.length) throw new ConfigError(`.unstale.yml: claimTypes must map claim types to on or off`)
      for (const entry of [...entries, ...children]) {
        const [name = '', setting = ''] = entry.split(':').map(unquote)
        if (!(ClaimType.options as readonly string[]).includes(name)) throw new ConfigError(`.unstale.yml: unknown claim type "claimTypes.${name}"`)
        const on = SWITCH[setting.toLowerCase()]
        if (on === undefined) throw new ConfigError(`.unstale.yml: claimTypes.${name} must be on or off`)
        config.claimTypes[name] = on
      }
    }
  }
  return config
}

/** A test for repo paths matching any of the ignore patterns: `dir/` or a plain path covers what is under it; `*` and `**` are globs. */
export function ignoreMatcher(patterns: string[]): (path: string) => boolean {
  const tests = patterns.map((pattern) => {
    const p = pattern.replace(/^\.?\//, '').replace(/\/+$/, '')
    if (!/[*?]/.test(p)) return (path: string) => path === p || path.startsWith(`${p}/`)
    const source = p
      .split(/(\*\*\/?|\*|\?)/)
      .map((part) => (part === '**/' ? '(?:.*/)?' : part === '**' ? '.*' : part === '*' ? '[^/]*' : part === '?' ? '[^/]' : part.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
      .join('')
    const regex = new RegExp(`^${source}(?:/.*)?$`)
    return (path: string) => regex.test(path)
  })
  return (path) => tests.some((test) => test(path))
}
