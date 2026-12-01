# Phase 2E implementation result

**Real integration — NOT RUN: isolated environment not established.** This checkout had no
independently provisioned VM/engine/database enrollment, operator digest, TLS endpoint or
custody handoff. No Docker or PostgreSQL command was issued. No production service was
accessed. The local branch `feature/phase-2e-isolated-integration` starts at verified GitHub
`main` `3e904ad77f61f9b8eaaa0894bba97040a0f79177`, the merge of PR #17.

## Coverage

| Stage                                                                           | Status  | Scope                                                                                                                           |
| ------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Isolation and command admission                                                 | MOCK    | Proof, endpoint, credential, privilege prerequisites, unexpected mount/volume, socket replacement and refused removal paths.    |
| Build, deployment, execution and rollback                                       | MOCK    | Existing Phase 2A/2B fixture observations, negative image comparison and generation/bracket cases.                              |
| Capture, missing/committed rows and stripped content                            | MOCK    | Application code, synthetic dispatches and mocked database observations.                                                        |
| Processing, analyst move, reanalysis and stale candidate                        | MOCK    | Deterministic fake extraction and mock storage observations. Processing execution is unavailable.                               |
| Readiness CLI                                                                   | PASS    | Offline evaluation of fixture and mock inputs. Real evidence digests, measured coverage and database revisions are unavailable. |
| Disposable Docker and PostgreSQL, actual TLS/grants, image rollback and cleanup | NOT RUN | No owned resource IDs or artifacts were created.                                                                                |
| Exact-head GitHub Actions and independent PR review                             | NOT RUN | This report records local validation. A separate offline review inspected the working tree.                                     |

Use the [disposable operator runbook](phase-2e-isolated-integration.md) to record the first real
run. Its test-only labels describe the acquisition mechanism. Independent custody requires a
separate operator-controlled pin and review process. A readiness result applies to its selected
scope in the disposable environment.

## Local validation

Node.js 24.21.0 and Vitest 4.1.11 ran from the existing uppercase-drive checkout on Windows.
The usual `C:\dev\drone-intel-hub` checkout was absent. Database URLs were cleared for Vitest.
The new guard runner uses in-memory Docker responses, a mocked log relay, local evidence
files and a compile-only worker bundle.

| Command                                                                                                                                        | Result                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `node --test --test-reporter=tap scripts/phase-2e/guards.test.mjs`                                                                             | PASS. 11 passed.                                                                                                                    |
| `node scripts/phase-2e.mjs preflight --proof unavailable --proof-pin missing --output unavailable --ca unavailable --observer-url unavailable` | PASS. Exit 1 and `NOT RUN` before engine or SQL access.                                                                             |
| `npm.cmd run green:save` before editing                                                                                                        | PASS. Saved three Prettier entries (two files and their summary) and three failures in the existing synthetic E2 CLI process suite. |
| `npm.cmd run green` before editing                                                                                                             | FAIL. The Phase 2B CLI process case appeared as an additional finding on the baseline rerun.                                        |
| Focused Vitest command below                                                                                                                   | PASS. 16 files, 284 tests, including the guard wrapper, 2A1–2D regressions and docs paths.                                          |
| `git diff --check`                                                                                                                             | PASS.                                                                                                                               |

The final `npm.cmd run green` with `VITEST_MAX_WORKERS=4` exited 0. TypeScript, ESLint and
the unfiltered Vitest suite reported zero findings. Prettier reported the same two
pre-existing files, `.github/pull_request_template.md` and `docs/agent-review-workflow.md`,
and its summary. The earlier synthetic E2 CLI failures did not reproduce in this run.

The focused command ran these files with
`node node_modules/vitest/vitest.mjs run --maxWorkers=4 --reporter=dot`.

```text
src/test/phase-2e-harness.test.ts
src/test/audit-readiness.test.ts
src/test/audit-readiness-rehearsal.test.ts
src/test/release-evidence.test.ts
src/test/deployment-observation.test.ts
src/test/provenance-assessment.test.ts
src/test/dispatch-capture-scheduling.test.ts
src/test/dispatch-capture-observation.test.ts
src/test/dispatch-capture-execution.test.ts
src/test/dispatch-capture-collection.test.ts
src/test/forward-provenance.test.ts
src/test/claim-lineage.test.ts
src/test/claim-lineage-processing.test.ts
src/test/claim-lineage-pipeline.test.ts
src/test/claim-lineage-observation.test.ts
src/test/docs-paths.test.ts
```

Earlier concurrent runs surfaced timing-sensitive failures in existing suites. The Phase 2B
digest/exit-code test and the Phase 2D file-boundary test each start several Node subprocesses.
The change gives those two tests a 20-second outer deadline and bounds the previously unbounded
Phase 2B child process at 10 seconds. Assertions and fixtures are the same.

**Verdict: PASS WITH FINDINGS.** Offline validation passed. Real integration and exact-head
PR validation remain pending.

## PR #19 review correction

The mocked Docker adapter reproduced the review's same-millisecond counterexample before
the fix. It now compares the Docker start and log window at nanosecond precision. The five
new regression cases cover rejection before Docker logs, invalid starts, a valid window,
a generation change during export and out-of-window timestamps. The Node guard suite passed
all 16 tests. These checks used no Docker engine or PostgreSQL service.
