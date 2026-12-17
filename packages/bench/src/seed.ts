import { check, type RepoSource } from '../../engine/src/index.js'

/** One known break: files deleted and files written, applied alone to a copy of the fixture repo. */
export interface Break {
  claimType: string
  delete?: string[]
  write?: Record<string, string>
}

export interface SeedReport {
  claimTypes: Record<string, { seeded: number; caught: number; catchRate: number }>
}

/** A repo source over files held in memory. */
export function memorySource(files: Record<string, string>): RepoSource {
  return {
    listFiles: async () => Object.keys(files),
    readFile: async (path) => {
      const content = Object.hasOwn(files, path) ? files[path] : undefined
      if (content === undefined) throw new Error(`no such file: ${path}`)
      return content
    },
    isIgnored: async () => false,
  }
}

const keys = async (files: Record<string, string>) =>
  (await check(memorySource(files))).findings.map((f) => ({ claimType: f.claimType, key: JSON.stringify([f.file, f.claimType, f.claimText]) }))

/** Apply each break to a copy of the fixture repo; a break is caught when it brings a new finding of its claim type. */
export async function seed(options: { files: Record<string, string>; breaks: Break[] }): Promise<SeedReport> {
  const before = new Set((await keys(options.files)).map((f) => f.key))
  const claimTypes: SeedReport['claimTypes'] = {}
  for (const change of options.breaks) {
    const deleted = new Set(change.delete ?? [])
    const files = { ...Object.fromEntries(Object.entries(options.files).filter(([path]) => !deleted.has(path))), ...change.write }
    const caught = (await keys(files)).some((f) => f.claimType === change.claimType && !before.has(f.key))
    const numbers = (claimTypes[change.claimType] ??= { seeded: 0, caught: 0, catchRate: 0 })
    numbers.seeded++
    if (caught) numbers.caught++
    numbers.catchRate = Math.round((numbers.caught / numbers.seeded) * 1000) / 10
  }
  return { claimTypes }
}
