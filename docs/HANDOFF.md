---
doc: HANDOFF
last_verified_commit: none
updated: 2026-12-05
---
# HANDOFF

## Now
- P0 / GATE-0 open: CI green at `91c2532`; publishing/account evidence incomplete.
- P1 M1.1 extraction implemented; GATE-1 open. Brief: `docs/briefs/2026-10-28-engine-extraction.md` (approved-B).
- PR 1 merged to `main` at `130b0e3` (2026-11-01), CI green. Branch `fix/ci-audit-ext` (2026-12-05, not pushed): `cross-spawn` override clears the high/critical audit findings; EXT-01–10 re-verified against live docs.

## State
| Item | Grade | Evidence |
|---|---|---|
| M0.1 workspace + M0.2 CI | run-checked | CI 40588769349 incl. gitleaks at `91c2532`; local lint/types/tests/audit/docs pass |
| M0.3 accounts | partial | Convex/Clerk/Vercel connected per owner; npm/GitHub App/Render/domain confirmation pending (SETUP) |
| GATE-0 review | FAIL / open | `docs/reviews/GATE-0-2026-10-28.md`; local gitleaks absent, SEC-100 unknown; five docs stamped 2026-10-29 (basis: check:docs PASS, owner-approved) |
| Harness corrections | run-checked | doctor + 42/42 self-tests; PowerShell env read, implicit push, startup drift, CRLF stamp; CI checks added |
| Codex entry point | instruction-based | AGENTS.md loads shared rules; executable hooks remain Claude-only |
| M1.1 extraction | run-checked | 17 engine tests; markdown-it 15.0.3; candidate source/text/file/line and UTF-8 cap; no verification |
| M1.2–M1.5 / P2–P6 | not started | no verifiers/adapters/config/fixtures or application integrations |

## Next action
1. Continue P1 M1.2 (RepoIndex + classification/verification) through a scoped brief. Web initialisation remains P4.
2. Owner confirms outstanding SETUP items; scan final changes with gitleaks and rerun GATE-0.

## Blockers / open questions
- No blocker for offline engine work. Hard per-file execution deadline remains a GATE-1 security gap.
- PRODUCT OQ-1 (org access), OQ-2 (model IDs), OQ-3 (worker spend), OQ-4 (device grant) remain open.
- EXT-01–10 re-verified 2026-12-05; next due 2027-01-04. EXT-07: default protocol revision of MCP SDK 1.32.x not confirmed from live docs (M6.3).
- Known erratum: ADR-012 says THR-015…020; actual THR-015…022 (ADR append-only, left as is).
- Decided: retention ADR-017; worker on Render ADR-018. Last gate passed: none.

## Tried and failed (don't repeat)
- none

<!-- auto:start (hook-written from git + transcript; do not edit) -->
## Auto · 2026-12-05 18:08
- Branch: `fix/ci-audit-ext`
- Commits this session: 130b0e3 Merge pull request #1 from Tunasmelt/fix/harness-progress
- Uncommitted: docs/API.md, docs/CHANGELOG.md, package.json, pnpm-lock.yaml
- Last test: `cd "C:/Users/user/Desktop/Projects/Unstale" && pnpm -r test 2>&1 | grep -E 'Tests |Failed|ERR' ; ech` → ok (exit 0)
- Failed commands this session: 1
<!-- auto:end -->
