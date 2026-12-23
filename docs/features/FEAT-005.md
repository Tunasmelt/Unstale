# FEAT-005 — CLI fix

## Intent
Repair a stale claim in seconds, one approved hunk at a time, with no chance of an edit the owner did not see (ADR-006).

## REQs
| ID | Requirement | COMP |
| --- | --- | --- |
| REQ-025 | `unstale fix [dir]` shows one hunk per fixable finding and asks: yes, no, all in this file, or quit | COMP-02 |
| REQ-026 | A path or link suggestion comes from git rename history first, then from a unique file of the same name. Two or more candidates give no suggestion | COMP-02 |
| REQ-027 | Only approved hunks are written, and only to agent docs inside the repo root. A doc that changed since it was read is not written. Line endings and all bytes outside the hunk stay the same | COMP-02 |
| REQ-028 | `--dry-run` prints the hunks as a unified diff and writes nothing. `--yes` applies every hunk without asking. With no terminal and no `--yes`, nothing is written and the exit code is 2 | COMP-02 |
| REQ-029 | After writing, the edited agent docs are checked again and the summary shows fixed and remaining counts | COMP-02 |
| REQ-030 | Only proven findings are fixable. Fixable claim types: path, link, command, package manager | COMP-02 |

## Acceptance
- REQ-025.a: With two fixable findings and the answers yes then no, only the first line changes
- REQ-026.a: When `src/auth.ts` was renamed to `src/auth/index.ts` in git history, the hunk proposes the new path
- REQ-026.b: With two files of the same name and no rename history there is no hunk
- REQ-027.a: A doc edited between read and write is not written and is reported
- REQ-027.b: A CRLF doc stays CRLF and the bytes outside the hunk are identical
- REQ-027.c: An agent doc that is a symlink to a file outside the repo root is not written
- REQ-028.a: `--dry-run` leaves every file hash unchanged and prints a unified diff
- REQ-028.b: With no terminal and no `--yes` the exit code is 2 and nothing is written
- REQ-029.a: After one applied hunk the summary reads 1 fixed and the right remaining count
- REQ-030.a: A likely finding with a suggestion gives no hunk

## Edge cases
- EC-23: Two findings on one line are shown as one combined hunk
- EC-24: When the claim text appears twice on the line, only the occurrence at the finding's column is replaced
- EC-25: A doc with uncommitted changes can be fixed; a warning is shown once
- EC-26: In a folder that is not a git repo, `fix` works without rename history and warns that there is no undo

## Issues

## Paths
- apps/cli/src/fix.ts (planned)
- apps/cli/src/hunk.ts (planned)
- apps/cli/src/rename-history.ts (planned)
- apps/cli/src/index.ts
- apps/cli/src/check.ts
- apps/cli/src/print.ts
- packages/engine/src/finding.ts
- tests/acceptance/feat-005.test.ts (planned)

## Open questions
- none
