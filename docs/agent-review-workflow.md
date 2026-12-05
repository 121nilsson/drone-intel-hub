# Agent-assisted development and review

This is a **provider-neutral, optional** workflow. GitHub Issues, pull requests, CI, and human merge approval are authoritative. AI coding or review agents are replaceable helpers, not required infrastructure.

## Modes and off switch

- **Manual (default):** any engineer implements and reviews the issue; existing GitHub CI runs unchanged. No AI account, API key, app, or billing required.
- **Assisted (opt-in per task):** a coding agent may implement a feature; an independent AI reviewer or human reviews the PR and leaves GitHub review comments. AI feedback is advisory; the human owner decides when to merge.
- **AI off:** stop invoking AI tools, disconnect or disable any GitHub AI review integration if one was separately enabled, and continue the _same_ Issues/PR/CI workflow. There is deliberately **no AI GitHub Action, AI secret, subscription check, webhook, token, or service dependency in this change**. Cancelling a subscription does not alter repository CI.

AI tools must not push, merge, deploy, touch production DB/volumes, enable capture, or run D5/E2 operations merely because an issue requests a review. All production operations need separate explicit authorization.

## One phase, one branch, one PR

1. **Issue (English):** define phase ID, goal, scope and non-goals, reference main SHA, trust boundaries, tests, production safeguards, and acceptance criteria. Link the current status document. If an issue does not exist, the PR description carries the same information.
2. **Implementer (Sol, another model, or a human):** start a fresh session from the current main SHA. Create a dedicated `feature/` branch, examine `AGENTS.md`, implement offline, test, self-review, and open a PR. Record exact commands and their outcomes; do not claim tests were run if they were not.
3. **CI:** existing checks run without any AI integration. A green check establishes test success, not correctness of provenance or authorization to deploy.
4. **Independent review:** reviewer reads the _actual PR diff_ at a pinned head SHA, source contracts and negative tests; posts **PASS**, **PASS WITH FINDINGS**, or **REVISE REQUIRED** with specific affected files and reproducible cases.
5. **Revision:** implementer reads GitHub review comments, reproduces findings before changes when practical, fixes the cause, adds regression tests, pushes new commit, and summarizes outcomes. Reviewer rechecks the new head SHA. Do not silently resolve findings with test-only changes.
6. **Human merge decision:** no automatic merge or production rollout. Close accepted findings, verify CI at current head, obtain human approval, then merge and update the status document.
7. **Handoff:** next phase starts in a fresh coding-agent session. A new review chat should read this document, the status document, the issue/PR and actual code, rather than relying on a chat transcript.

## Review checklist

- **Evidence boundaries:** declarations != operator observations != verified predicates != cryptographic attestation. Do not infer proof of source truth, adapter execution, DB durability, or current deployment from weaker evidence.
- **Fail closed:** malformed, missing, conflicting, revoked, ambiguous and partial evidence must be distinguishable. Verify positive decisions from _underlying admitted inputs_, not fields like `match`, `verified`, `admitted` or exit code 0 supplied by a producer.
- **Identity and time:** check exact typed engine/container/image IDs, generation identities, dataset epochs, stable event references, Docker restart boundaries and clock authority.
- **Data safety:** no production SQL, database migration, Docker mutation, `down -v`, historical D5/E2 backfill or capture activation without separate authorization. Prefer pure tests, mocks and isolated disposable databases.
- **Regression and determinism:** cover contradictory evidence, permutations, exact duplicates, unrelated observations and legitimate restarts/build attempts. Inspect migration and deployment changes separately.
- **Privacy:** never put credentials, env values, article bodies, raw source URLs or personal identifiers in review artifacts or logs.

## PR review format

Use this structure for human and AI reviews:

```text
Verdict: PASS | PASS WITH FINDINGS | REVISE REQUIRED
Reviewed HEAD: <full SHA>
Scope: <files / phase>
Findings:
- [BLOCKER | MEDIUM | LOW] <file:line> <specific condition>
  Observed/reasoned failure:
  Required regression test:
  Minimum correction:
Tests: <verified CI runs, locally executed tests, not run>
Production safety: <explicitly unchanged / unknown>
Next decision: <revise / PR / merge permitted subject to human approval>
```

A code review is not an execution of tests and is not an approval to activate production capture.

## How to remove or replace an AI vendor

No code change is necessary to work manually. Remove the optional agent from the human workflow. If an external AI integration was enabled separately, disconnect that integration and revoke its credentials in the provider and GitHub settings. Keep the existing CI workflow and project artifacts. New tools can adopt the same Issue, PR, and review-comment protocol.

## Local development without historical data

A new computer may use a separate disposable PostgreSQL database with fake/synthetic fixtures. The Compose project, named volume, endpoints and secrets must be isolated from production. Historical D5/E2 populations and old claims cannot be reconstructed from an empty local DB. Do not copy production credentials into a review environment. No live production observation is needed for routine implementation and regression testing.

Read `docs/provenance/phase2-status.md` before starting a new phase, and update it only when the corresponding code has actually been merged.
