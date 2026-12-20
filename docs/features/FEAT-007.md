# FEAT-007 — Value checks

## Intent
Catch a doc that names a real thing with the wrong value: an old tool version, an import the code no longer offers, a tool the repo has replaced.

## REQs
| ID | Requirement | COMP |
| --- | --- | --- |
| REQ-038 | Claim type tool version: code text such as `nvm use 18`, `node@20`, `python3.11`, `pnpm@9` or `react@17` is a stale claim when it conflicts with `engines`, `.nvmrc`, `.node-version`, `packageManager`, `.python-version`, `.tool-versions`, or the manifest's range for that package | COMP-01 |
| REQ-039 | Claim type code-block import: a TS, JS or Python code block that imports from a relative path or a workspace package is a stale claim when the module is missing or does not export the imported name | COMP-01 |
| REQ-040 | Claim type replaced tool: a command whose tool is on a built-in list of replaced dev tools is a stale claim when the tool is in no manifest and its listed successor is | COMP-01 |

## Acceptance
- REQ-038.a: `nvm use 18` with `engines.node` of `>=20` gives a tool version finding; `.nvmrc` 18 and doc 18 give none
- REQ-038.b: `react@17` when the manifest says `^19` gives a tool version finding
- REQ-039.a: A code block importing `parse` from `./src/parser`, where `parser.ts` exports no `parse`, gives a code-block import finding; an import from an outside package is not a claim
- REQ-040.a: `npx tslint .` with tslint in no manifest and eslint present gives a replaced tool finding with the suggestion eslint

## Edge cases
- EC-31: With ranges on both sides (doc `>=18`, repo `>=20`), the claim is stale when the doc allows a version the repo forbids
- EC-35: For a code block in a language with no parser, code-block import claims are skips with a reason

## Issues

## Paths
- packages/engine/src/check/tool-version.ts (planned)
- packages/engine/src/check/code-block-import.ts (planned)
- packages/engine/src/check/replaced-tool.ts (planned)
- tests/acceptance/feat-007.test.ts (planned)
- packages/engine/src/index.ts
- packages/engine/src/index.test.ts
- packages/engine/src/extract.ts
- packages/engine/src/extract.test.ts
- packages/engine/src/discover.ts
- packages/engine/src/strength.ts
- packages/engine/src/finding.ts
- packages/engine/src/symbols.ts
- packages/engine/src/repo-source.ts
- apps/cli/src/check.ts
- apps/cli/src/config.ts
- apps/cli/src/disk-source.ts
- apps/cli/src/print.ts

## Open questions
- none
