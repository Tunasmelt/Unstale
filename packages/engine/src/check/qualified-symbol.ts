import type { ExtractedClaim } from '../extract.js'
import { dirOf, joinPath, oneEditAway, type Context } from '../finding.js'
import { STRENGTH } from '../strength.js'
import { definedNames, hasParser } from '../symbols.js'

const QUALIFIED = /^((?:[\w.-]+\/)*[\w.-]+\.[A-Za-z0-9]+)[:#]([A-Za-z_$][\w$]*)$/

/** `path/file.ext:name` or `path/file.ext#name`: the file and the name, or undefined. */
export function qualifiedSymbolClaim(text: string): { path: string; name: string } | undefined {
  const match = QUALIFIED.exec(text.trim())
  return match ? { path: match[1] as string, name: match[2] as string } : undefined
}

export async function checkQualifiedSymbol(ctx: Context, claim: ExtractedClaim, { path, name }: { path: string; name: string }): Promise<void> {
  const candidates = [...new Set([joinPath(dirOf(claim.file), path), joinPath('', path)])].filter((c): c is string => c !== undefined)
  const file = candidates.find((candidate) => ctx.fileSet.has(candidate))
  if (!file) {
    for (const candidate of candidates) if (await ctx.isIgnored(candidate)) return
    ctx.find(claim, {
      claimType: 'path',
      claimText: claim.text,
      evidenceStrength: STRENGTH.path,
      reason: `no file or folder ${path} in the repo source`,
    })
    return
  }
  if (!hasParser(file)) {
    ctx.skip(claim, `qualified symbol ${claim.text} not checked: no parser for ${file}`)
    return
  }
  const names = await definedNames(file, ctx.read, ctx.fileSet)
  if (names.has(name)) return
  ctx.find(claim, {
    claimType: 'qualifiedSymbol',
    claimText: claim.text,
    evidenceStrength: 'likely',
    reason: `${file} defines no function, class, const or type ${name}`,
    suggestion: oneEditAway(name, names),
  })
}
