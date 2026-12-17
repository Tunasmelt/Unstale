import { runCheck, UsageError } from './check.js'
import { ConfigError } from './config.js'
import { printJson, printText } from './print.js'

export { REPORT_VERSION, reportSchema } from './print.js'

export interface RunResult {
  exitCode: number
  stdout: string
  stderr: string
}

const USAGE = 'usage: unstale check [dir] [--json] [--fail]\n'

/** Run the cli: argv is what follows the program name. Exit 0 by default, 1 with --fail and a proven finding, 2 on error. */
export async function run(argv: string[], options: { cwd: string }): Promise<RunResult> {
  const [command, ...rest] = argv
  if (command !== 'check') return { exitCode: 2, stdout: '', stderr: USAGE }
  let fail = false
  let json = false
  const dirs: string[] = []
  for (const arg of rest) {
    if (arg === '--fail') fail = true
    else if (arg === '--json') json = true
    else if (arg.startsWith('-')) return { exitCode: 2, stdout: '', stderr: `unknown option ${arg}\n${USAGE}` }
    else dirs.push(arg)
  }
  if (dirs.length > 1) return { exitCode: 2, stdout: '', stderr: USAGE }
  try {
    const result = await runCheck(options.cwd, dirs[0])
    const failed = fail && result.findings.some((f) => f.evidenceStrength === 'proven')
    return { exitCode: failed ? 1 : 0, stdout: json ? printJson(result) : printText(result), stderr: '' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { exitCode: 2, stdout: '', stderr: `${error instanceof UsageError || error instanceof ConfigError ? '' : 'internal error: '}${message}\n` }
  }
}
