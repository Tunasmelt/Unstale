# FEAT-001 — Agent doc discovery and claim extraction

## Intent
Know exactly which files an agent will read and pull every claim out of them, with its file and line, without silently losing any. This defines the whole scope of a check (ADR-001). It also repairs the defects found in the first extraction code: slow input handling, claims lost in table cells and deep nesting, wrong lines for reference links, and loose shell and import rules.

## REQs
| ID | Requirement | COMP |
| --- | --- | --- |
| REQ-001 | Unstale finds every entry doc in the repo source, in any letter case, at any depth unless the entry doc name carries a path, leaving out gitignored paths | COMP-01 |
| REQ-002 | The agent doc set is the entry docs plus every markdown file reachable from them through relative links or `@path` imports, followed transitively | COMP-01 |
| REQ-003 | From each agent doc Unstale extracts claims from four places: inline code, links and images, `@path` imports, and command lines in shell code blocks. Each claim records file, line, where it came from and its text | COMP-01 |
| REQ-004 | Nothing is dropped silently: any agent doc, or part of one, that could not be processed appears in the report as a skip with a reason | COMP-01 |
| REQ-005 | Extraction time grows in proportion to file size; a file over 1 MB is a skip | COMP-01 |

## Acceptance
- REQ-001.a: A repo source with `README.md`, `apps/web/CLAUDE.md`, `.cursor/rules/style.mdc`, `.github/copilot-instructions.md` and a gitignored `node_modules/x/README.md` yields exactly the first four as entry docs
- REQ-002.a: `CLAUDE.md` links to `docs/A.md`, which links to `docs/B.md`; `docs/C.md` is linked from nowhere; the agent doc set is `CLAUDE.md`, `docs/A.md`, `docs/B.md`
- REQ-002.b: Two agent docs that link to each other are each included once and the check finishes
- REQ-002.c: `CLAUDE.md` imports `@docs/rules.md`, which imports `@./style.md`; the agent doc set is `CLAUDE.md`, `docs/rules.md`, `docs/style.md`
- REQ-003.a: A doc with one inline code span, one link, one import and one shell command yields four claims with correct lines
- REQ-003.b: Inline code and links inside a table cell are extracted with the row's line
- REQ-003.c: In a shell block where some lines start with `$ `, only those lines are commands; a line ending in a backslash joins the next; a heredoc body is not a command
- REQ-003.d: A reference-style link reports the line of its definition, where the path text is
- REQ-004.a: Content nested deeper than the parser limit produces a skip naming the file and line
- REQ-005.a: A 1 MB file of adversarial input (long runs of punctuation after `@`) extracts in under 2 seconds
- REQ-005.b: A file of 1 MB plus 1 byte is a skip with reason "too large"

## Edge cases
- EC-1: CRLF line endings give the same lines as the LF version
- EC-2: A link to a non-markdown file (`./logo.png`, `./src/a.ts`) becomes a claim and is not followed
- EC-3: A link pointing outside the repo root (`../../x.md`) is recorded as a claim and its target is never read
- EC-4: YAML frontmatter at the top of a doc is not extracted
- EC-5: A code block tagged `bash`, `sh`, `shell`, `zsh`, `console` or `shell-session`, in any letter case, is treated as shell
- EC-6: `@types/node`, `@scope/pkg` and an email address are not imports; an import is `@` plus a path that contains `/` and ends in a file extension, or that starts with `./`, `../` or `~/`
- EC-7: Remote links (`https:`, `mailto:`, `//host`) are not claims
- EC-8: An empty file, or a file with no claims, gives zero claims and no error

## Issues
- ISS-001 (open, REQ-004): table cells past the header's column count are dropped by the parser with no skip
- ISS-002 (open): CI runs only per-package tests, so `tests/unit` and `tests/acceptance` never run there

## Paths
- packages/engine/src/extract.ts
- packages/engine/src/extract.test.ts
- packages/engine/src/index.ts
- packages/engine/src/discover.ts (planned)
- packages/engine/src/repo-source.ts (planned)
- tests/acceptance/feat-001.test.ts (planned)

## Open questions
- none
