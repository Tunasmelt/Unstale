import type { ExtractedClaim } from '../extract.js'
import type { Context } from '../finding.js'

/** Built-in and user-level slash commands: never resolved in the repo source. */
const BUILT_IN = new Set(
  (
    'add-dir agents bug clear compact config context cost doctor exit export help hooks ide init install-github-app login logout ' +
    'mcp memory model permissions plugin pr-comments release-notes resume review rewind security-review status statusline ' +
    'terminal-setup todos upgrade usage vim bashes output-style privacy-settings sandbox feedback btw fast effort skills ' +
    'plan tasks theme copy branch fork rename add agent quit'
  ).split(' '),
)
const SLASH = /^\/([a-z][\w-]*(?::[\w-]+)*)$/i
const MCP = /\bmcp__([A-Za-z0-9-]+(?:_[A-Za-z0-9-]+)*?)__([A-Za-z0-9_-]+)/g

/** The slash command name inline code is exactly, or undefined. */
export const slashCommandClaim = (text: string) => SLASH.exec(text.trim())?.[1]

/** Every `mcp__server__tool` token in the text. */
export const mcpToolClaims = (text: string) => [...text.matchAll(MCP)].map((m) => ({ token: m[0], server: m[1] as string }))

export async function checkSlashCommand(ctx: Context, claim: ExtractedClaim, name: string): Promise<void> {
  if (BUILT_IN.has(name.toLowerCase())) return
  const path = name.split(':').join('/')
  const lower = (p: string) => p.toLowerCase()
  const known = new Set(ctx.files.map(lower))
  const defined =
    known.has(lower(`.claude/commands/${path}.md`)) ||
    known.has(lower(`.claude/skills/${path}/skill.md`)) ||
    known.has(lower(`.claude/agents/${path}.md`))
  if (defined) return
  ctx.find(claim, {
    claimType: 'agentWiring',
    claimText: claim.text,
    evidenceStrength: 'likely',
    reason: `no skill or command ${name} under .claude/`,
  })
}

const readServers = async (ctx: Context): Promise<Set<string> | undefined> => {
  const text = await ctx.read('.mcp.json')
  if (text === undefined || !ctx.fileSet.has('.mcp.json')) return undefined
  try {
    const servers = (JSON.parse(text) as { mcpServers?: unknown }).mcpServers
    return new Set(servers && typeof servers === 'object' ? Object.keys(servers) : [])
  } catch {
    return undefined
  }
}

export async function checkMcpTool(ctx: Context, claim: ExtractedClaim, token: string, server: string): Promise<void> {
  const servers = await readServers(ctx)
  if (!servers) {
    ctx.skip(claim, `MCP tool ${token} not checked: no readable .mcp.json in the repo source`)
    return
  }
  if (servers.has(server)) return
  ctx.find(claim, {
    claimType: 'agentWiring',
    claimText: token,
    evidenceStrength: 'likely',
    reason: `no MCP server ${server} in .mcp.json`,
  })
}
