# FEAT-008 — Consistency and coverage

## Intent
Agent docs should agree with each other, and should mention the things an agent needs. Report conflicts between twin docs and nested docs, and list gaps without treating them as stale claims.

## REQs
| ID | Requirement | COMP |
| --- | --- | --- |
| REQ-041 | Claim type twin mismatch: two twin docs that give conflicting values for the same key (package manager, tool version, or the same script run differently) give one finding naming both lines. Evidence strength: always likely | COMP-01 |
| REQ-042 | Claim type nested conflict: a nested doc that conflicts with the root entry doc on package manager or tool version gives a finding on the nested doc. Evidence strength: always likely | COMP-01 |
| REQ-043 | Gaps are package scripts, `.env.example` names, own-CLI flags and MCP servers that no agent doc mentions. The report shows a gap count and `--gaps` lists them. Gaps never change the exit code | COMP-01 |

## Acceptance
- REQ-041.a: `AGENTS.md` says `pnpm test` and `CLAUDE.md` in the same folder says `npm test`; there is one twin mismatch finding naming both lines
- REQ-041.b: A `CLAUDE.md` that only imports `@AGENTS.md` gives no twin mismatch finding
- REQ-042.a: A nested doc with `nvm use 18` and a root entry doc with `nvm use 22` give a nested conflict finding on the nested doc
- REQ-043.a: A script `db:migrate` in no agent doc is one gap; `postinstall` is none
- REQ-043.b: A repo source with gaps and no findings exits 0 under `--fail`

## Edge cases
- EC-32: When one twin doc has a claim the other lacks, that is not a twin mismatch; only conflicting values count
- EC-33: A script that exists in several workspace packages is not a gap if any agent doc mentions it

## Issues

## Paths
- packages/engine/src/check/twin-mismatch.ts (planned)
- packages/engine/src/check/nested-conflict.ts (planned)
- packages/engine/src/gap.ts (planned)
- tests/acceptance/feat-008.test.ts (planned)

## Open questions
- none
