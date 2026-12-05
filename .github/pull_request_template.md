## Summary

<!-- Explain what changed. Link the phase/issue, and identify any behavior changes. -->

Closes #

## Baseline and scope

- Phase / issue:
- Starting `main` SHA:
- PR head SHA:
- In scope:
- Out of scope:

## Evidence and risk assessment

- Strongest supported claim (if this changes provenance):
- Trust assumptions / explicit operator pins:
- Failure, conflict, unavailable and revocation behavior:
- Application / database / Docker impact:
- Historical data and D5/E2 impact:

## Tests actually run

| Command | Result | Notes |
| ------- | ------ | ----- |
|         |        |       |

<!-- Clearly distinguish tests that passed, known expected failures, skipped checks and checks not executed. -->

## Adversarial self-review

- Potential false positives:
- Negative and permutation tests:
- Remaining limitations:

## Production boundary

- [ ] Production database, volumes and containers were not touched by this work.
- [ ] No production deployment, ingest, historical backfill or unauthorized migration.
- [ ] Optional instrumentation stays disabled unless separately approved.
- [ ] No credentials, source body text or private evidence included.

## Independent review handoff

- Review target: **exact current PR head SHA**
- Requested verdict: `PASS` / `PASS WITH FINDINGS` / `REVISE REQUIRED`
- Findings are tracked in PR review comments. A new pushed commit requires re-review of affected boundaries.
- Human owner must approve merge. No AI-review provider is required for CI or merging.

See [agent-review-workflow](../docs/agent-review-workflow.md) and [phase 2 status](../docs/provenance/phase2-status.md).
