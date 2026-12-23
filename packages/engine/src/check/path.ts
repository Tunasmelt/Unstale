import type { ExtractedClaim } from '../extract.js'
import { dirOf, joinPath, oneEditAway, type Context } from '../finding.js'
import { STRENGTH } from '../strength.js'

const EXTENSIONS = new Set(
  (
    'ts tsx mts cts js jsx mjs cjs json jsonc md mdx mdc markdown yaml yml toml ini cfg conf xml csv txt ' +
    'py rb go rs java kt kts swift c h cc cpp hpp cs php sh bash zsh ps1 sql prisma graphql gql proto ' +
    'css scss sass less html htm vue svelte astro lock png jpg jpeg gif svg ico webp pdf'
  ).split(' '),
)

/** Placeholders, globs, variables and URLs are not checkable paths. */
const NOT_A_PATH = /[\s<>*{}?[\]$:|"'`(),;!=&%#]|^-|^~|^@[^/]|\.\.\.|^\/\//

/** The repo path an inline code or import claim names, or undefined when it is not a path claim. */
export function pathClaim(text: string): string | undefined {
  const path = text.replace(/\\/g, '/')
  if (NOT_A_PATH.test(path) || !/[A-Za-z0-9]/.test(path)) return undefined
  const name = path.replace(/\/+$/, '').split('/').pop() ?? ''
  const extension = /\.([A-Za-z0-9]+)$/.exec(name)?.[1]?.toLowerCase()
  if (!path.includes('/') && !(extension && EXTENSIONS.has(extension) && name.length > extension.length + 1)) return undefined
  return path
}

/** True when the doc line asks to create what the claim names. */
export async function createsIt(ctx: Context, claim: ExtractedClaim): Promise<boolean> {
  const line = await ctx.lineOf(claim)
  const at = line.indexOf(claim.text)
  // Only the sentence the claim is in: an earlier "Create `x`." does not cover a later claim.
  const before = (at < 0 ? line : line.slice(0, at)).split(/[.;!?]\s/).pop() ?? ''
  return /\b(?:create|creates|creating|add a new|touch|mkdir|generate|generates)\b/i.test(before)
}

export async function checkPath(ctx: Context, claim: ExtractedClaim): Promise<void> {
  const written = pathClaim(claim.text)
  if (!written) return
  if (claim.source === 'inlineCode' && (await createsIt(ctx, claim))) return
  const path = written.replace(/\/+$/, '')
  const exists = (candidate: string) => ctx.fileSet.has(candidate) || ctx.dirs.has(candidate) || candidate === ''

  // A bare file name is a claim that such a file exists somewhere in the repo.
  if (!path.includes('/')) {
    if (ctx.files.some((file) => file === path || file.endsWith('/' + path))) return
  }
  const candidates = [...new Set([joinPath(dirOf(claim.file), path), joinPath('', path)])].filter(
    (candidate): candidate is string => candidate !== undefined,
  )
  if (!candidates.length || candidates.some(exists)) return
  // A folder rule (`dist/`) matches the folder, so ask about both spellings.
  for (const candidate of candidates) {
    if ((await ctx.isIgnored(candidate)) || (await ctx.isIgnored(candidate + '/'))) return
  }

  ctx.find(claim, {
    claimType: 'path',
    claimText: claim.text,
    evidenceStrength: STRENGTH.path,
    reason: `no file or folder ${path} in the repo source`,
    suggestion: suggestPath(ctx, candidates),
  })
}

/** The single closest existing path: the same file name elsewhere, else one edit away. */
function suggestPath(ctx: Context, candidates: string[]): string | undefined {
  const name = candidates[0]?.split('/').pop() ?? ''
  const sameName = ctx.files.filter((file) => file.split('/').pop() === name)
  if (sameName.length === 1) return sameName[0]
  if (sameName.length > 1) return undefined
  const options = [...ctx.files, ...ctx.dirs]
  const near = new Set(candidates.map((candidate) => oneEditAway(candidate, options)).filter((x): x is string => !!x))
  return near.size === 1 ? [...near][0] : undefined
}
