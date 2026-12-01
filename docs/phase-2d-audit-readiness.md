# Phase 2D offline audit readiness

The audit answers whether retained evidence satisfies a named release, capture, dataset and
processing scope. Every decision is tied to the exact manifest and policy bytes. A
`ready_for_separately_authorized_trial` report is an input to a human decision about a future
trial. Approval, production activation and live observation are separate actions.

## Run the offline command

Use Node.js 24 and the installed repository dependencies. The command accepts a physical,
absolute local input directory and a SHA-256 obtained through the operator's separate custody
channel. It opens regular files in that directory and prints to stdout. It has no Docker,
database, network, configuration, migration or application startup entry point.

```sh
node scripts/audit-readiness.ts --input-dir /operator/local-audit-inputs \
  --manifest-digest sha256:MANIFEST_HEX --json
```

Omit `--json` for the text report. The evaluation reference is the exact manifest digest.
The manifest, three policy files and evidence use `sha256-HEX.json` filenames where HEX is the
lowercase hex portion of their expected digest. There are no path fields. The filename locates the
bytes. Authority comes from the independently retained manifest digest and the policy pins.
Files are limited to 512 KiB each with at most 64 manifest evidence entries, eight candidate
subjects, eight claims per candidate and four move pairs per candidate. Each policy list is
limited to 64 entries. Scope and findings are sorted. Reordering manifest bytes changes the
evaluation reference while leaving equivalent decisions and evidence dispositions intact.
Identical evidence entries are idempotent. Conflicting metadata for the same digest is invalid.

| Exit | Meaning                                                                                |
| ---- | -------------------------------------------------------------------------------------- |
| 0    | Report reached the scoped trial-candidate disposition, or help was displayed.          |
| 1    | Invocation or local input root was invalid, or the command could not produce a report. |
| 2    | A report was produced with `not_ready`, including an unreadable or invalid manifest.   |

Check the report version, disposition, scope, limitations, and reason codes when using the CLI
in an operator procedure. Preserve reports as new artifacts. For file retention use an
operator-controlled content-addressed store with atomic create-if-absent publication. The CLI
writes only to stdout. An unchecked shell redirect can truncate an existing file.

## Prepare a manifest

Use the strict contract in `src/entities/provenance/readiness-contract.ts`. For a worked
synthetic constructor and a command that prints both report formats, see the rehearsal below.

