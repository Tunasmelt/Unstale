# FEAT-009 — Landing and URL check

## Intent
Let anyone see what Unstale does and try it on a public GitHub repo in the browser, with nothing to install and no backend (ADR-004).

## REQs
| ID | Requirement | COMP |
| --- | --- | --- |
| REQ-044 | The landing page states what Unstale does, shows the install command, links the docs, and shows the precision table from the same data as `docs/BENCHMARK.md` | COMP-04 |
| REQ-045 | Docs pages: one per claim type (what counts, when stale, an example), a CLI reference and a config reference. A claim type in the engine with no page fails the build | COMP-04 |
| REQ-046 | URL check: a GitHub repo address, with an optional branch, runs the engine in the browser and shows a report. Requests go only to GitHub | COMP-04 |
| REQ-047 | The URL check reads at most 300 files and 5 MB. Claim types that need more are skips with a reason. On a rate limit it says when the limit resets | COMP-04 |
| REQ-048 | Report view: grouped by agent doc, filtered by claim type and evidence strength, each finding linked to its line on GitHub, with skips and the gap count shown. Doc text is shown as text, never as HTML | COMP-04 |
| REQ-049 | For the same commit, the URL check gives the same findings as CLI `check`, apart from claim types that are skips | COMP-04 |
| REQ-050 | `/check/<owner>/<repo>` opens and runs directly, so a report can be shared as a link | COMP-04 |

## Acceptance
- REQ-044.a: The precision numbers on the landing page equal those in `docs/BENCHMARK.md`
- REQ-044.b: A first-time visitor can tell what it does and how to install it within the first screen [review]
- REQ-045.a: Adding a claim type with no docs page fails the docs build
- REQ-046.a: Against a recorded GitHub response for a fixture repo, the page shows that repo's three known findings
- REQ-046.b: During a URL check every request goes to `api.github.com` or `raw.githubusercontent.com`
- REQ-047.a: A fixture repo over the limit shows env var as a skip with the reason and still shows path findings
- REQ-047.b: A rate-limit response shows the reset time and no report
- REQ-048.a: A claim containing a script tag and an image tag is shown as plain text
- REQ-049.a: For one fixture repo, the CLI JSON findings equal the URL check findings, apart from claim types that are skips
- REQ-050.a: Opening `/check/owner/repo` starts the URL check with no click

## Edge cases
- EC-36: A repo that is private or does not exist shows "Not found or private. Use the folder check or the CLI."
- EC-37: An address that is not GitHub shows that only GitHub is supported
- EC-38: When GitHub cuts the file list short on a huge repo, the result is a partial report
- EC-39: A branch in the address that does not exist is named and no report is shown

## Issues

## Paths
- apps/web/package.json
- apps/web/src/index.ts
- apps/web/src/landing.tsx (planned)
- apps/web/src/docs-pages.tsx (planned)
- apps/web/src/url-check.tsx (planned)
- apps/web/src/github-source.ts (planned)
- apps/web/src/report-view.tsx (planned)
- tests/acceptance/feat-009.test.ts (planned)

## Open questions
- Domain for the site. Decided before this feature starts.
