# Architecture

Stack: see SPEC.md Tech stack.

| ID | Component | Allowed imports |
| --- | --- | --- |
| COMP-01 | engine (`packages/engine`) | `markdown-it`, `web-tree-sitter`, `zod`. No Node built-ins, no other component |
| COMP-02 | cli (`apps/cli`) | COMP-01, `commander`, `diff`, `zod`, Node built-ins. Starts no process except `git` |
| COMP-03 | bench (`packages/bench`) | COMP-01, `zod`, Node built-ins. Starts no process except `git` |
| COMP-04 | web (`apps/web`) | COMP-01, `react`, `react-dom`, `zod`. Browser APIs only |
| COMP-05 | server (`apps/server`) | COMP-01, `hono`, `drizzle-orm`, `pg-boss`, `octokit`, `zod`, Node built-ins. Starts no process except `git` |

## How the parts fit

The engine takes a repo source (an interface that lists files, reads a file and, where available, answers git questions) and returns a report. Each surface supplies its own repo source:

| Surface | Component | Repo source |
| --- | --- | --- |
| CLI | COMP-02 | disk |
| URL check | COMP-04 | GitHub URL (file list from the GitHub API, file contents from `raw.githubusercontent.com`) |
| folder check | COMP-04 | dropped folder |
| PR check | COMP-05 | PR checkout |
| dashboard | COMP-04 reading COMP-05 | none; shows stored reports |

Rules that hold everywhere: no component runs repo code (ADR-007); the only write path to a repo is CLI `fix` (ADR-006); a claim type's evidence strength comes from the benchmark (ADR-003).
