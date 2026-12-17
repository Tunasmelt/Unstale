import type { ExtractedClaim } from '../extract.js'
import type { Context } from '../finding.js'
import { STRENGTH } from '../strength.js'

const NAME = '[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+'
const INLINE = new RegExp(`^\\$?\\{?(${NAME})\\}?(?:=\\S*)?$`)
const IN_TEXT = new RegExp(`(?<![\\w-])${NAME}(?![\\w-])`, 'g')
const DOC = /\.(?:md|mdx|mdc|markdown|rst|adoc)$/i
/** `.env.example` and its kin: read even when a gitignore rule like `.env*` covers them. */
const ENV_FAMILY = /(?:^|\/)(?:\.env\.[\w.-]*(?:example|sample|template|defaults|dist)[\w.-]*|example\.env)$/i
const MAX_BYTES = 1_048_576

/** The env var an inline code claim names, or undefined. */
export const envVarClaim = (text: string) => INLINE.exec(text)?.[1]

/** Every env var name a shell line mentions. */
export const envVarsInShell = (text: string) => [...new Set(text.match(IN_TEXT) ?? [])]

const known = new WeakMap<Context, Promise<Set<string>>>()

/** Upper snake case names in `.env` family files and source files (everything not ignored that is not a doc). */
function knownNames(ctx: Context): Promise<Set<string>> {
  let names = known.get(ctx)
  if (!names) {
    names = (async () => {
      const found = new Set<string>()
      for (const file of ctx.files) {
        if (DOC.test(file)) continue
        if (!ENV_FAMILY.test(file) && (await ctx.isIgnored(file))) continue
        const text = await ctx.read(file)
        if (text === undefined || text.length > MAX_BYTES) continue
        for (const match of text.match(IN_TEXT) ?? []) found.add(match)
      }
      return found
    })()
    known.set(ctx, names)
  }
  return names
}

export async function checkEnvVar(ctx: Context, claim: ExtractedClaim, name: string): Promise<void> {
  if ((await knownNames(ctx)).has(name)) return
  ctx.find(claim, {
    claimType: 'envVar',
    claimText: name,
    evidenceStrength: STRENGTH.envVar,
    reason: `${name} is in no .env example file and no source file`,
  })
}
