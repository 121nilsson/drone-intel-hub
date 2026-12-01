# Phase 2D production pilot proposal

**The pilot is proposed and unexecuted. Separate human authorization is pending.** Issue #16 covers
offline readiness and a synthetic rehearsal. Each production operation requires the applicable
approval before an operator performs it. A green check, review, merged PR or readiness report
does not authorize provisioning, collection, SQL, a restart, configuration changes or deployment.

## Approval record and scope

The owner should record the named approver and operator, observer and evidence custodian, change
ticket, approved UTC window, environment and dataset, Docker context/engine and service, pinned image
and approved previous image, and the maximum number of new dispatches and named candidate/occurrence
selectors. Identify exactly which actions are authorized at each gate. Use one controlled collection
window with an explicit bounded source and row allowance. Record the people who can call a stop
and the owner who can authorize rollback or any further observation.

Attach an approved backup and recovery plan with evidence of a recent restore to an independently
owned disposable environment, recovery time and retention expectations, immutable previous-image
identity, and an application configuration rollback plan that leaves both capture switches disabled.
Confirm the approved actions are non-destructive and the pilot uses the existing compatible schema.
A required migration, live restore or change to persistent storage requires a separate change
decision. Protect existing PostgreSQL data directories and Docker volumes throughout.

The scope excludes historical dispatches and claims, backfill, reanalysis to reconstruct evidence,
D5 A/B, C1a–C15 decisions and E2. Preserve frozen artifacts and normal analyst authority. Never
include a selector for historical evidence, even when it shares a candidate, source or system
identifier with a new dispatch.

## Operator preflight after the relevant authorization

1. Confirm the named scope and window against the change record and the selected checkout SHA.
   Record the exact build evidence bytes and independent SHA-256, Git/Docker/Buildx versions,
   source commit/tree, retained image IID, exact Docker engine ID, context, service and full
   container identity. Use immutable image identities for the intended image and rollback image.
   Restrict Docker access to the named operator and endpoint. Review the observer's redacted
   runtime profile where available.
2. Keep the release, capture and lineage policy bytes in operator-only custody with separately
   retained pins and revocation records. Keep originals and reports outside the checkout, Git
   directory, app mounts and database data directories. Limit write access, record transfer
   status, and retain reports as new content-addressed artifacts with atomic no-clobber
   publication. Keep private selectors, raw stdout, usernames, database URLs, keys, articles
   and provider credentials out of shared summaries.
3. Independently enroll the dedicated dataset UUID, database, cluster identifier, hostname and
   port, separate read-only login and role, and TLS trust chain. Confirm uniquely scoped lineage
   when a clone could share the identifier. Review effective and session roles, inherited grants,
   memberships, ownership, schema creation, write-capable functions, PUBLIC grants and RLS.
   Provision or alter a role only if the specific action was approved. Use TLS hostname
   verification and the operator's secret channel for the observer connection value. Verify
   narrow SELECT grants, read-only transactions, repeatable-read lineage snapshots, transfer
   bounds and connection, statement and lock timeouts against the
   [existing observer procedure](dispatch-capture-receipts.md).
4. Confirm continuous Docker host UTC and the operator inspection clock. Record capture and
   retention windows, timestamp precision, loss or rotation risk and export limits. Check log
   routing uses non-TTY timestamped stdout from the full container ID. Inspect only the approved
   engine, service and container. Stop if identity, permissions, time, retention or evidence
   isolation is uncertain. An unverifiable check remains unavailable.
5. Confirm both switches are off in the proposed baseline and the target remains isolated
   from unrelated jobs, workers and sources. Verify the approved worker can limit scheduled
   collection and analysis to the new scoped rows. If workers could pick up historical
   pending work or emit receipts beyond the approved allowance, defer the pilot. Review the
   [offline readiness matrix](phase-2d-audit-readiness.md) and record initial unknowns.

## Activation and bounded observations

Activation requires a distinct human go decision for the named deployment and time window.
Generate a fresh operator UUIDv4 epoch and enroll its exact dataset, Docker stream and clock.
The steward records when the epoch starts. Arrange the normal application-only rollout with
both switches on only for the approved pilot worker and window. Do not copy pilot settings
into shared/default configuration. Keep unrelated tasks, migrations, backfills and source
traffic outside the change.

Capture the deployment inspection before collecting and the matching inspection after the
bounded collection, on the same host clock, for the observed generation. Retain the exact
timestamped stdout window and its export status independently. Use the existing retainer on
the bounded excerpt, preserve its digest and pin the receipt bytes. Keep all relevant samples,
including partially observed and contradictory siblings. A restart during the window requires
review of the affected time bracket. Do not attribute a capture across differently identified
generations. After an approved rollback or enrollment change, use a fresh epoch.

For admitted new receipts, derive exact private selectors from the approved new-row list.
The observer issues bounded, read-only exact-key lookups. Pin the separate dispatch row
observation, followed by bounded lineage observations for the specifically authorized candidate,
claim occurrence and optional move peer. Use the stored row revisions and observed times in
the report. Scope missing or filtered records to the read, and record delayed writes separately.
Confirm an independent storage observation for any eventual write success. Document reanalysis
attempt boundaries and stale candidates if they arise organically in the authorized scope.
Analyst-authored, rejected-original and filed occurrences keep their own identities and authority.
Treat the analysis execution binding as unavailable.

Prepare the offline manifest only after reviewing and pinning the underlying bytes. Include all
active pins, the exact before/after inspection IDs, evaluation cutoff, enrollment timestamp,
policy versions, reviewed controls and selector scope. Run the offline command with the
independently retained manifest digest. Read the report for the named predicates, observation
revisions and reasons. A comparison can agree under a wrong enrollment or a compromised custody
channel. Recheck the independent identities and custody record before accepting the scope.
For an unavailable result, retain the gap and consider one fresh bounded observation only
within the authorization. For an invalid result or conflict, stop, retain the siblings and
investigate the mismatch. Exclude/revoke evidence only through a recorded operator policy review
and keep the previous assessment.

## Stop, rollback and sign-off

Stop on a scope/time/row limit, unknown or mismatched identity, unexpected scheduled work,
clock step, truncated export or incompatible generation, privilege or TLS failure, read or write
error, unplanned schema requirement, missing backup recovery evidence, evidence tampering, or
an owner request. End the capture window. Use the approved application-only rollback or stop
procedure with both capture switches off. Confirm the resulting scope separately within the
approved authority. Never remove an existing volume, reset PostgreSQL, restore data live as
part of this pilot, or run `docker compose down -v`. Preserve the incident timeline and artifacts
for the owner. Any additional response requires its own authorization.

Before closing the trial, confirm the approved worker is off or returned to the approved
configuration, the epoch was closed and no new capture continues, the observer's access was
handled as approved, and all evidence and any gaps are retained. The human owner signs off on
the exact report digest(s), approved dates, actual operations, findings, revision/scope limits
and shutdown evidence. A broader pilot, continued observer access, release action or repeat
trial needs a new explicit decision.
