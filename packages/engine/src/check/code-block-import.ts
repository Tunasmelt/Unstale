import type { ExtractedClaim } from '../extract.js'
import { dirOf, joinPath, oneEditAway, type Context } from '../finding.js'
import { definedNames, hasParser, resolveModule } from '../symbols.js'

interface Statement {
  specifier: string
  names: string[]
}

/** The original names of an import list: `a, b as c, type T` gives a, b, T. */
const listNames = (list: string) =>
  list
    .split(',')
    .map((part) => part.trim().replace(/^type\s+/, '').split(/\s+as\s+|\s*:\s*/)[0]?.trim() ?? '')
    .filter((name) => /^[A-Za-z_$][\w$]*$/.test(name) && name !== 'default')

function jsStatement(text: string): Statement | undefined {
  const specifier =
    /\bfrom\s*['"]([^'"]+)['"]/.exec(text)?.[1] ??
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/.exec(text)?.[1] ??
    /^import\s*\(?\s*['"]([^'"]+)['"]/.exec(text)?.[1]
  if (!specifier) return undefined
  const head = text.split(/\bfrom\b|=\s*require\b/)[0] ?? ''
  return { specifier, names: listNames(/\{([^}]*)\}/.exec(head)?.[1] ?? '') }
}

function pyStatement(text: string): Statement | undefined {
  const from = /^from\s+(\.*[\w.]*)\s+import\s+(.+)$/.exec(text)
  if (from) return { specifier: from[1] as string, names: listNames((from[2] as string).replace(/[()]/g, '')) }
  const plain = /^import\s+([\w.]+)/.exec(text)
  return plain ? { specifier: plain[1] as string, names: [] } : undefined
}

/** The repo file a statement's module is, `outside` for a package outside the repo, or a reason it was not resolved. */
async function resolveStatement(
  ctx: Context,
  claim: ExtractedClaim,
  { specifier }: Statement,
): Promise<{ file: string } | { missing: true } | { skip: string } | 'outside'> {
  if (claim.lang === 'python') {
    const dots = /^\.*/.exec(specifier)?.[0].length ?? 0
    let dir: string | undefined = ''
    if (dots) {
      dir = dirOf(claim.file)
      for (let i = 1; i < dots && dir !== undefined; i++) dir = dir ? dirOf(dir) : undefined
      if (dir === undefined) return { missing: true }
    }
    const path = joinPath(dir, specifier.slice(dots).split('.').filter(Boolean).join('/'))
    if (path === undefined) return { missing: true }
    const candidates = path ? [`${path}.py`, `${path}/__init__.py`] : [joinPath(dir, '__init__.py') ?? '__init__.py']
    const file = candidates.find((candidate) => ctx.fileSet.has(candidate))
    if (file) return { file }
    return dots ? { missing: true } : 'outside'
  }
  if (specifier.startsWith('.')) {
    const file = resolveModule(dirOf(claim.file), specifier, ctx.fileSet) ?? resolveModule('', specifier, ctx.fileSet)
    return file ? { file } : { missing: true }
  }
  const owns = (name: string | undefined): name is string => !!name && (specifier === name || specifier.startsWith(`${name}/`))
  const manifest = (await ctx.manifests()).find(({ name }) => owns(name))
  const name = manifest?.name
  if (!manifest || name === undefined) return 'outside'
  const sub = specifier.slice(name.length + 1) || 'index'
  const file = resolveModule(manifest.dir, sub, ctx.fileSet) ?? resolveModule(manifest.dir, `src/${sub}`, ctx.fileSet)
  return file ? { file } : { skip: `no entry file found for workspace package ${name}` }
}

export async function checkCodeBlockImport(ctx: Context, claim: ExtractedClaim): Promise<void> {
  if (claim.lang !== 'js' && claim.lang !== 'python') {
    ctx.skip(claim, `code-block import not checked: no parser for ${claim.lang ?? 'unknown'} code`)
    return
  }
  const statement = claim.lang === 'js' ? jsStatement(claim.text) : pyStatement(claim.text)
  if (!statement) return
  const resolved = await resolveStatement(ctx, claim, statement)
  if (resolved === 'outside') return
  if ('skip' in resolved) {
    ctx.skip(claim, `code-block import ${statement.specifier} not checked: ${resolved.skip}`)
    return
  }
  if ('missing' in resolved) {
    ctx.find(claim, {
      claimType: 'codeBlockImport',
      claimText: statement.specifier,
      evidenceStrength: 'likely',
      reason: `no module ${statement.specifier} in the repo source`,
    })
    return
  }
  if (!statement.names.length) return
  if (!hasParser(resolved.file)) {
    ctx.skip(claim, `code-block import from ${statement.specifier} not checked: no parser for ${resolved.file}`)
    return
  }
  const names = await definedNames(resolved.file, ctx.read, ctx.fileSet)
  const text = (await ctx.read(resolved.file)) ?? ''
  const unsure = /\bexport\s+\*\s+from\s*['"][^.'"]/.test(text) || /^\s*from\s+\S+\s+import\s+\*/m.test(text)
  const packageDir = /(?:^|\/)__init__\.py$/.test(resolved.file) ? dirOf(resolved.file) : undefined
  for (const name of statement.names) {
    if (names.has(name)) continue
    if (packageDir !== undefined && [`${name}.py`, `${name}/__init__.py`].some((f) => ctx.fileSet.has(joinPath(packageDir, f) ?? ''))) continue
    if (unsure) {
      ctx.skip(claim, `code-block import ${name} from ${statement.specifier} not checked: ${resolved.file} re-exports a package`)
      continue
    }
    ctx.find(claim, {
      claimType: 'codeBlockImport',
      claimText: `${name} from ${statement.specifier}`,
      evidenceStrength: 'likely',
      reason: `${resolved.file} defines no function, class, const or type ${name}`,
      suggestion: oneEditAway(name, names),
    })
  }
}
