# FEAT-002 — Core claim checks

## Intent
Check the six claim types that most often send an agent the wrong way, and give every finding enough detail to act on.

## REQs
| ID | Requirement | COMP |
| --- | --- | --- |
| REQ-006 | Claim type path: inline code or an import that contains `/` or ends in a known file extension is a stale claim when no such file or directory exists in the repo source. Evidence strength: proven | COMP-01 |
| REQ-007 | Claim type link: a relative markdown link or image is a stale claim when its target file is missing or its `#anchor` matches no heading in the target. Evidence strength: proven | COMP-01 |
| REQ-008 | Claim type command: a shell-block line or inline code of the form npm, pnpm, yarn or bun, with optional `run`, plus a script name, or `make` plus a target, is a stale claim when the script is not in the `package.json` it resolves to (the nearest one above the doc, or the `--filter` or `-C` target) or the target is not in the Makefile. Evidence strength: proven | COMP-01 |
| REQ-009 | Claim type dependency: inline code that is a scoped package name (`@scope/name`) is a stale claim when the name is in no `package.json` in the repo source. Evidence strength: proven | COMP-01 |
| REQ-010 | Claim type env var: inline code or shell text matching upper snake case with at least one underscore is a stale claim when the name is in no `.env.example`-family file and nowhere in source files. Evidence strength: likely | COMP-01 |
| REQ-011 | Claim type package manager: a command line that starts with npm, yarn, pnpm or bun is a stale claim when the repo source has exactly one lockfile and it belongs to a different manager. Evidence strength: proven | COMP-01 |
| REQ-012 | Every finding carries file, line, claim type, claim text, evidence strength and a one-line reason, plus a suggestion when a single closest match exists (the same file name elsewhere, or a script one edit away) | COMP-01 |

## Acceptance
- REQ-006.a: `src/auth.ts` in inline code with no such file gives one proven path finding; with the file present it gives none
- REQ-006.b: Inline code `strict`, `main` and `true` are not claims
- REQ-007.a: A link to `docs/a.md#install` where `a.md` has no "Install" heading gives a proven link finding naming the anchor
- REQ-008.a: `pnpm test:e2e` with no such script gives a proven command finding; `pnpm --filter engine test` resolves against the engine package
- REQ-008.b: `pnpm install`, `pnpm add x` and `npm ci` never give a command finding
- REQ-009.a: `@clerk/nextjs` in no manifest gives a proven dependency finding
- REQ-010.a: `CLERK_SECRET_KEY` absent from `.env.example` and source gives a likely env var finding; present in either gives none
- REQ-011.a: `npm install` in a repo source whose only lockfile is `pnpm-lock.yaml` gives a proven package manager finding with the suggestion `pnpm install`
- REQ-012.a: `src/auht.ts` when `src/auth.ts` exists gives a finding whose suggestion is `src/auth.ts`

## Edge cases
- EC-9: A path with placeholders or globs (`src/<name>.ts`, `apps/*/package.json`, `{id}`) is not checked
- EC-10: A path that matches a gitignore rule (`.env`, `dist/`, `node_modules/x`) is not checked
- EC-11: A line that says to create the thing (`touch`, `mkdir`, or inline code after "create") is not checked
- EC-12: A path is tried relative to the doc's folder and relative to the repo root; it is stale only if both fail
- EC-13: Heading anchors with punctuation, duplicates (`#setup-1`) or non-Latin text are matched with GitHub's heading-slug rules
- EC-14: With no `package.json` anywhere, or with two lockfiles, command and package manager claims are skips with a reason
- EC-15: A Windows-style backslash path is treated as the same path

## Issues

## Paths
- packages/engine/src/check/path.ts (planned)
- packages/engine/src/check/link.ts (planned)
- packages/engine/src/check/command.ts (planned)
- packages/engine/src/check/dependency.ts (planned)
- packages/engine/src/check/env-var.ts (planned)
- packages/engine/src/check/package-manager.ts (planned)
- packages/engine/src/finding.ts (planned)
- packages/engine/src/discover.ts
- packages/engine/src/index.ts
- tests/acceptance/feat-002.test.ts (planned)

## Open questions
- none
