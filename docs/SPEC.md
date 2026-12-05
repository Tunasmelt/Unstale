# Unstale — spec

## Intent
Unstale is for a solo developer whose repo is mostly written by coding agents. It finds stale claims in the repo's agent docs before an agent reads them, so the agent does not work from a doc line the repo no longer supports. It publishes measured precision per claim type, labels every finding with an evidence strength, and offers safe single-line fixes. It never runs repo code.

## Tech stack
Fixed; changes go through an ADR in DECISIONS.md.

| Part | Choice |
| --- | --- |
| Language and tooling | TypeScript strict, Node >= 20 (server Node 22), pnpm workspaces, Zod at every boundary |
| Tests | Vitest; Playwright as a library driven from Vitest for the web surfaces |
| `packages/engine` | Pure TypeScript with no Node-only APIs, runs in Node and the browser; markdown-it 15.0.3 pinned; `web-tree-sitter` for TS, JS and Python |
| `packages/bench` | Node scripts over the engine; may clone public repos |
| `apps/cli` | npm package `unstale`; `commander`, `diff`; starts no process except `git` |
| `apps/web` | Vite + React, static build, hosted on Vercel |
| `apps/server` | One Hono service on Render (Docker with git); Neon Postgres with Drizzle; pg-boss queue; GitHub App with Octokit; GitHub sign-in through the App |
| Not used in v1 | Any LLM, Convex, Clerk, Next.js, MCP server |

## Terminology
One meaning per term. Code, tests, tickets and docs use these words and no synonyms. `harness analyze` fails if this table is empty.

| Term | Meaning | Not to be confused with |
| --- | --- | --- |
| claim | A checkable statement in a doc, taken from inline code, a link or a code block | prose (never parsed) |
| stale claim | A claim the repo no longer supports | drift |
| agent doc | An entry doc, or any markdown file an entry doc reaches through relative links or `@path` imports | general docs |
| entry doc | A file an agent loads by name: `AGENTS.md`, `AGENTS.override.md`, `CLAUDE.md`, `README.md`, `GEMINI.md`, `.cursorrules`, `.cursor/rules/**/*.mdc`, `.windsurfrules`, `.clinerules`, `.github/copilot-instructions.md`, `.claude/agents/**/*.md`, `.claude/skills/**/SKILL.md` | agent doc (the wider set) |
| twin docs | Entry docs in one folder written for different agents | duplicates |
| nested doc | An entry doc below the repo root | twin docs |
| claim type | One kind of claim with its own check | rule |
| claim group | A family of claim types: existence, value, consistency, coverage | claim type |
| finding | One stale claim reported with file, line, claim type, claim text, evidence strength and reason | gap |
| new finding | A finding at the PR head that is absent at the base | existing finding (present at both) |
| gap | A repo item that no agent doc mentions | finding (a gap has no stale line) |
| evidence strength | How sure a finding is: proven or likely, set by benchmark precision | Verified / Judgement (v1 words) |
| precision bar | The thresholds that set evidence strength: at least 95% proven, 80 to 95% likely, below 80% or unmeasured off | precision |
| benchmark | The pinned repo set plus its labels | eval set |
| label | A human's mark on one finding: stale, not-stale or unsure | finding |
| precision | Share of labelled findings that are really stale | false-positive rate (that is 100 minus precision) |
| catch rate | Share of seeded breaks the engine finds | recall |
| suggestion | The replacement text a finding proposes | fix (the CLI command) |
| hunk | One before/after line change shown for approval | patch |
| skip | A claim or file left unchecked, with a reason | partial report |
| report | The result of one check | run |
| partial report | A report where part of the repo source could not be read | skip |
| repo source | Where the repo is read from: disk, dropped folder, GitHub URL, PR checkout | adapter |
| surface | A way to use Unstale: CLI, URL check, folder check, PR check, dashboard | component |
| App installation | One account or org that installed the GitHub App | install of the CLI |
| dashboard session | A signed-in browser session lasting 8 hours | agent session |

Claim types in v1 (18), by claim group:

| Claim group | Claim types |
| --- | --- |
| existence | path, link, command, dependency, env var, CLI flag, config key, qualified symbol, agent wiring, CI backing, default branch |
| value | package manager, tool version, code-block import, replaced tool |
| consistency | twin mismatch, nested conflict |
| coverage | gap |

## Features
- FEAT-001 Agent doc discovery and claim extraction (see docs/features/FEAT-001.md)
- FEAT-002 Core claim checks (see docs/features/FEAT-002.md)
- FEAT-003 CLI check (see docs/features/FEAT-003.md)
- FEAT-004 Benchmark (see docs/features/FEAT-004.md)
- FEAT-005 CLI fix (see docs/features/FEAT-005.md)
- FEAT-006 Extended existence checks (see docs/features/FEAT-006.md)
- FEAT-007 Value checks (see docs/features/FEAT-007.md)
- FEAT-008 Consistency and coverage (see docs/features/FEAT-008.md)
- FEAT-009 Landing and URL check (see docs/features/FEAT-009.md)
- FEAT-010 Folder check (see docs/features/FEAT-010.md)
- FEAT-011 PR check (see docs/features/FEAT-011.md)
- FEAT-012 Sign-in and dashboard (see docs/features/FEAT-012.md)

## Non-goals
- LLM or meaning checks; reading prose for claims.
- Running commands or code taken from docs.
- Writing-quality checks on docs.
- `count` and `route` claim types.
- Markdown that no entry doc reaches.
- Writing or generating agent docs; only single-line suggestions.
- GitLab and Bitbucket; private repos in the URL check.
- Symbols outside TS, JS and Python; commands outside npm, pnpm, yarn, bun and make.
- PowerShell and cmd code blocks as shell.
- `watch`, an MCP server, an editor extension, a pre-commit package, agent hooks.
- CLI sign-in; sending local reports to the dashboard.
- The GitHub App writing to a repo; `fix` in the browser.
- Teams, roles, billing, analytics.

## Open questions
- OQ-1: Can a suggestion comment sit on a line outside the PR diff? Tested for one day at the start of FEAT-011.
- OQ-2: npm name `unstale` was unclaimed on 2026-12-05 and is not reserved. Owner reserves it before the CLI is published; fallback is a scoped name.
- OQ-3: Domain for the site. Decide before FEAT-009.
- OQ-4: Which 20 repos form the benchmark. Proposed at the FEAT-004 brief.
- OQ-5: Render instance type. A sleeping instance would miss GitHub's 10-second webhook window. Confirm price and sleep rules at the FEAT-011 brief.

The v1 doc set (other IDs, other scope) is kept unchanged in `docs/archive/v1/`. IDs here restart at REQ-001, ADR-001 and COMP-01.
