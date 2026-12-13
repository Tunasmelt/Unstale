import { z } from 'zod'

export { check } from './discover.js'
export type { Report } from './discover.js'
export { extractClaims } from './extract.js'
export type { ExtractedClaim, Skip } from './extract.js'
export type { RepoSource } from './repo-source.js'

export const ClaimType = z.enum(['path', 'command', 'packageManager', 'versionTool', 'identifier', 'route', 'count', 'link'])
export type ClaimType = z.infer<typeof ClaimType>

export const ENGINE_VERSION = '0.0.0'
