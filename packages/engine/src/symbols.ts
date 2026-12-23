import { dirOf, joinPath } from './finding.js'

const SCRIPT = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/i
const PYTHON = /\.py$/i
const RESOLVE_EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '/index.ts', '/index.tsx', '/index.js', '/index.mjs']

/** True when names defined in this file can be read: JS, TS or Python. */
export const hasParser = (path: string) => SCRIPT.test(path) || PYTHON.test(path)

const DECLARATION =
  /\b(?:function\*?|class|interface|type|enum|namespace|const|let|var)\s+([A-Za-z_$][\w$]*)|\b(?:const|let|var)\s*\{([^}]*)\}|\b(?:const|let|var)\s*\[([^\]]*)\]/g
const EXPORT_LIST = /\bexport\s+(?:type\s+)?\{([^}]*)\}(?:\s*from\s*['"]([^'"]+)['"])?/g
const EXPORT_ALL = /\bexport\s+\*\s+(?:as\s+([A-Za-z_$][\w$]*)\s+)?from\s*['"]([^'"]+)['"]/g
const PY_DECLARATION = /^\s*(?:async\s+)?(?:def|class)\s+([A-Za-z_]\w*)|^([A-Za-z_]\w*)\s*(?::[^=\n]*)?=/gm

const names = (list: string) =>
  list
    .split(',')
    .map((part) => part.trim().split(/\s+as\s+|\s*:\s*/).pop()?.replace(/^type\s+/, '').replace(/\s*=.*$/, '').replace(/^\.\.\./, '').trim() ?? '')
    .filter((name) => /^[A-Za-z_$][\w$]*$/.test(name))

/** The repo file a relative import points at, if it is in the repo source. */
function resolveImport(from: string, specifier: string, files: Set<string>): string | undefined {
  if (!specifier.startsWith('.')) return undefined
  return resolveModule(dirOf(from), specifier, files)
}

/** The JS or TS file a module path under `dir` resolves to, trying the usual extensions and index files. */
export function resolveModule(dir: string, specifier: string, files: Set<string>): string | undefined {
  const base = joinPath(dir, specifier)
  if (base === undefined) return undefined
  const stem = base.replace(/\.(?:js|mjs|cjs|jsx)$/, '')
  for (const candidate of [base, ...RESOLVE_EXTENSIONS.map((ext) => stem + ext)]) if (files.has(candidate)) return candidate
  return undefined
}

/** Every function, class, const or type name a file defines or re-exports. */
export async function definedNames(
  path: string,
  read: (path: string) => Promise<string | undefined>,
  files: Set<string>,
  seen = new Set<string>(),
): Promise<Set<string>> {
  const found = new Set<string>()
  if (seen.has(path)) return found
  seen.add(path)
  const text = (await read(path)) ?? ''
  if (PYTHON.test(path)) {
    for (const match of text.matchAll(PY_DECLARATION)) found.add((match[1] ?? match[2]) as string)
    return found
  }
  for (const match of text.matchAll(DECLARATION)) {
    if (match[1]) found.add(match[1])
    for (const name of names(match[2] ?? match[3] ?? '')) found.add(name)
  }
  for (const match of text.matchAll(EXPORT_LIST)) for (const name of names(match[1] ?? '')) found.add(name)
  for (const match of text.matchAll(EXPORT_ALL)) {
    if (match[1]) {
      found.add(match[1])
      continue
    }
    const target = resolveImport(path, match[2] ?? '', files)
    if (target) for (const name of await definedNames(target, read, files, seen)) found.add(name)
  }
  return found
}
