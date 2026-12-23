# FEAT-006 — Extended existence checks

## Intent
Cover the other things an agent doc points at: flags, config keys, symbols, agent wiring, CI and branches. These are harder to get right, so none is on until the benchmark has measured it.

## REQs
| ID | Requirement | COMP |
| --- | --- | --- |
| REQ-031 | A claim type with no benchmark result is off by default and can be turned on in `.unstale.yml`. Once measured, the precision bar sets it to proven, likely or off | COMP-01 |
| REQ-032 | Claim type CLI flag: a command whose first word is a `bin` name from a `package.json` in the repo source, with a `--flag`, is a stale claim when that flag text appears nowhere in that package's source | COMP-01 |
| REQ-033 | Claim type config key: inline code with a dotted key, on a line that also names an existing JSON, YAML or TOML file, is a stale claim when the key path is not in that file | COMP-01 |
| REQ-034 | Claim type qualified symbol: inline code `path/file.ext:name` or `path/file.ext#name` is a stale claim when the file exists but defines no such function, class, const or type | COMP-01 |
| REQ-035 | Claim type agent wiring: inline code that is exactly `/name`, or a `mcp__server__tool` token, is a stale claim when no skill or command of that name is under `.claude/`, or no such server is in `.mcp.json` | COMP-01 |
| REQ-036 | Claim type CI backing: a command claim on a line that also has `CI`, `pre-commit` or `hook` in inline code, or a link to a workflow file, is a stale claim when the command is in no workflow, husky, lefthook or pre-commit file | COMP-01 |
| REQ-037 | Claim type default branch: a branch name inside a `git` command is a stale claim when no local or remote branch has that name | COMP-01 |

## Acceptance
- REQ-031.a: An unmeasured claim type gives no finding by default and gives one once turned on in `.unstale.yml`
- REQ-032.a: With a repo bin `mytool` and a doc that says `mytool sync --force`, no `--force` in source gives a CLI flag finding; present gives none
- REQ-033.a: A line that names `tsconfig.json` and `compilerOptions.strictest`, with the key absent, gives a config key finding
- REQ-034.a: `src/auth.ts:verifyToken` where the file lacks it gives a qualified symbol finding; with the file missing there is one path finding and no second finding
- REQ-035.a: `/deploy` with no such skill or command gives an agent wiring finding; `/help` and `/api/users` are not claims
- REQ-035.b: `mcp__github__create_issue` with no `github` server in `.mcp.json` gives an agent wiring finding
- REQ-036.a: A line that links `ci.yml` and has `pnpm check:docs`, where that text is in no workflow, gives a CI backing finding
- REQ-037.a: `git checkout master` in a repo source with only `main` gives a default branch finding with the suggestion `main`

## Edge cases
- EC-27: A flag of an outside tool (`git --no-verify`, `pnpm --filter`) is not checked
- EC-28: A symbol re-exported through an index file counts as present
- EC-29: For a file in a language with no parser (Go, Rust), qualified symbol claims are skips with a reason
- EC-30: In a shallow clone or with no remote, default branch claims are skips
- EC-34: Built-in or user-level slash commands (`/compact`, `/clear`) are left out by a built-in list; any other unresolved one is likely at most

## Issues

## Paths
- packages/engine/src/check/cli-flag.ts (planned)
- packages/engine/src/check/config-key.ts (planned)
- packages/engine/src/check/qualified-symbol.ts (planned)
- packages/engine/src/check/agent-wiring.ts (planned)
- packages/engine/src/check/ci-backing.ts (planned)
- packages/engine/src/check/default-branch.ts (planned)
- packages/engine/src/symbols.ts (planned)
- tests/acceptance/feat-006.test.ts (planned)
- packages/engine/src/index.ts
- packages/engine/src/index.test.ts
- packages/engine/src/extract.ts
- packages/engine/src/extract.test.ts
- packages/engine/src/discover.ts
- packages/engine/src/strength.ts
- packages/engine/src/finding.ts
- packages/engine/src/repo-source.ts
- apps/cli/src/check.ts
- apps/cli/src/config.ts
- apps/cli/src/disk-source.ts
- apps/cli/src/print.ts

## Open questions
- none
