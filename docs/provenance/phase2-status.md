# Phase 2 provenance handoff

_Last verified 2026-12-01. This file tracks **merged** state separately from **open PRs**. Always refresh GitHub refs before starting implementation._

## Canonical repository

- Repository: https://github.com/121nilsson/drone-intel-hub
- Last checked `main`: `38c89d8d8da60cd33d013b142e714de7ca95029c` (PR #11 merge).
- **Phase 2A1:** merged via PR #9. BuildObservationV1 and exact-byte build evidence.
- **Phase 2A2:** merged via PR #10. DeploymentObservationV1 and ExecutionObservationV1, operator-side Docker snapshots.
- **Phase 2B:** merged via PR #11. Offline, versioned policy and deterministic verification predicates.
- **Phase 2C1:** **PR #12 OPEN; NOT merged when this file was written**. Branch `feature/phase-2c1-dispatch-receipts`, reviewed head `c0ac326e95571134e41cce6cdf10829b1d8d28c4`. Proposed opt-in forward-only scheduled dispatch capture, operator receipt, independent read-only PostgreSQL row observation, execution-binding evidence. Last independent review: PASS WITH FINDINGS / GO for PR; code review does **not** authorize production enablement.
- **Phase 2C2:** not started. Proposed next step: forward dispatch-to-candidate/claim lineage. Start only from updated `main` after the prior phase is actually merged.
- **Phase 2D:** not started. Operational audit and separately approved production observation.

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

1. Check if PR #12 is merged and obtain current `main` SHA; update this document to reflect reality.
2. Independently re-read merged 2C1 contracts and tests, not only summaries.
3. Create a Phase 2C2 Issue and separate implementation branch from current `main`.
4. Keep claim lineage forward-only. Distinguish original dispatch, duplicate stubs, pending/reanalysis, candidates, analyst-generated claims, and original/new records when an analyst moves a claim.
5. Define negative tests for ambiguous dispatch-to-claim lineage, stale or edited claims, missing receipts, wrong dataset epoch, repeated analyses, and independent observation boundaries.
6. Keep production DB, release image and frozen historical evidence untouched.
