import type { ExtractedClaim } from '../extract.js'
import type { Context } from '../finding.js'

/** Dev tools that were replaced, each with its successor. */
export const REPLACED = new Map([
  ['tslint', 'eslint'],
  ['jscs', 'eslint'],
  ['node-sass', 'sass'],
  ['istanbul', 'nyc'],
])

const RUNNERS = new Set(['npx', 'pnpx', 'bunx'])
const MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun'])
const RUN_SUBCOMMANDS = new Set(['exec', 'dlx', 'x'])

const firstWord = (words: string[]) => words.find((word) => !word.startsWith('-'))

/** The tool a command's words run: through a runner such as `npx`, or as the command itself. */
function toolOf(words: string[], isCommand: boolean): string | undefined {
  const [first = '', ...rest] = words
  let tool: string | undefined
  if (RUNNERS.has(first)) tool = firstWord(rest)
  else if (MANAGERS.has(first)) {
    const at = rest.findIndex((word) => !word.startsWith('-'))
    if (RUN_SUBCOMMANDS.has(rest[at] ?? '')) tool = firstWord(rest.slice(at + 1))
  } else if (isCommand || rest.length) tool = first
  return tool?.replace(/(?<=.)@[^/]*$/, '')
}

export async function checkReplacedTool(ctx: Context, claim: ExtractedClaim, words: string[], isCommand: boolean): Promise<void> {
  const tool = toolOf(words, isCommand)
  const successor = tool === undefined ? undefined : REPLACED.get(tool)
  if (tool === undefined || successor === undefined) return
  const manifests = await ctx.manifests()
  if (manifests.some((manifest) => manifest.dependencies.has(tool))) return
  if (!manifests.some((manifest) => manifest.dependencies.has(successor))) return
  ctx.find(claim, {
    claimType: 'replacedTool',
    claimText: words.join(' '),
    evidenceStrength: 'likely',
    reason: `${tool} was replaced by ${successor}; ${tool} is in no package.json and ${successor} is`,
    suggestion: successor,
  })
}
