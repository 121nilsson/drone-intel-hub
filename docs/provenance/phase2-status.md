# Phase 2 provenance handoff

_Last verified 2026-12-01. This file tracks **merged** state separately from **open PRs**. Always refresh GitHub refs before starting implementation._

## Canonical repository

- Repository: https://github.com/121nilsson/drone-intel-hub
- Last checked `main`: `175bbd18f2a7534d4525967c535f205991be4e81` ([PR #22](https://github.com/121nilsson/drone-intel-hub/pull/22), merged on 2026-12-01). The documentation-only PR was reviewed PASS WITH FINDINGS at `63932b39a4c7f725a30618f9b3343abfad86ee33`.
- **Phase 2A1:** merged via PR #9. BuildObservationV1 and exact-byte build evidence.
- **Phase 2A2:** merged via PR #10. DeploymentObservationV1 and ExecutionObservationV1, operator-side Docker snapshots.
- **Phase 2B:** merged via PR #11. Offline, versioned policy and deterministic verification predicates.
- **Phase 2C1:** merged via PR #12 at `83fa3b39ddc01531ea607f9bafb720a8ea8709c8`. Opt-in scheduled dispatch capture, operator receipts, independent read-only PostgreSQL dispatch observation, and collection execution-binding evidence.
- **Phase 2C2:** merged via PR #15 at `4e5d2bd78659143b96cbb6a305183833558b0a98`. Forward processing attempt, candidate and claim occurrence records are paired with independently pinned read-only observations. The analysis execution predicate remains unavailable.
- **Phase 2D:** merged via PR #17 at `3e904ad77f61f9b8eaaa0894bba97040a0f79177`. See the [offline gate and rehearsal](../phase-2d-audit-readiness.md) and the [unexecuted pilot proposal](../phase-2d-production-pilot.md). Production access and activation require separate human authorization.
- **Phase 2E:** the disposable VM harness merged via PR #19 at `ee2c46aeb0f711f00801fdd5621177fa1a72671f`. The scoped Docker Desktop smoke test passed on 2026-12-01 and merged via PR #20. [Issue #18](https://github.com/121nilsson/drone-intel-hub/issues/18) is closed and Phase 2 is complete under that revised scope. The local readiness result was `not_ready` with 35 of 37 required predicates corroborated. See the [runbook](../phase-2e-isolated-integration.md) and [integration results](../phase-2e-real-integration-result.md).

## Hard evidence and safety boundaries

- Never retrofit historical D5 A/B, change C1a–C15 decisions, perform E2 historical evaluation or claim that old data has independently verified forward provenance.
- Historical immutable D5 A: 2,740 claims, 14,665 dispatches, 1,127 drones, 2,051 specs (frozen historical snapshot). Historical B `B-20261129-final`: zero positive candidates, 12 excluded and 2,728 quarantined. These are historical facts, **not** a fresh live database observation.
- Positive observations depend on explicit independent operator-controlled pins and named predicates. Application logs, declarations, a self-reported SHA-256 or an exit code do not establish independent verification.
- Existing production Postgres `pgdata` and Docker deployment must not be reset, touched, migrated, observed or redeployed during ordinary implementation/review. Explicit separate authorization is required for any production operation; never run `docker compose down -v`.
- Phase 2C1 capture remains disabled by default unless `DISPATCH_CAPTURE=on` and a valid explicit epoch are configured. Merging code is not enabling capture. Verify current code when making this assertion.
- New development computers can use synthetic fixtures and a distinct local Compose project/volume. No historical DB copy is needed for normal implementation; live historical claims cannot be audited from an empty database.

## Decision and review conventions

- One phase per implementation branch and fresh coding session; a separate independent review on exact GitHub head SHA.
- Reviews use `PASS`, `PASS WITH FINDINGS`, `REVISE REQUIRED`; CI success alone never means proof of evidence trust.
- Use GitHub Issues/PR comments as durable agent-neutral handoff, with English agent instructions and review notes.
- No auto-merge, no automatic production changes and **no required paid AI or ChatGPT integration**.
- See `docs/agent-review-workflow.md` and `AGENTS.md`.

## Next handoff checklist

1. Check the current `main` SHA and the merged and open GitHub records before beginning the next phase.
2. [Issue #21](https://github.com/121nilsson/drone-intel-hub/issues/21) selects alternative B and authorizes preparation only. The proposed pilot observes one opportunity for ordinary scheduled sync, including the shared queue and existing maintenance settings. The 5–10 fresh dispatches are an evidence-review sample. Use the [operator decision sheet and checklist](../phase-2d-production-pilot.md) to obtain the maintainer's named approvals for preflight, rollout, window, observer reads and reversal.
3. Keep production DB, release image and frozen historical evidence outside implementation and review.
