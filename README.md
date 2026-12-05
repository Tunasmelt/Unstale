# Unstale

**Agent docs that stay true.** Unstale finds stale claims in the docs your coding agent reads (`AGENTS.md`, `CLAUDE.md`, `README.md` and the files they link to) before the agent acts on them.

> **Status: pre-alpha.** Only claim extraction exists. There is no CLI release, site or GitHub App yet. Plan: [docs/PHASES.md](docs/PHASES.md).

## Why

Coding agents change code faster than anyone updates the docs. A doc that names a moved file, a deleted script or the wrong package manager sends the next agent run down the wrong path.

## How it works

1. Unstale finds the entry docs an agent loads by name, plus every markdown file they reach through links and imports.
2. It pulls claims out of inline code, links and code blocks. Prose is never parsed.
3. It checks each claim against the repo. A claim the repo no longer supports is a finding.

| Claim group | Claim types |
|---|---|
| existence | path, link, command, dependency, env var, CLI flag, config key, qualified symbol, agent wiring, CI backing, default branch |
| value | package manager, tool version, code-block import, replaced tool |
| consistency | twin mismatch, nested conflict |
| coverage | gap |

## What makes it different

- **Measured trust.** Each claim type's precision is measured on a fixed benchmark of public repos and published. A finding is *proven* (precision 95% or more) or *likely* (80 to 95%). Unmeasured claim types are off.
- **Safe fixes.** `unstale fix` shows each change as one line before and after, and writes only what you approve.
- **No LLM, no repo code.** Every check is deterministic. Unstale never installs, builds or runs anything from the repo.

## Surfaces (planned)

| Surface | What it does | Phase |
|---|---|---|
| CLI | `unstale check` and `unstale fix` on your working tree. Offline, no account | 1, 2 |
| URL check | Check a public GitHub repo in the browser | 4 |
| Folder check | Check a local folder in the browser; nothing is uploaded | 4 |
| PR check | A GitHub App that reports the stale claims a PR caused | 5 |
| Dashboard | PR check reports for the repos you can access | 5 |

## Repository layout

| Path | Component |
|---|---|
| `packages/engine` | Discovery, claim extraction and checks; pure TypeScript for Node and the browser |
| `apps/cli` | The `unstale` CLI |
| `apps/web` | Landing, docs, URL check, folder check, dashboard |
| `apps/server` | API, webhooks and PR check jobs |
| `docs` | Spec, features, architecture, decisions, phases |
| `docs/archive/v1` | The earlier design, kept for reference |

## Development

Requires Node 20 or later and pnpm 10.

```bash
pnpm install
```

```bash
pnpm -r lint && pnpm -r typecheck
```

```bash
pnpm -r test
```

```bash
node .claude/harness/harness.mjs analyze
```

## Docs

| Doc | Contents |
|---|---|
| [SPEC](docs/SPEC.md) | Intent, stack, terminology, features, non-goals |
| [features](docs/features/FEAT-001.md) | One file per feature: requirements, acceptance, edge cases |
| [ARCHITECTURE](docs/ARCHITECTURE.md) | Components and allowed imports |
| [DECISIONS](docs/DECISIONS.md) | Decision records |
| [PHASES](docs/PHASES.md) | Features by phase |

Rules for agents working in this repo: [CLAUDE.md](CLAUDE.md).

## License

[MIT](LICENSE)
