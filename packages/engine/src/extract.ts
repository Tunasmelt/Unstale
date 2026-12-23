import MarkdownIt from 'markdown-it'

export interface ExtractedClaim {
  file: string
  line: number
  source: 'inlineCode' | 'link' | 'import' | 'command' | 'codeImport'
  text: string
  /** For a code-block import: `js`, `python`, or the fence language when it has no parser. */
  lang?: string
}

export interface Skip {
  file: string
  line?: number
  reason: string
}

const MAX_BYTES = 1_048_576
const MAX_NESTING = 20
const SHELLS = new Set(['sh', 'bash', 'shell', 'zsh', 'console', 'shell-session'])
const CAPTURE_RULES = ['backticks', 'link', 'image'].map((name) => {
  const parser = new MarkdownIt()
  parser.inline.ruler.enableOnly(name)
  const rule = parser.inline.ruler.getRules('')[0]
  if (!rule) throw new Error(`Missing markdown-it rule: ${name}`)
  return { name, rule }
})

export function isTooLarge(markdown: string): boolean {
  return markdown.length > MAX_BYTES || new TextEncoder().encode(markdown).length > MAX_BYTES
}

// Quoted text and arithmetic are consumed first so a `<<` inside them is not a heredoc.
const HEREDOC = /"(?:\\.|[^"\\])*"?|'[^']*'?|\(\((?:[^)]|\)(?!\)))*(?:\)\))?|<<<|<<-?\s*(["']?)\\?([A-Za-z_][\w.-]*)\1/g

/** Logical command lines of a shell block: continuations joined, comments and heredoc bodies left out. */
function shellCommands(lines: string[], promptOnly: boolean): { index: number; text: string }[] {
  const commands: { index: number; text: string }[] = []
  const heredocs: string[] = []
  let parts: string[] = []
  let start = 0
  for (const [index, raw] of lines.entries()) {
    let line = raw.trim()
    if (heredocs.length) {
      if ((promptOnly ? line.replace(/^>\s?/, '') : line) === heredocs[0]) heredocs.shift()
      continue
    }
    if (!parts.length) {
      if (!line || line.startsWith('#') || (promptOnly && !/^\$\s/.test(line))) continue
      start = index
    }
    let slashes = 0
    while (line[line.length - 1 - slashes] === '\\') slashes++
    const continues = slashes % 2 === 1
    if (continues) line = line.slice(0, -1).trim()
    parts.push(line)
    if (continues && index < lines.length - 1) continue
    const text = parts.filter(Boolean).join(' ')
    parts = []
    commands.push({ index: start, text })
    for (const match of text.matchAll(HEREDOC)) if (match[2]) heredocs.push(match[2])
  }
  return commands
}

function fenceCommands(content: string): { index: number; text: string }[] {
  const lines = content.split('\n')
  const all = shellCommands(lines, false)
  if (!all.some(({ text }) => /^\$\s/.test(text))) return all
  return shellCommands(lines, true).map(({ index, text }) => ({ index, text: text.replace(/^\$\s+/, '') }))
}

/** `@` plus a path: relative (`./`, `../`, `~/`), or containing `/` and ending in a file extension. */
function importPath(raw: string): string | undefined {
  // A loop, not a regex: `[.,]+$` backtracks quadratically on long punctuation runs.
  let end = raw.length
  while (end > 0 && '.,;:!?'.includes(raw.charAt(end - 1))) end--
  const path = raw.slice(0, end)
  if (path.includes(':')) return undefined
  return /^(?:\.\.?\/|~\/)/.test(path) || (path.includes('/') && /\.[A-Za-z0-9]+$/.test(path)) ? path : undefined
}

