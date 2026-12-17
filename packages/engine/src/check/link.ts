import MarkdownIt from 'markdown-it'

import type { ExtractedClaim } from '../extract.js'
import { dirOf, joinPath, type Context } from '../finding.js'
import { STRENGTH } from '../strength.js'

const MARKDOWN = /\.(?:md|mdc|markdown|mdx)$/i
const parser = new MarkdownIt({ html: true })

const decode = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** GitHub's heading slug: lower case, punctuation dropped, spaces to hyphens. */
export function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
    .replace(/ /g, '-')
}

/** Every heading anchor of a markdown document, duplicates numbered as GitHub numbers them. */
export function anchors(markdown: string): Set<string> {
  const tokens = parser.parse(markdown, {})
  const counts = new Map<string, number>()
  const found = new Set<string>()
  for (const [index, token] of tokens.entries()) {
    if (token.type !== 'heading_open') continue
    const inline = tokens[index + 1]
    const text = (inline?.children ?? [])
      .filter((child) => child.type === 'text' || child.type === 'code_inline')
      .map((child) => child.content)
      .join('')
    const base = slug(text)
    const count = counts.get(base) ?? 0
    counts.set(base, count + 1)
    found.add(count ? `${base}-${count}` : base)
  }
  return found
}

export async function checkLink(ctx: Context, claim: ExtractedClaim): Promise<void> {
  const hash = claim.text.indexOf('#')
  const rawPath = (hash < 0 ? claim.text : claim.text.slice(0, hash)).replace(/\?.*$/, '')
  const anchor = hash < 0 ? undefined : decode(claim.text.slice(hash + 1))
  const target = rawPath ? joinPath(dirOf(claim.file), decode(rawPath).replace(/\\/g, '/')) : claim.file
  if (target === undefined) return
  const proven = { claimType: 'link', claimText: claim.text, evidenceStrength: STRENGTH.link } as const

  const isFile = ctx.fileSet.has(target)
  if (!isFile && !ctx.dirs.has(target) && target !== '') {
    if ((await ctx.isIgnored(target)) || (await ctx.isIgnored(target + '/'))) return
    ctx.find(claim, { ...proven, reason: `link target ${target} is not in the repo source` })
    return
  }
  if (!anchor || !isFile || !MARKDOWN.test(target)) return
  const content = await ctx.read(target)
  if (content === undefined) return
  if (anchors(content).has(anchor.toLowerCase())) return
  ctx.find(claim, { ...proven, reason: `anchor #${anchor} matches no heading in ${target}` })
}
