import { z } from 'zod'

export { check } from './discover.js'
export type { Report } from './discover.js'
export { extractClaims, extractDoc } from './extract.js'
export type { ExtractedClaim, Skip } from './extract.js'
export { UNMEASURED } from './finding.js'
export type { Finding, UnmeasuredClaimType } from './finding.js'
export type { Branches, RepoSource } from './repo-source.js'
export { allowedStrength, checkEvidenceStrength, STRENGTH } from './strength.js'
export type { Measured, Strength } from './strength.js'

export const ClaimType = z.enum([
  'path',
  'command',
  'packageManager',
  'dependency',
  'envVar',
  'versionTool',
  'identifier',
  'route',
  'count',
  'link',
  'cliFlag',
  'configKey',
  'qualifiedSymbol',
  'agentWiring',
  'ciBacking',
  'defaultBranch',
  'toolVersion',
  'codeBlockImport',
  'replacedTool',
])
export type ClaimType = z.infer<typeof ClaimType>

export const ENGINE_VERSION = '0.0.0'