const JS_LANGS = new Set(['ts', 'tsx', 'typescript', 'js', 'jsx', 'javascript', 'mjs', 'cjs', 'mts', 'cts'])
const PY_LANGS = new Set(['py', 'python', 'python3'])
const NOT_CODE = new Set(['', 'text', 'txt', 'plaintext', 'md', 'markdown', 'diff', 'json', 'jsonc', 'yaml', 'yml', 'toml', 'ini', 'html', 'xml', 'css'])
const JS_IMPORT = /^(?:import\b|export\b.*\bfrom\b|(?:const|let|var)\b.*\brequire\s*\()/
const PY_IMPORT = /^(?:from\s+\S+\s+import\b|import\s+[\w.]+)/
const OTHER_IMPORT = /^(?:import\s|use\s+[\w:]+|from\s+\S+\s+import\s|#\s*include\s|extern\s+crate\s|require\s|using\s+[\w.]+\s*;)/

/** Import statements of a TS, JS or Python fence, multi-line ones joined; for other languages, the import-like lines. */
function fenceImports(content: string, info: string): { index: number; text: string; lang: string }[] {
  const raw = (info.trim().split(/\s/)[0] ?? '').toLowerCase()
  const lang = JS_LANGS.has(raw) ? 'js' : PY_LANGS.has(raw) ? 'python' : raw
  if (NOT_CODE.has(lang) || SHELLS.has(lang)) return []
  const pattern = lang === 'js' ? JS_IMPORT : lang === 'python' ? PY_IMPORT : OTHER_IMPORT
  const [open, close] = lang === 'python' ? ['(', ')'] : ['{', '}']
  const lines = content.split('\n')
  const found: { index: number; text: string; lang: string }[] = []
  for (let index = 0; index < lines.length; index++) {
    const line = (lines[index] ?? '').trim()
    if (!pattern.test(line)) continue
    const parts = [line]
    let end = index
    if (lang === 'js' || lang === 'python') {
      while (parts.join(' ').split(open).length > parts.join(' ').split(close).length && end < lines.length - 1) {
        parts.push((lines[++end] ?? '').trim())
      }
    }
    found.push({ index, text: parts.join(' '), lang })
    index = end
  }
  return found
}

/** Replace YAML frontmatter with blank lines, so every later line keeps its number. */
function blankFrontmatter(lines: string[]): string[] {
  if (lines[0]?.trimEnd() !== '---') return lines
  const end = lines.findIndex((line, index) => index > 0 && /^(?:---|\.\.\.)\s*$/.test(line))
  return end < 0 ? lines : lines.map((line, index) => (index <= end ? '' : line))
}

/** Extract candidates only, with what could not be processed. Not verified findings; never causes I/O. */
export function extractDoc(markdown: string, file: string): { claims: ExtractedClaim[]; skips: Skip[]; codeImports: ExtractedClaim[] } {
  if (isTooLarge(markdown)) throw new RangeError('Markdown exceeds the 1 MB UTF-8 limit')
  const lines = blankFrontmatter(markdown.replace(/\r\n?/g, '\n').split('\n'))
  const md = new MarkdownIt({ html: true, linkify: false, maxNesting: MAX_NESTING })
  // Claim text is the path as written, not the percent-encoded URL.
  md.normalizeLink = (url) => url
  // Parse blocks first so reference definitions are available to every inline parse.
  // Keep the definition tokens: they carry the line a reference link's path is on.
  md.core.ruler.disable(['inline', 'strip_references'])

  const claims: ExtractedClaim[] = []
  const skips: Skip[] = []
  const codeImports: ExtractedClaim[] = []
  const tooDeep = (line: number) => skips.push({ file, line, reason: 'nested deeper than the parser limit' })

  // The parser drops what is past its nesting limit without saying so.
  const tokenize = md.block.tokenize.bind(md.block)
  md.block.tokenize = (state, startLine, endLine) => {
    const line = state.skipEmptyLines(startLine)
    if (state.level >= MAX_NESTING && line < endLine && (state.sCount[line] ?? 0) >= state.blkIndent) tooDeep(line + 1)
    tokenize(state, startLine, endLine)
  }

  const env = {}
  const blocks = md.parse(lines.join('\n'), env)

  // A reference link's path text is at its definition; the first definition of a label wins.
  const definitions = new Map<string, number>()
  for (const block of blocks) {
    if (block.type !== 'reference_definition' || !block.map || !block.meta) continue
    const label = String((block.meta as { label: unknown }).label)
    if (definitions.has(label)) continue
    let line = block.map[0]
    while (line < block.map[1] - 1 && !lines[line]?.includes(']:')) line++
    if (/\]:\s*$/.test(lines[line] ?? '')) line++
    definitions.set(label, line + 1)
  }
  const usedDefinitions = new Set<string>()

  let inlineSource = ''
  let baseLine = 0
  let newlineOffsets: number[] = []
  let candidates: { offset: number; claim: ExtractedClaim }[] = []
  let cutShort: number | undefined

  const lineAt = (offset: number) => {
    // Binary search avoids rescanning the paragraph for each candidate.
    let low = 0
    let high = newlineOffsets.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if ((newlineOffsets[middle] ?? Infinity) < offset) low = middle + 1
      else high = middle
    }
    return baseLine + low + 1
  }
  const add = (offset: number, source: ExtractedClaim['source'], text: string, line = lineAt(offset)) => {
    candidates.push({ offset, claim: { file, line, source, text } })
  }

  const skipToken = md.inline.skipToken.bind(md.inline)
  md.inline.skipToken = (state) => {
    if (state.level >= MAX_NESTING && state.src === inlineSource) cutShort ??= lineAt(state.pos)
    skipToken(state)
  }

  // Wrap the pinned parser's existing rules to capture their original source offsets.
  // Token.map covers blocks only; searching rendered text loses escapes and repeated lines.
  const importAt = /@([^\s<>"'`()[\]@]+)/y
  md.inline.ruler.before('text', 'unstale_import', (state, silent) => {
    if (state.src[state.pos] !== '@' || (state.pos > 0 && !/\s/.test(state.src[state.pos - 1] ?? ''))) return false
    importAt.lastIndex = state.pos
    const raw = importAt.exec(state.src)?.[1]?.slice(0, state.posMax - state.pos - 1)
    const path = raw ? importPath(raw) : undefined
    if (!raw || !path) return false
    if (!silent) {
      if (state.src === inlineSource) add(state.pos, 'import', path)
      state.pending += `@${raw}`
    }
    state.pos += raw.length + 1
    return true
  })
  for (const { name, rule: original } of CAPTURE_RULES) {
    md.inline.ruler.at(name, (state, silent) => {
      const start = state.pos
      const count = state.tokens.length
      const matched = original(state, silent)
      // Image alt text is parsed in a separate source string and is not a doc claim.
      if (!matched || silent || state.src !== inlineSource) return matched
      const type = name === 'backticks' ? 'code_inline' : name === 'link' ? 'link_open' : 'image'
      const token = state.tokens.slice(count).find((item) => item.type === type)
      if (!token) return matched
      if (name === 'backticks') {
        if (token.content) add(start, 'inlineCode', token.content)
        return matched
      }
      const target = token.attrGet(name === 'link' ? 'href' : 'src')
      if (typeof target !== 'string' || !target || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) return matched
      const label = (token.meta as { label?: string } | null)?.label
      if (label === undefined) add(start, 'link', target)
      else if (!usedDefinitions.has(label)) {
        usedDefinitions.add(label)
        add(start, 'link', target, definitions.get(label))
      }
      return matched
    })
  }

  let rowLine = 0
  for (const block of blocks) {
    // Table cells carry no line of their own; their row does.
    if (block.type === 'tr_open' && block.map) rowLine = block.map[0]
    if (block.type === 'fence' && block.map && SHELLS.has((block.info.trim().split(/\s/)[0] ?? '').toLowerCase())) {
      for (const { index, text } of fenceCommands(block.content)) {
        claims.push({ file, line: block.map[0] + index + 2, source: 'command', text })
      }
    } else if (block.type === 'fence' && block.map) {
      for (const { index, text, lang } of fenceImports(block.content, block.info)) {
        codeImports.push({ file, line: block.map[0] + index + 2, source: 'codeImport', text, lang })
      }
    } else if (block.type === 'inline') {
      inlineSource = block.content
      baseLine = block.map?.[0] ?? rowLine
      newlineOffsets = []
      for (let i = 0; i < inlineSource.length; i++) if (inlineSource[i] === '\n') newlineOffsets.push(i)
      candidates = []
      cutShort = undefined
      md.inline.parse(inlineSource, md, env, [])
      candidates.sort((a, b) => a.offset - b.offset)
      // One push per claim: spreading a large array overflows the stack.
      for (const { claim } of candidates) claims.push(claim)
      if (cutShort !== undefined) tooDeep(cutShort)
    }
  }
  return { claims, skips, codeImports }
}

export function extractClaims(markdown: string, file: string): ExtractedClaim[] {
  return extractDoc(markdown, file).claims
}
