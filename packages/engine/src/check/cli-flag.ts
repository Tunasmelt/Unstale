import type { ExtractedClaim } from '../extract.js'
import type { Context, Manifest } from '../finding.js'

const DOC = /\.(?:md|mdx|mdc|markdown|rst|adoc|txt)$/i
const FLAG = /^--[A-Za-z0-9][\w-]*/
const MAX_BYTES = 1_048_576

/** A command line split into its commands' words, leading `VAR=value` assignments dropped. */
export function commandWords(text: string): string[][] {
  return text
    .split(/\s*(?:&&|\|\||;|\|)\s*/)
    .map((part) => part.trim().split(/\s+/).filter(Boolean))
    .map((tokens) => {
      let start = 0
      while (/^[A-Za-z_]\w*=/.test(tokens[start] ?? '')) start++
      return tokens.slice(start)
    })
    .filter((tokens) => tokens.length)
}

/** The package whose `bin` is this command name. */
const binOwner = (manifests: Manifest[], name: string) => manifests.find((manifest) => manifest.bins.has(name))

export async function checkCliFlag(ctx: Context, claim: ExtractedClaim, words: string[]): Promise<void> {
  const [name = '', ...rest] = words
  const flags = rest.map((word) => FLAG.exec(word)?.[0]).filter((flag): flag is string => !!flag)
  if (!flags.length) return
  const manifest = binOwner(await ctx.manifests(), name)
  if (!manifest) return
  const prefix = manifest.dir ? `${manifest.dir}/` : ''
  const sources: string[] = []
  for (const file of ctx.files) {
    if (!file.startsWith(prefix) || DOC.test(file) || file === manifest.path) continue
    if (await ctx.isIgnored(file)) continue
    const text = await ctx.read(file)
    if (text !== undefined && text.length <= MAX_BYTES) sources.push(text)
  }
  for (const flag of new Set(flags)) {
    const pattern = new RegExp(`${flag.replace(/[-]/g, '\\-')}(?![\\w-])`)
    if (sources.some((text) => pattern.test(text))) continue
    ctx.find(claim, {
      claimType: 'cliFlag',
      claimText: words.join(' '),
      evidenceStrength: 'likely',
      reason: `flag ${flag} appears nowhere in the source of ${manifest.name ?? manifest.path} (bin ${name})`,
    })
  }
}
