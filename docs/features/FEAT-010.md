# FEAT-010 — Folder check

## Intent
Check a private or local repo in the browser without installing anything and without any file leaving the machine.

## REQs
| ID | Requirement | COMP |
| --- | --- | --- |
| REQ-051 | Folder check: pick or drop a folder; the engine runs in the browser and shows the same report view. After page load no request is made | COMP-04 |
| REQ-052 | The walk leaves out `.git`, `node_modules` and gitignored paths, stops at 20,000 files, shows progress and can be cancelled. Anything left out is a skip | COMP-04 |
| REQ-053 | The page asks for read access only and never writes to the folder | COMP-04 |
| REQ-054 | The same folder gives the same findings as CLI `check`, apart from git-based claim types, which are skips with a reason | COMP-04 |
| REQ-055 | The folder check works in current Chrome, Firefox and Safari; where the folder picker is missing, drag-and-drop still works | COMP-04 |

## Acceptance
- REQ-051.a: A fixture folder shows its three known findings, and the network log is empty from pick to report
- REQ-052.a: A fixture with `node_modules` and a gitignored `dist/` reads neither
- REQ-052.b: Cancel during the walk stops reading and shows no report
- REQ-053.a: The folder picker is opened in read mode and file hashes are unchanged after a folder check
- REQ-054.a: For one fixture folder, the CLI JSON findings equal the folder check findings, apart from git-based claim types
- REQ-055.a: The fixture folder check passes in all three browser engines

## Edge cases
- EC-40: A file or zip dropped instead of a folder shows a message asking for a folder
- EC-41: A folder with no entry docs shows "No agent docs found"

## Issues

## Paths
- apps/web/src/folder-check.tsx (planned)
- apps/web/src/folder-source.ts (planned)
- tests/acceptance/feat-010.test.ts (planned)

## Open questions
- none
