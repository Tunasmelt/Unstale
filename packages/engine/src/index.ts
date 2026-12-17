import { z } from 'zod'

export { check } from './discover.js'
export type { Report } from './discover.js'
export { extractClaims } from './extract.js'
export type { ExtractedClaim, Skip } from './extract.js'
export type { Finding } from './finding.js'
export type { RepoSource } from './repo-source.js'
export { allowedStrength, checkEvidenceStrength, STRENGTH } from './strength.js'
export type { Measured, Strength } from './strength.js'

export const ClaimType = z.enum(['path', 'command', 'packageManager', 'dependency', 'envVar', 'versionTool', 'identifier', 'route', 'count', 'link'])
export type ClaimType = z.infer<typeof ClaimType>

export const ENGINE_VERSION = '0.0.0'
