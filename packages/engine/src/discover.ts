import { extractDoc, isTooLarge, type ExtractedClaim, type Skip } from './extract.js'
import { findStale, type Finding } from './finding.js'
import type { RepoSource } from './repo-source.js'

export interface Report {
  entryDocs: string[]
  agentDocs: string[]
  claims: ExtractedClaim[]
  findings: Finding[]
  skips: Skip[]
}

// Names without a path match at any depth; names with a path only from the repo root.
const ENTRY_NAME = /(?:^|\/)(?:agents(?:\.override)?\.md|claude\.md|readme\.md|gemini\.md|\.cursorrules|\.windsurfrules|\.clinerules)$/i
const ENTRY_PATH =
  /^(?:\.cursor\/rules\/(?:.*\/)?[^/]*\.mdc|\.github\/copilot-instructions\.md|\.claude\/agents\/(?:.*\/)?[^/]*\.md|\.claude\/skills\/(?:.*\/)?skill\.md)$/i
const MARKDOWN = /\.(?:md|mdc|markdown)$/i

/** The repo path a link or import points at, or undefined when it leaves the repo root. */
function resolve(from: string, { source, text }: ExtractedClaim): string | undefined {
  let target = text
  if (source === 'link') {
    target = target.replace(/[?#].*$/, '')
    try {
      target = decodeURIComponent(target)
    } catch {
      // Not percent-encoded; use the path as written.
    }
  } else if (target.startsWith('~') || target.startsWith('/')) return undefined
  const parts = target.startsWith('/') ? [] : from.split('/').slice(0, -1)
  for (const part of target.split('/')) {
    if (part === '..') {
      if (parts.pop() === undefined) return undefined
    } else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/')
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Check a repo source: find the agent docs and extract their claims. Unmeasured claim types run only when in `turnedOn`. */
export async function check(repo: RepoSource, options: { turnedOn?: Iterable<string> } = {}): Promise<Report> {
  const files = await repo.listFiles()
  const listed = new Set(files)
  const entryDocs: string[] = []
  for (const path of files) {
    if ((ENTRY_NAME.test(path) || ENTRY_PATH.test(path)) && !(await repo.isIgnored(path))) entryDocs.push(path)
  }

  const agentDocs = [...entryDocs]
  const seen = new Set(entryDocs)
  const claims: ExtractedClaim[] = []
  const codeImports: ExtractedClaim[] = []
  const skips: Skip[] = []
  // The list grows while it is walked; `seen` makes link cycles end.
  for (const file of agentDocs) {
    let content: string
    try {
      content = await repo.readFile(file)
    } catch (error) {
      skips.push({ file, reason: `could not be read: ${message(error)}` })
      continue
    }
    if (isTooLarge(content)) {
      skips.push({ file, reason: 'too large' })
      continue
    }
    let doc: ReturnType<typeof extractDoc>
    try {
      doc = extractDoc(content, file)
    } catch (error) {
      skips.push({ file, reason: `could not be processed: ${message(error)}` })
      continue
    }
    for (const skip of doc.skips) skips.push(skip)
    for (const claim of doc.codeImports) codeImports.push(claim)
    for (const claim of doc.claims) {
      claims.push(claim)
      if (claim.source !== 'link' && claim.source !== 'import') continue
      const target = resolve(file, claim)
      if (!target || seen.has(target) || !listed.has(target) || !MARKDOWN.test(target)) continue
      seen.add(target)
      if (!(await repo.isIgnored(target))) agentDocs.push(target)
    }
  }
  // Code-block imports are checked only when turned on, so they stay out of the report's claims.
  const stale = await findStale(repo, [...claims, ...codeImports], options.turnedOn)
  return { entryDocs, agentDocs, claims, findings: stale.findings, skips: [...skips, ...stale.skips] }
}
