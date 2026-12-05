# FEAT-012 — Sign-in and dashboard

## Intent
See the PR check reports for the repos you can access, in one place, without Unstale holding a GitHub token for you (ADR-008).

## REQs
| ID | Requirement | COMP |
| --- | --- | --- |
| REQ-066 | Sign in with GitHub. The dashboard session lasts 8 hours, lives in a cookie that scripts cannot read, and only a hash of it is stored. The GitHub token is not stored | COMP-05 |
| REQ-067 | The dashboard lists the App installations you can access, their repos, and the last 50 reports per repo | COMP-04 |
| REQ-068 | A report page uses the same report view, marks each new finding, and links to the PR | COMP-04 |
| REQ-069 | Every data request checks the dashboard session's access list. Anything outside it returns 404 | COMP-05 |
| REQ-070 | Sign-out ends the dashboard session on the server. "Delete my data" removes your user record and dashboard sessions | COMP-05 |
| REQ-071 | Requests that change anything must come from the site's own origin. Each dashboard session is rate limited | COMP-05 |

## Acceptance
- REQ-066.a: A sign-in callback with a wrong `state` value creates no dashboard session
- REQ-066.b: After sign-in the database holds no GitHub token and no plain session value
- REQ-066.c: A dashboard session 8 hours and 1 minute old is refused
- REQ-067.a: A user with access to one of two App installations sees only that one
- REQ-067.b: The dashboard's first screen makes clear which repo has problems [review]
- REQ-068.a: A stored report with one new finding and one existing finding shows both, with the new finding marked
- REQ-069.a: Asking for a report from an App installation outside the access list returns 404
- REQ-070.a: After sign-out the old cookie is refused
- REQ-071.a: A change request from another origin is refused

## Edge cases
- EC-48: A user signed in with no App installation is shown how to install the App
- EC-49: When access to an App installation is lost, it is gone at the next sign-in, 8 hours at most

## Issues

## Paths
- apps/server/src/sign-in.ts (planned)
- apps/server/src/session.ts (planned)
- apps/server/src/api.ts (planned)
- apps/web/src/dashboard.tsx (planned)
- tests/acceptance/feat-012.test.ts (planned)

## Open questions
- none
