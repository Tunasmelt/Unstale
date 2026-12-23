import type { ExtractedClaim } from '../extract.js'
import { oneEditAway, type Context } from '../finding.js'
import { STRENGTH } from '../strength.js'

const SCOPED = /^(@[a-z0-9][\w.-]*\/[a-z0-9][\w.-]*)(?:@[^\s@/]+)?$/i

/** The scoped package name an inline code claim names, or undefined. */
export const dependencyClaim = (text: string) => SCOPED.exec(text)?.[1]

export async function checkDependency(ctx: Context, claim: ExtractedClaim, name: string): Promise<void> {
  const manifests = await ctx.manifests()
  if (!manifests.length) {
    ctx.skip(claim, `dependency ${name} not checked: no package.json in the repo source`)
    return
  }
  const known = new Set<string>()
  for (const manifest of manifests) {
    if (manifest.name) known.add(manifest.name)
    for (const dependency of manifest.dependencies) known.add(dependency)
  }
  if (known.has(name)) return
  ctx.find(claim, {
    claimType: 'dependency',
    claimText: claim.text,
    evidenceStrength: STRENGTH.dependency,
    reason: `${name} is in no package.json in the repo source`,
    suggestion: oneEditAway(name, known),
  })
}
