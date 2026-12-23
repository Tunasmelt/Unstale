import type { FindingClaimType, UnmeasuredClaimType } from './finding.js'

export type Strength = 'proven' | 'likely' | 'off'

/**
 * The evidence strength each check gives its findings (ADR-003). The benchmark checks this table
 * against the latest precision: proven needs 95% or more over at least 30 labelled findings, likely 80%.
 */
export const STRENGTH = {
  path: 'proven',
  link: 'proven',
  command: 'proven',
  dependency: 'proven',
  packageManager: 'proven',
  envVar: 'likely',
} as const satisfies Record<Exclude<FindingClaimType, UnmeasuredClaimType>, Strength>

/** The labelled numbers of one claim type in a benchmark result. */
export interface Measured {
  stale: number
  notStale: number
  precision: number | null
}

const RANK: Record<Strength, number> = { off: 0, likely: 1, proven: 2 }

/** The highest strength a claim type's numbers allow (ADR-003); off while unmeasured. */
export function allowedStrength(measured: Measured | undefined): Strength {
  if (!measured || measured.precision === null) return 'off'
  if (measured.precision >= 95 && measured.stale + measured.notStale >= 30) return 'proven'
  return measured.precision >= 80 ? 'likely' : 'off'
}

/** Each claim type set stronger than its benchmark numbers allow. With no setting, the engine table is checked. */
export function checkEvidenceStrength(
  result: { claimTypes: Record<string, Measured> },
  setting: Record<string, Strength> = STRENGTH,
): { ok: boolean; problems: { claimType: string; strength: Strength; allowed: Strength }[] } {
  const problems = Object.entries(setting)
    .map(([claimType, strength]) => ({ claimType, strength, allowed: allowedStrength(result.claimTypes[claimType]) }))
    .filter(({ strength, allowed }) => RANK[strength] > RANK[allowed])
  return { ok: problems.length === 0, problems }
}
