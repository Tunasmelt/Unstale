# Decisions

Append-only. Supersede, never edit.

These ADRs belong to the 2026-12 rework. The v1 ADRs (001 to 018, other scope) are in `docs/archive/v1/DECISIONS.md` and no longer apply.

## ADR-001 — Only agent docs are checked
- Context: Every comparable tool scans all markdown, which is noisy. The harm we target is an agent acting on a stale claim.
- Decision: Check entry docs and the markdown they reach through relative links and `@path` imports. Nothing else.
- Alternatives: Check every markdown file; let the user list files by hand.
- Consequences: General docs are not covered. Discovery (FEAT-001) must be right, since it defines the whole scope.

## ADR-002 — Checks are deterministic; no LLM in v1
- Context: An LLM check cannot be labelled proven and adds keys, cost and a prompt-injection surface.
- Decision: Every claim type is a deterministic check. Prose is never parsed for claims.
- Alternatives: LLM meaning checks with the user's key (the v1 design).
- Consequences: Meaning-level stale claims are missed. No key handling anywhere.

## ADR-003 — Evidence strength comes from benchmark precision
- Context: No comparable tool publishes how often it is wrong.
- Decision: A claim type is proven at 95% precision or more with at least 30 labelled findings, likely from 80 to 95%, and off below 80% or while unmeasured.
- Alternatives: Assign strength by design judgement.
- Consequences: New claim types ship off until labelled. The owner labels findings by hand.

## ADR-004 — The engine is pure TypeScript for Node and the browser
- Context: The URL check and folder check run with no backend.
- Decision: `packages/engine` uses no Node-only API. Symbols are read with `web-tree-sitter`, replacing `@ast-grep/napi`.
- Alternatives: Native parser plus a server-side check for the web.
- Consequences: Slower parsing; WASM grammars to load. Every surface gives the same findings.

## ADR-005 — One server on Render, Neon Postgres, pg-boss
- Context: Only the PR check and dashboard need a backend. The owner can run Render and Neon.
- Decision: One Hono service handles the API, webhooks and jobs. Postgres on Neon with Drizzle. Queue is pg-boss in the same database.
- Alternatives: Convex plus Clerk plus a separate worker (the v1 design).
- Consequences: Sign-in, sessions and the queue are our code. One deploy unit, one database.

## ADR-006 — The only write path is CLI `fix`, one approved hunk at a time
- Context: A wrong automatic edit to an agent doc is worse than a stale claim.
- Decision: Only `unstale fix` writes, per approved hunk, inside the repo root, to agent docs, and never to a doc that changed since it was read. The GitHub App never pushes. The browser never writes.
- Alternatives: Auto-fix commits from the App; fix in the browser.
- Consequences: Fixing a PR finding takes a click on a suggestion comment or a local `fix`.

## ADR-007 — No surface ever runs repo code
- Context: Repos checked by URL, folder or PR are untrusted.
- Decision: No install, build, script or git hook runs. The CLI, bench and server start no process except `git`, with hooks, submodules and LFS off on the server.
- Alternatives: Run commands from docs to prove they work.
- Consequences: Checks that need a build are out of scope.

## ADR-008 — GitHub sign-in with an 8-hour dashboard session and no stored GitHub token
- Context: The dashboard needs to know which App installations a person can see.
- Decision: Sign in through the GitHub App. Read the accessible App installations once, store that list with the dashboard session, discard the GitHub token. The session ends after 8 hours.
- Alternatives: Clerk; a long session with a stored, encrypted token.
- Consequences: Lost access can linger for up to 8 hours. Signing in again is needed each working day.

## ADR-009 — The PR check result depends on new findings only, with config from the base branch
- Context: A repo may hold old stale claims; a PR should answer for what it changed. A PR must not be able to switch off its own check.
- Decision: The engine runs on head and base. Only a new finding can change the result. `fail` is read from `.unstale.yml` on the base branch.
- Alternatives: Check head only and report everything; read config from the head.
- Consequences: Two checks per job. Old stale claims never fail a PR.
