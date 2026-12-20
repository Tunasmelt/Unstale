import type { ExtractedClaim } from '../extract.js'
import type { Context } from '../finding.js'

const TRIGGER_CODE = /`\s*(?:CI|pre-commit|hook)\s*`/
const WORKFLOW_LINK = /\]\(\s*<?[^)\s]*\.github\/workflows\/[^)\s]+\.ya?ml/i
const BACKING =
  /^(?:\.github\/workflows\/[^/]+\.ya?ml|\.husky\/[^/]+|\.?lefthook(?:-local)?\.(?:ya?ml|json|toml)|\.pre-commit-config\.ya?ml|\.git-hooks\/[^/]+|\.githooks\/[^/]+)$/i

/** True when the doc line says the command runs in CI or a hook. */
export async function claimsCiBacking(ctx: Context, claim: ExtractedClaim): Promise<boolean> {
  const line = await ctx.lineOf(claim)
  return TRIGGER_CODE.test(line) || WORKFLOW_LINK.test(line)
}

const squash = (text: string) => text.replace(/\s+/g, ' ').trim()

export async function checkCiBacking(ctx: Context, claim: ExtractedClaim, command: string): Promise<void> {
  const files = ctx.files.filter((file) => BACKING.test(file))
  if (!files.length) {
    ctx.skip(claim, `CI backing of "${command}" not checked: no workflow, husky, lefthook or pre-commit file in the repo source`)
    return
  }
  const wanted = squash(command)
  for (const file of files) {
    const text = await ctx.read(file)
    if (text !== undefined && squash(text).includes(wanted)) return
  }
  ctx.find(claim, {
    claimType: 'ciBacking',
    claimText: wanted,
    evidenceStrength: 'likely',
    reason: `"${wanted}" is in no workflow, husky, lefthook or pre-commit file`,
  })
}
