# FEAT-004 — Benchmark

## Intent
Turn "trust me" into a number: measure, per claim type, how often a finding is really stale, publish it, and let that number set the evidence strength (ADR-003).

## REQs
| ID | Requirement | COMP |
| --- | --- | --- |
| REQ-019 | The benchmark set is a manifest of at least 20 public repos with agent docs, each pinned to a full commit SHA. Clones are never committed | COMP-03 |
| REQ-020 | A labels file holds one label per finding (stale, not-stale or unsure), keyed by repo, file, claim type and claim text. Only a human writes labels | COMP-03 |
| REQ-021 | `pnpm bench` checks the benchmark set and prints, per claim type: findings, labelled stale, precision and unlabelled count. Any unlabelled finding marks the result incomplete | COMP-03 |
| REQ-022 | Each claim type's evidence strength in the engine must match the precision bar for the latest result. A claim type with fewer than 30 labelled findings can be likely at most | COMP-03 |
| REQ-023 | Results are written to a generated `docs/BENCHMARK.md`: date, engine version, repo list and per claim type numbers | COMP-03 |
| REQ-024 | A seeding script applies known breaks to a fixture repo and reports the catch rate per claim type | COMP-03 |

## Acceptance
- REQ-019.a: The manifest validates: every entry has a repo URL and a 40-character SHA
- REQ-020.a: A label whose finding no longer appears is reported as orphaned and is not counted
- REQ-021.a: A fixture set with 4 path findings, 3 labelled stale and 1 not-stale, gives precision 75%
- REQ-021.b: One unlabelled finding marks the result incomplete and gives a non-zero exit code
- REQ-022.a: A claim type at 90% precision that is set to proven fails the check
- REQ-022.b: A claim type with 10 labelled findings at 100% precision that is set to proven fails the check
- REQ-023.a: Regenerating `docs/BENCHMARK.md` from the same result gives no diff
- REQ-024.a: With 5 seeded breaks of which 4 are caught, the catch rate is 80%

## Edge cases
- EC-20: A benchmark repo that is deleted or unreachable is left out and named; the result is marked partial
- EC-21: Labels of unsure are left out of precision, counted and shown
- EC-22: When an engine change moves a finding to another line, its label still matches

## Issues
- ISS-004 (closed, REQ-022): REQ-022 tests check a hand-passed strength setting and never the strengths the engine uses; tie them to an exported table in packages/engine/src/strength.ts, and cover likely below 80% failing

## Paths
- packages/bench/package.json (planned)
- packages/bench/src/bench.ts (planned)
- packages/bench/src/seed.ts (planned)
- packages/bench/repos.json (planned)
- packages/bench/labels.json (planned)
- packages/engine/src/strength.ts (planned)
- packages/engine/src/check/path.ts
- packages/engine/src/check/link.ts
- packages/engine/src/check/command.ts
- packages/engine/src/check/dependency.ts
- packages/engine/src/check/env-var.ts
- packages/engine/src/check/package-manager.ts
- packages/engine/src/index.ts
- docs/BENCHMARK.md (planned)
- tests/acceptance/feat-004.test.ts (planned)

## Open questions
- Which 20 public repos form the benchmark set. A list is proposed at the brief for this feature.
