import { runCheck, UsageError } from './check.js'
import { ConfigError } from './config.js'
import { runFix, type Terminal } from './fix.js'
import { printJson, printText } from './print.js'

export { fixable, type Answer, type Hunk, type Terminal } from './fix.js'
export { REPORT_VERSION, reportSchema } from './print.js'

export interface RunResult {
  exitCode: number
  stdout: string
  stderr: string
}

const USAGE = 'usage: unstale check [dir] [--json] [--fail]\n       unstale fix [dir] [--dry-run] [--yes]\n'

const failure = (error: unknown): RunResult => {
  const message = error instanceof Error ? error.message : String(error)
  return { exitCode: 2, stdout: '', stderr: `${error instanceof UsageError || error instanceof ConfigError ? '' : 'internal error: '}${message}\n` }
}

/**
 * Run the cli: argv is what follows the program name. `terminal` is present only when one is attached.
 * check: exit 0 by default, 1 with --fail and a proven finding, 2 on error.
 * fix: exit 0 when it ran, 2 on error or with no terminal and no --yes.
 */
export async function run(argv: string[], options: { cwd: string; terminal?: Terminal }): Promise<RunResult> {
  const [command, ...rest] = argv
  if (command !== 'check' && command !== 'fix') return { exitCode: 2, stdout: '', stderr: USAGE }
  const flags = command === 'check' ? ['--fail', '--json'] : ['--dry-run', '--yes']
  const set = new Set<string>()
  const dirs: string[] = []
  for (const arg of rest) {
    if (flags.includes(arg)) set.add(arg)
    else if (arg.startsWith('-')) return { exitCode: 2, stdout: '', stderr: `unknown option ${arg}\n${USAGE}` }
    else dirs.push(arg)
  }
  if (dirs.length > 1) return { exitCode: 2, stdout: '', stderr: USAGE }
  try {
    if (command === 'fix') {
      return await runFix(options.cwd, { dir: dirs[0], dryRun: set.has('--dry-run'), yes: set.has('--yes'), terminal: options.terminal })
    }
    const result = await runCheck(options.cwd, dirs[0])
    const failed = set.has('--fail') && result.findings.some((f) => f.evidenceStrength === 'proven')
    return { exitCode: failed ? 1 : 0, stdout: set.has('--json') ? printJson(result) : printText(result), stderr: '' }
  } catch (error) {
    return failure(error)
  }
}
