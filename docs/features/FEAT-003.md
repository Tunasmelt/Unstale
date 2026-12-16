# FEAT-003 — CLI check

## Intent
Run a check on the working tree from a terminal, before an agent starts, with output a person and a script can both use.

## REQs
| ID | Requirement | COMP |
| --- | --- | --- |
| REQ-013 | `unstale check [dir]` finds the repo root, runs discovery, extraction and the claim checks, and prints a report grouped by agent doc, then a summary: counts per claim type and evidence strength, and every skip | COMP-02 |
| REQ-014 | `--json` prints the same report in a documented, versioned shape and nothing else | COMP-02 |
| REQ-015 | The exit code is 0 by default; with `--fail` it is 1 when any proven finding exists; it is 2 on a usage or internal error. Likely findings never change the exit code | COMP-02 |
| REQ-016 | `.unstale.yml` can ignore paths, turn claim types off and add entry docs. A comment `<!-- unstale-ignore -->` suppresses the next line and `<!-- unstale-ignore-file -->` the whole doc. Suppressed findings are counted in the summary | COMP-02 |
| REQ-017 | `check` never runs repo code, never uses the network and starts no process except `git` | COMP-02 |
| REQ-018 | Text taken from docs is printed with terminal control characters removed | COMP-02 |

## Acceptance
- REQ-013.a: A fixture repo with three known stale claims prints exactly those three findings, each as `file:line`, and a summary of 3
- REQ-014.a: `--json` output parses and validates against the published schema
- REQ-015.a: The same fixture exits 0 without `--fail` and 1 with it; a fixture with only likely findings exits 0 with `--fail`
- REQ-016.a: An ignore comment above a stale line removes it from the findings and adds 1 to the suppressed count
- REQ-017.a: A fixture repo whose `package.json` scripts and git hooks would write a marker file has no marker after `check`
- REQ-018.a: A doc with an escape sequence in inline code is printed without it

## Edge cases
- EC-16: A folder that is not a git repo is checked; gitignore rules are unavailable and the report says so once
- EC-17: With no entry docs the exit code is 0 and the output is "no agent docs found"
- EC-18: An invalid `.unstale.yml` gives exit code 2 naming the bad key
- EC-19: Run from a subfolder, `check` uses the repo root; `[dir]` narrows which agent docs are reported

## Issues
- ISS-003 (closed, REQ-017): acceptance test REQ-017.a expects the stale claim at `CLAUDE.md:5`, but its fixture puts `npm run check` (a script that exists) on line 5 and the stale `src/gone.ts` on line 7; the test should expect `CLAUDE.md:7`

## Paths
- apps/cli/src/index.ts
- apps/cli/package.json
- apps/cli/src/check.ts (planned)
- apps/cli/src/config.ts (planned)
- apps/cli/src/disk-source.ts (planned)
- apps/cli/src/print.ts (planned)
- tests/acceptance/feat-003.test.ts (planned)

## Open questions
- none