| Field              | Supply from the approved evaluation                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`    | `phase-2d-audit-manifest-1.0.0`.                                                                                                                                                                                                                                                                                                                                                                                              |
| `mode`             | `synthetic_rehearsal` for fixtures and mock exercises. `operator_trial_candidate` for a separately managed operator evidence bundle.                                                                                                                                                                                                                                                                                          |
| `scope`            | Capture, enrollment epoch, dataset UUID and dataset binding digest, Docker engine, full container ID, engine-local image ID, execution-generation digest, selected build attempt, before/after deployment observation UUIDs, enrollment start and evaluation cutoff. Use UTC millisecond ISO timestamps for `enrolledAt` and `asOf`.                                                                                          |
| `scope.candidates` | Candidate UUID and requested processing attempt UUID for each target. Select claim occurrences with the opaque `droneRef`, `specRef` and nullable `claimId` from the retained lineage snapshot. Use `processing_lineage` for a candidate-derived claim or `analyst_occurrence` for an authored or filed claim. Select both references for a bounded analyst move. V1 requires at least one processing-derived claim in scope. |
| `policies`         | Exact-byte digests for `release_policy`, `capture_policy` and `lineage_policy`. The report includes the effective 2B policy ID, revision and canonical digest, and the 2C policy versions.                                                                                                                                                                                                                                    |
| `evidence`         | For each file, list `kind` (`build`, `deployment`, `receipt`, `row`, `lineage`), its independently expected `digest` and its `source`. Use `pure_fixture`, `mock_database`, `disposable_real_database`, `disposable_real_docker` or `operator_retained` as applicable. Physical source and custody are operator declarations.                                                                                                 |
| `preflight`        | Record `operator_reviewed` or `unavailable` for all six manual controls in the contract. Retain the reviewer, date, and supporting records alongside the manifest in separate custody.                                                                                                                                                                                                                                        |

List every active digest pin across all three policies, including admitted contradictory siblings
and failed snapshots. Keep the same independently retained policy when evaluating a changed subset
of files. An active omitted pin blocks readiness even when its absent bytes make the subject
unidentifiable. Revoke a pin only through the operator's policy change process and retain the prior
policy and report. Excluding a specifically revoked digest neither admits its bytes nor supplies
the evidence it would have provided. A release revocation by observation UUID still needs the file
inventory unless the exact digest is also revoked. Scoped assessments retain conflicts on the
affected subject without spreading them to unrelated valid attempts or candidates.

## Preflight matrix

| Check                                                                       | Requirement                  | Evidence or review                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Release inputs and tools                                                    | Required                     | Exact independent build and release policy pins, typed output IID and artifact, Git and Docker/Buildx versions, selected commit/tree.                                                                                                                                                                        |
| Docker deployment and generation                                            | Required                     | Same full container and engine-local image, corroborated intended image and exact build reference, two complete observations that strictly bracket the retained Docker line on the enrolled clock.                                                                                                           |
| Capture epoch and retained stream                                           | Required                     | Enrolled forward epoch and dataset, exact operator receipt and Docker line/excerpt digests, bounded framed excerpt and continuous common Docker host UTC. Retain raw export status, time bounds, rotation and truncation limits separately. Even framed logs give partial coverage.                          |
| Committed dispatch comparison                                               | Required                     | Pinned independent 2C1 row observation, receipt reference, dataset UUID and binding, time, revision, mirrored fields, reconstructed capture projection and replayable original text digest. An optimistic write is an application declaration.                                                               |
| Processing/candidate and named claims                                       | Required                     | Independently pinned 2C2 read-only repeatable-read snapshots from the exact selected rows, current attempt and candidate resolution, row revisions, claim UUID and placement, and both sides of any scoped analyst move. A filed value remains analyst-authored.                                             |
| Custody, path isolation and redaction                                       | Required manual declarations | Versioned operator-controlled input policies and revocation list, exact hashes retained through an independent channel, immutable copy, local operator-only paths outside app/DB mounts and checkout, no selectors, credentials, source text or raw log values in shared summaries.                          |
| Clock, retention, timeouts and publication                                  | Required manual declarations | Operator records Docker and inspection time authority and continuity, export boundaries and gaps, bounded runs, custody controls and an independently demonstrated no-clobber publication path.                                                                                                              |
| Dataset, TLS, role, grants and snapshot scope                               | Required manual declarations | Independent hostname/port, TLS verification, cluster, database, login/effective role, RLS visibility and wider grants review. Confirm the observer uses exact-key reads, read-only transactions, bounded transfer and timeouts. Review the narrower grants and transaction limits in the observer procedure. |
| Binaries, schema and forward-only scope                                     | Required manual declaration  | Record the approved build, compatibility of existing schema, activation boundaries and prohibited historical work. A Phase 2D run performs zero schema operations or switch changes.                                                                                                                         |
| Redacted runtime profile, optional analyst link                             | Optional                     | A missing runtime profile or an analyst occurrence without extraction lineage can leave the optional comparison unavailable or declared. A scoped invalid or conflicting optional comparison blocks the trial-candidate disposition.                                                                         |
| Actual processing execution, source truth, coverage and historical evidence | Unsupported                  | Capture generation identifies collection under its clock assumptions. It cannot identify analysis execution. Source authenticity, claim truth, complete ingest, continuous runtime, integrity, attestation, historical D5/E2 and pre-epoch data remain outside scope.                                        |

The manual declarations are prerequisites and sit outside the corroboration denominator. V1
does not authenticate operator labels or independently inspect the raw Docker excerpt,
certificate, grants, file store, clock, or approval record. Review those artifacts before
classifying any input as `operator_retained`. The content-addressed directory must be local and
operator-controlled. The CLI rejects relative, traversal, network-style, and symlink paths,
but an offline read cannot establish drive or mount ownership or defend against a writer who
replaces an entire trusted directory during a run.

## Decision and coverage

The denominator counts required predicates for this one capture and its named subjects. Every
required predicate must be `corroborated` for the trial-candidate disposition. The report
separately lists `conflicting`, `invalid`, `declared` and `unavailable` checks, optional
results, manual declarations and unsupported checks. Synthetic mode and fixture or mock
evidence block the trial-candidate disposition even when every required comparison agrees.

The gate evaluates the full active inventory for contradictions. It also checks the latest
applicable row and candidate observations and the latest observations selecting a named claim
or either side of a required move. Tied latest observations must agree. Earlier absence can
coexist with a later successful write. A subsequent missing row, partial read, stale retained
candidate or incomplete move does not pass based on an earlier match. A restart outside the
retained bracket can coexist with historical capture corroboration. A changed generation
inside it invalidates the inference. The evaluation is bounded by the chosen observations,
cutoff and policy. It establishes neither continuous persistence nor coverage beyond the supplied
snapshots. Compare evidence digests and revision/time metadata before interpreting any result.

## Rehearse locally

```sh
npx vitest run src/test/audit-readiness-rehearsal.test.ts src/test/audit-readiness.test.ts
```

Set `AUDIT_REHEARSAL_REPORT=1` for the rehearsal run to print the text and JSON reports,
including the exact locators and digests for that run. The temporary input directory is removed
after the run. Capture UUIDs generated by the producer can differ between runs. Running the
offline CLI twice on the same bytes must produce identical output.

The local run at evaluation reference
`sha256:21ca486cb3396ba969675792539999b9fbc964a7c33299314eabbac4c6bffb47`
reported 37 of 37 required predicates corroborated, partial retained coverage, two unsupported
processing execution bindings, and `not_ready` (exit 2). The evidence included one build,
two deployment observations, one receipt, one dispatch row and two lineage snapshots.
All seven exact expected digests matched their retained bytes in this synthetic run.
The redacted text report SHA-256 was
`sha256:42ae98c89cfc7c687960c6aa1f04cb4c5fc016a74f7501c488006e776b101456`.
The machine-readable report SHA-256 was
`sha256:c4b3df64c15c15af3c866e20369a63fe5cff7beb9d3f4c265dcb6a0e55a26060`.

| Step                                                                                   | Exercised path                                                                                                        | Classification                                                              |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Build, engine, inspect timestamps and image identity                                   | Pinned synthetic build and two real-schema deployment records                                                         | Pure fixture                                                                |
| Default switches, scheduled capture and exact stdout line                              | Real collector and emission code with a fake source and timestamped stdout capture                                    | Pure fixture                                                                |
| Independent retention, dispatch comparison and snapshots                               | Actual retainer and observer logic, fed independent copies of test store rows through the mocked PostgreSQL interface | Pure fixture for stdout and mock database for row and snapshot observations |
| Two-system queue run and an analyst move                                               | Real pipeline with a deterministic fake extractor, jsdom storage and a real analyst move function                     | Pure fixture                                                                |
| Readiness, redaction, path bounds, no-clobber and deletion of uniquely owned artifacts | Real offline CLI process and local temp files, repeatable output and staged test assertions                           | Pure fixture                                                                |
| Restore analyst review and re-observe                                                  | In-process restore, later mock snapshot and reassessment of the reciprocal move                                       | Mock database                                                               |
| Docker, PostgreSQL, actual TLS/grants, image rollback or database restore              | No disposable real service was run in this implementation                                                             | NOT RUN                                                                     |

The adversarial gate tests cover trust, pin omission, format, redaction, order and duplication,
typoed identities, clock, projection, stale snapshots and isolation. The existing suites
exercise fake Docker restart and rollback, failed/delayed optimistic writes, log truncation,
repeat polls and duplicate stubs, multi-system processing, reanalysis, analyst-authored and
misfiled claims, same-system and cross-system moves, renamed or reconstructed occurrences,
restored reviews and pre-enrollment data. Frozen D5 A/B and E2 data are outside the evaluation.

For any later real rehearsal, allocate a new disposable host or VM with a dedicated local engine,
unique ownership label, random environment name and new PostgreSQL data directory. Exclude all
existing endpoints, contexts, volumes and secrets. Disable external fetch and use only synthetic
records. Before starting, inventory and record every test-owned resource and prove that the engine
and DB endpoint are the dedicated ones. Create an independent TLS observer login and a disposable
backup. Exercise the retained workflow, an application-image rollback, and restoration only onto
another fresh owned test volume. Verify gate behavior across the changed generation and revisions.
Remove individual positively identified resources only after verifying ownership again. Leave
ambiguous resources alone. See the [future pilot proposal](phase-2d-production-pilot.md) for the
separate production gate.

## Implementation files

- CLI and contracts in `scripts/audit-readiness.ts`,
  `src/entities/provenance/readiness-contract.ts` and
  `src/entities/provenance/readiness-assessment.ts`.
- Input admission and predicates in `src/entities/provenance/readiness-inputs.ts`,
  `src/entities/provenance/readiness-checks.ts`, `src/entities/provenance/readiness-release.ts`
  and `src/entities/provenance/readiness-forward.ts`.
- Adversarial tests and rehearsal in `src/test/audit-readiness.test.ts`,
  `src/test/audit-readiness-rehearsal.test.ts` and `src/test/fixtures/audit-readiness.ts`.
- Operator procedure, proposal and phase handoff in `docs/phase-2d-audit-readiness.md`,
  `docs/phase-2d-production-pilot.md` and `docs/provenance/phase2-status.md`.

## Local validation

Ran from `D:\priv\drone-intel-hub` with Node.js 24.21.0 and Vitest 4.1.11. The
recommended Windows checkout under `C:\dev` was absent. `process.cwd()` reported the
uppercase `D:` drive for the actual checkout.

```powershell
npm.cmd run green:save
npm.cmd run green
npm.cmd run typecheck
npm.cmd run lint
node node_modules/prettier/bin/prettier.cjs --check .
node node_modules/vitest/vitest.mjs run --maxWorkers=4 --exclude src/test/d5-scripts-process.test.ts --exclude src/test/semantic-eval-e2-evaluate-process.test.ts --reporter=dot
git diff --check
```

- TypeScript and lint exited 0. Prettier passed on every changed file. A full-tree check
  reported the two existing format warnings in `.github/pull_request_template.md` and
  `docs/agent-review-workflow.md`. Tracked and untracked whitespace checks passed.
- The focused Vitest run across 2A1–2C2, readiness, rehearsal and docs paths passed all
  281 tests in 15 files. The readiness and rehearsal suites account for 37 of those tests.
- The broad offline Vitest command above exited 0 with 232 files passed and 3 skipped.
  It reported 3,040 passed, 5 expected failures, 53 skips and 4 todos. The five
  `it.fails` cases are the known false-decisive D0 language cases in
  `src/test/language-detect-adversarial.test.ts`.
- The final `npm.cmd run green` exited 0 with no new findings. It reported three
  pre-existing formatting entries (two files and the summary) and four pre-existing
  Vitest findings. The baseline save recorded seven Vitest findings under the unfiltered
  runner. These were two cases in `src/test/d5-scripts-process.test.ts`, three in
  `src/test/semantic-eval-e2-evaluate-process.test.ts`, the digest and sanitized output
  CLI case in `src/test/provenance-assessment.test.ts`, and the production import
  isolation check in `src/test/semantic-registry-isolated.test.ts`. The focused run passed
  the 2B CLI case. The broad offline command excludes the two D5/E2 subprocess files.
  The repository green wrapper runs its own unfiltered suite, including their synthetic
  fixtures.

The focused command used these files with `node node_modules/vitest/vitest.mjs run --maxWorkers=4`
and `--reporter=dot`.

```text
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

In the local adversarial review, a later observation selecting only the restored original
could have left an older paired move corroborated. The gate now evaluates the latest applicable
evidence for either side, with a regression for the paired and single-side restore cases.
The review also checked active pin omission, revoked bytes, subject scoping, synthetic source
labels, report redaction and local file restrictions. An independent PR review on an exact SHA
remains pending a separately authorized push.
