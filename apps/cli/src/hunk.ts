/** One doc line and the line ending after it ('' on the last line). */
export interface DocLine {
  text: string
  end: string
}

/** Split text into lines, keeping each line ending (CRLF, LF or CR) so joining gives back the same text. */
export function splitLines(text: string): DocLine[] {
  const parts = text.split(/(\r\n|\r|\n)/)
  const lines: DocLine[] = []
  for (let i = 0; i < parts.length; i += 2) lines.push({ text: parts[i] ?? '', end: parts[i + 1] ?? '' })
  return lines
}

export const joinLines = (lines: DocLine[]) => lines.map((l) => l.text + l.end).join('')

export interface Replacement {
  claimText: string
  replacement: string
}

/** Where a claim is written as a claim: in backticks, as a link target, or as an `@` import. */
function marked(line: string, at: number, length: number): boolean {
  const before = line.slice(0, at)
  const after = line[at + length]
  return (before.endsWith('`') && after === '`') || /\]\(\s*<?$/.test(before) || /^\s*\[[^\]]*\]:\s*<?$/.test(before) || before.endsWith('@')
}

/**
 * The line with every replacement made, or undefined when a claim text is not on it.
 * Each claim text goes to its own occurrence: marked ones (backticks, link targets) first, in line order.
 */
export function editLine(line: string, replacements: Replacement[]): string | undefined {
  const taken: { at: number; length: number; replacement: string }[] = []
  const overlaps = (at: number, length: number) => taken.some((t) => at < t.at + t.length && t.at < at + length)
  for (const { claimText, replacement } of replacements) {
    if (!claimText) return undefined
    const all: number[] = []
    for (let at = line.indexOf(claimText); at !== -1; at = line.indexOf(claimText, at + 1)) all.push(at)
    const ordered = [...all.filter((at) => marked(line, at, claimText.length)), ...all.filter((at) => !marked(line, at, claimText.length))]
    const at = ordered.find((candidate) => !overlaps(candidate, claimText.length))
    if (at === undefined) return undefined
    taken.push({ at, length: claimText.length, replacement })
  }
  let out = line
  for (const t of [...taken].sort((a, b) => b.at - a.at)) out = out.slice(0, t.at) + t.replacement + out.slice(t.at + t.length)
  return out
}

/** The hunks of one doc as a unified diff, one `@@` block per changed line. */
export function unifiedDiff(file: string, hunks: { line: number; before: string; after: string }[]): string {
  if (!hunks.length) return ''
  const out = [`--- a/${file}`, `+++ b/${file}`]
  for (const h of hunks) out.push(`@@ -${h.line},1 +${h.line},1 @@`, `-${h.before}`, `+${h.after}`)
  return out.join('\n') + '\n'
}
