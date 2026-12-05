# FEAT-011 — PR check

## Intent
Tell the author of a PR which stale claims that PR caused, on the PR itself, without ever running the repo's code or writing to the repo (ADR-006, ADR-007, ADR-009).

## REQs
| ID | Requirement | COMP |
| --- | --- | --- |
| REQ-056 | Webhook: a bad signature gets 401 and queues nothing. A valid PR event queues one job and is answered within 10 seconds. A repeated delivery ID is ignored | COMP-05 |
| REQ-057 | Job: fetches head and base with the App installation token; git hooks, submodules and LFS are off; no repo code runs. Limits are 120 seconds and 500 MB. The temp folder is deleted on every exit path | COMP-05 |
| REQ-058 | A check run named "Unstale" on the head commit carries a summary with counts per claim type and evidence strength, skips and the gap count, and notes on stale lines, new findings first, at most 200 | COMP-05 |
| REQ-059 | The result is `success` with no new finding and `neutral` with any. It is `failure` only when `.unstale.yml` on the base branch sets `fail: true` and a new finding that is proven exists | COMP-05 |
| REQ-060 | A new finding that is proven and has a suggestion gets a one-click suggestion comment when its line is in the PR diff. Otherwise the suggestion text goes in the note. The App never pushes commits | COMP-05 |
| REQ-061 | A newer push to the PR replaces an older job; an older job's result is never posted after a newer one | COMP-05 |
| REQ-062 | Doc text in GitHub output is escaped: no live mentions, images, HTML or links | COMP-05 |
| REQ-063 | Stored: report details and findings with claim text up to 200 characters, never file contents. Findings are deleted after 90 days. Uninstalling the App deletes that App installation's data within 24 hours | COMP-05 |
| REQ-064 | At most 200 jobs run per App installation per day; past that the check run says the limit was reached | COMP-05 |
| REQ-065 | For the same commit the PR check gives the same findings as CLI `check` | COMP-05 |

## Acceptance
- REQ-056.a: A webhook with a wrong signature gets 401 and the queue stays empty
- REQ-056.b: The same delivery sent twice queues one job
- REQ-057.a: A fixture repo whose git hook and `package.json` scripts would write a marker file has no marker after the job
- REQ-057.b: After a job that succeeds, one that fails and one that times out, the temp root is empty
- REQ-058.a: A fixture PR with three findings produces a check run payload with those three notes at the right file and line
- REQ-059.a: A finding present at base and head gives `success` and is listed as existing; a finding only at head gives `neutral`
- REQ-059.b: `fail: true` set only in the PR's own `.unstale.yml` still gives `neutral`
- REQ-060.a: A stale line inside the PR diff gets a suggestion comment; a stale line outside it gets the suggestion text in the note and no comment
- REQ-061.a: After two pushes in a row only the second commit gets a posted result
- REQ-062.a: A claim containing a mention, an image and a script tag appears inert in the payload
- REQ-063.a: A finding 91 days old is gone after the cleanup job and one 89 days old remains
- REQ-063.b: An uninstall event removes that App installation's reports and findings
- REQ-064.a: The 201st job in a day posts "limit reached" and runs no check
- REQ-065.a: For one fixture commit, the PR check findings equal the CLI JSON findings

## Edge cases
- EC-42: A PR from a fork is checked the same way
- EC-43: A PR that touches no agent doc is still checked
- EC-44: A job that hits the time limit posts `neutral` with "timed out" and no partial report
- EC-45: With more than 200 findings the first 200 get notes and the summary gives the total
- EC-46: When the repo is removed from the App installation mid-job, the job stops and nothing is posted
- EC-47: An invalid `.unstale.yml` on the base branch gives `neutral`, naming the bad key

## Issues

## Paths
- apps/server/package.json
- apps/server/src/index.ts
- apps/server/src/webhook.ts (planned)
- apps/server/src/job.ts (planned)
- apps/server/src/checkout-source.ts (planned)
- apps/server/src/check-run.ts (planned)
- apps/server/src/schema.ts (planned)
- apps/server/src/retention.ts (planned)
- apps/server/Dockerfile (planned)
- tests/acceptance/feat-011.test.ts (planned)

## Open questions
- Can a suggestion comment sit on a line outside the PR diff? One day of testing at the start of this feature; the requirement holds either way.
- Which Render instance type keeps the webhook answer inside 10 seconds. Price and sleep rules confirmed at the brief.
