# Phase 2E implementation result

## Docker Desktop smoke test passed on 2026-12-01

Revised Issue #18 ran on the maintainer-confirmed `desktop-linux` context on Windows. The image
was built from `ee2c46aeb0f711f00801fdd5621177fa1a72671f`, the merge of PR #19. The local harness
and fixture bundle ran from the uncommitted `feature/phase-2e-local-smoke-test` working tree.

```powershell
node scripts/phase-2e/local-smoke.mjs --context desktop-linux
node scripts/audit-readiness.ts --input-dir $runDirectory --manifest-digest $manifestDigest --json
node --test --test-reporter=tap scripts/phase-2e/guards.test.mjs scripts/phase-2e/local-smoke.test.mjs
npm.cmd run green
```

| Check                       | Result                                                                                                                                                                                                                                                                                        |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Real build and deployment   | The existing adapters retained the build and three deployment observations identifying the actual engine, worker image and container. The worker restart produced a new generation for the same container and image.                                                                          |
| PostgreSQL and capture      | Existing migrations ran on the identified empty PostgreSQL 18.6 database. A separate read-only observer used pinned TLS and found the primary row and stripped duplicate at revision 0. The dispatch with the injected write failure was absent. The worker emitted three receipts.           |
| Processing and analyst move | Deterministic extraction produced two candidates. After the worker restart, the observer found the processed dispatch at revision 1, both candidates at revision 0, and the original and filed move occurrences at drone revision 2. The offline verifier corroborated the cross-system move. |
| Full readiness input        | Exit 2, `not_ready`. Of 37 required predicates, 35 were corroborated and two were unavailable (`capture_enrollment` and `capture_execution_binding`). Common-clock continuity review was unavailable.                                                                                         |
| Missing primary row pin     | Exit 2, `not_ready`. The CLI reported the omitted active pin and left the committed-row check unavailable. It corroborated 24 of 37 required predicates.                                                                                                                                      |
| Offline regressions         | `npm run green` passed against the baseline. All 19 Phase 2E guard cases passed.                                                                                                                                                                                                              |

Processing-execution attribution and independent custody are unavailable. Image rollback, database
restore, the normal web runtime, and the optional VM rehearsal were not run. The shared Docker
Desktop engine provides weaker isolation than the VM. The result applies to this synthetic run
on real local services.

### Resource identities and cleanup

- Run `db275d19-9a33-4cba-9eab-9a5760f80953`, engine `d7478643-41d7-4998-950b-1acd772038be`.
- Worker container `722e2762b912a42d0efdcc82f2c305cd8f76d1d1752dc4b663f999846a9321d8`, image `sha256:3243f81570c04ba31d5075c180792ba186ff983605a52b024b57fed35d491f5b`.
- Database container `eb41b53685f51382143d63f2fdd86bafba8748d8231d5c2eb52279882b7b0562`, image `sha256:5a5a84b19854a9ffaa54082c166ff4ec27473a361e496e5ea167f298f2da9722`.
- Network `59d90300bb2a85a9ae576c9f8249b6a1aa7ce033035c9dd117b185fb574a855c`, volume `phase2e-db275d199a334cba9eab9a5760f80953-pg`, PostgreSQL cluster `7714443060526751792`, dataset `bf5ff5c4-8f27-45dc-af7f-800afc73097b`.

Read-only checks confirmed removal of the test containers, networks, volumes and worker tags from
this run and all earlier attempts. The evidence files remain under `%TEMP%` in
`phase2e-db275d199a334cba9eab9a5760f80953-5L6xZH`. Its `result.json` includes the full resource
inventory, both generation digests and the evidence index. All 21 content-addressed file hashes
were rechecked with `Get-FileHash`.

| Retained evidence                         | SHA-256                                                                                                                                |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Docker stdout excerpt                     | `001f8d7526a6b2c1215cc2f152a95e0792de05ca14f8faf3685bb07e47ea5ae2`                                                                     |
| Primary row                               | `cb72d7e2d4667491d777552b7901e603fbae4847452d2a377b0de53790cbfc22`                                                                     |
| Duplicate row                             | `de718eb188a2b72fd19794af224e5f45f5868f7d480dc5e61e39097fe353293a`                                                                     |
| Absent row observation                    | `d5f0f58494e06b69cd8bf29fed627720dc5216716bfe9dbf282723b1bb0e21a8`                                                                     |
| Move and other candidate snapshots        | `04dbd7b9d46a502489d7ff2d4b909ce7a8bf00436a5bd325a78efe728571827e`, `dd832157786935dfa4076e6ec87001a089b1cee1102ad49cddef4fbddb31120a` |
| Full manifest and readiness report        | `d251c72891192320f00f361a00a5b9c205a4c2c5045148f82761eb913056f283`, `b2e00609634f11c52fa94f64679494ec4976db47377bbf1d3d5eeeae738ebf4a` |
| Missing-row manifest and readiness report | `f5fca13f2d44475de22a68993bfb6b0f23db7c6ed75da743c8264b4fe0cc09c5`, `c08b79db5b13b5141494a4e2cec76f42cf3735e27a18eee468582fd18e060ac9` |

Earlier attempts exposed a duplicate evidence publication, a PostgreSQL initialization permission
error and disabled array type discovery in the fixture writer. The first complete execution also
showed that the optional VM reanalysis setup invalidates the original candidate resolution for
move corroboration. The local test skips that extra candidate review. The strict VM path keeps it.

## Historical PR #19 VM result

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
