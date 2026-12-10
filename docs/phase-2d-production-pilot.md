# Phase 2D production pilot proposal

> **Historical (2026-12-11).** The release override this checklist relies on
> (docker-compose.release.yml, `D5_RELEASE_IMAGE`) was removed. The app is deployed with
> `docker compose up -d --build`; see the README.

**Proposed and unexecuted.** [Issue #21](https://github.com/121nilsson/drone-intel-hub/issues/21)
selects alternative B. Observe one normal scheduled source sync opportunity. Aim to review 5–10
newly captured dispatches. The schedule, source list, shared queue and provider budgets govern the
workload. The issue authorizes repository preparation. Obtain named maintainer approval for the
production operations at each gate below.

## 1. Approve the target and preflight

Record the approver, operator, observer, evidence custodian, change reference and who can call a
stop. Supply the following privately before live preflight.

- **Target.** Use Compose service `app` with `docker-compose.yml` and `docker-compose.release.yml`.
  The proposed source is verified `main` at `175bbd18f2a7534d4525967c535f205991be4e81`, the
  documentation-only PR #22 merge. Name the actual host, Docker context and engine ID, project
  name and directory, active Compose files and effective env file, expected container count
  (one for this checklist), current full container and image IDs, and the health check to use.
  Verify the approved target with scoped identity checks before changing it.
- **Images and recovery.** Record the candidate and previous immutable image references and full
  engine-local image IDs. Verify both are present. Reuse an approved running image if it has
  matching pinned build evidence from this engine. If a build is needed, approve it and any image
  staging separately. The existing command from a clean checkout is
  `npm run release:image -- <unique-tag> --evidence-dir <private-absolute-directory>`.
  Retain commit/tree, Git and Docker/Buildx versions, exact build record bytes and an independent
  SHA-256. Save the effective baseline app configuration with both capture switches disabled.
  Supply recent backup/recovery evidence, including a recent restore to an independently owned
  disposable environment, recovery time and retention expectations.
- **Schema.** Use approved read-only evidence for both images' effective migration directories
  and the exact database. If authorized, run `npm run db:preflight` from the corresponding
  checkout with the private connection. Require `configured: true`, `schemaMigrationsTable: true`,
  zero pending files for both images and verified schema compatibility. Startup takes an advisory
  transaction lock and issues `CREATE TABLE IF NOT EXISTS schema_migrations` even when no migration
  file is pending. The owner must accept this existing-table startup behavior for rollout and
  reversal. Defer if the ledger or compatibility is uncertain, files are pending, or zero DDL
  statements are required. Live migrations, restores and storage changes are outside the pilot.
- **Observer.** Supply the dataset UUID and lineage, TLS hostname/port and trust chain, database,
  cluster identifier, dedicated read-only login and secret connection privately. Confirm session
  and effective role, narrow grants, memberships, ownership, schema creation, write-capable
  routines, PUBLIC grants, RLS visibility, bounded transfers and timeouts. The repository Compose
  file alone does not establish a TLS observer endpoint or role. Any provisioning or grants need
  separate approval. Name the authorized sources of exact selector keys and review the
  [observer requirements](dispatch-capture-receipts.md).

## 2. Approve the window and ordinary workload

- **Timing.** Pick one UTC quarter-hour tick `T`. Propose rollout at `T−3 min`, opening the
  evidence interval after the first deployment inspection and before `T`, and closing it at
  `T+9 min` or earlier if the run finishes. Take the second inspection and export logs before
  replacing the container. Restore the disabled baseline before `T+15 min`. For a `12:15Z` tick,
  the proposed rollout is `12:12Z`, cutoff `12:24Z` and baseline restoration before `12:30Z`.
  Record the actual UTC date, start, cutoff and reversal deadline. Allow approved exact-key
  observer reads through `T+25 min` (for example `12:40Z`). If the tick is quiet, throttled or
  skipped, retain what is available.
  If pre-tick checks miss the start, close out under the approved rollback. A different tick or
  extension needs approval.
- **Ordinary workload.** The app polls due collectable non-X sources concurrently and can collect
  many posts. It can probe system-disabled sources (`SOURCE_PROBE`), update source health and
  prune source-fetch logs. It leases up to 400 rows from the shared queue, including older pending
  dispatches. Provider pacing/cooldown and the eight-minute cutoff for starting queue AI work
  affect throughput. If the queue drains without a provider stop, up to 25 stale posts can be
  requeued for a later tick. The same run can triage candidates, preview or apply catalogue repair
  and candidate pruning (`CATALOG_REPAIR`), propose or apply autocorrections (`AUTOCORRECT` and its
  trust checks), and adjudicate contradictions. These operations can affect live older records and
  incur ordinary provider charges. Other existing scheduled jobs can also run. Acknowledge the
  effective modes, provider routes, pacing and expected costs privately. Keep those settings,
  thresholds, sources and analyst authority in place. Exclude manual triggers, extra paid calls,
  historical replay, evidence reconstruction and any change to frozen D5/E2 artifacts.
- **Clock and retention.** Approve export logistics, capacity and rotation headroom, custodian,
  secure location and exact retention deadline for logs and evidence through sign-off. Check time
  synchronization before and after the window on the Docker host and inspection host. Record UTC
  sources, offsets, precision, steps and the clock mapping if the engine runs in a VM. Use
  `continuous_docker_host_utc` only when these checks support it. Keep clock-dependent predicates
  unavailable when continuity cannot be established.

## 3. Activate the approved app and retain its evidence

1. Generate a fresh lowercase UUIDv4 (`node -p "require('node:crypto').randomUUID()"`). Enroll it
   privately with the dataset, Docker stream, clock and observed start. Set these values in the
   approved app env file. Compose loads `.env.local` after `.env` when present.

   ```dotenv
   DISPATCH_CAPTURE=on
   DISPATCH_CAPTURE_EPOCH_ID=<fresh-uuidv4>
   DISPATCH_CLAIM_LINEAGE=on
   ```

   Capture applies to new dispatches from scheduled collection. Lineage can also instrument
   previously capture-marked rows that the queue processes. Evidence selection uses the fresh epoch.

2. Run the existing release override from the approved Compose project directory. Fill the
   PowerShell placeholders privately. The command uses the staged image and recreates only `app`.

   ```powershell
   $pilotCompose = @('--context', '<approved-context>', 'compose', '-p', '<approved-project>',
     '-f', 'docker-compose.yml', '-f', 'docker-compose.release.yml')
   $env:D5_RELEASE_IMAGE = '<approved-immutable-candidate-image-ref>'
   docker @pilotCompose up -d --no-deps --no-build --pull never --force-recreate app
   ```

3. Confirm the full new container and actual image IDs, app health and startup migration status.
   Use the approved engine as the current context on the inspection host. Take one observation
   before the tick and a second after the evidence cutoff while the same generation is running.
   Retain both exact records and independent pins.

   ```sh
   node scripts/observe-deployment.mjs --project PROJECT --service app \
     --evidence-dir PRIVATE_EVIDENCE_DIR --intended-image-id EXPECTED_ENGINE_IMAGE_ID \
     --build-evidence BUILD_JSON --build-digest INDEPENDENT_BUILD_PIN \
     --runtime-profile drone-intel-hub
   ```

4. Let the tick run normally. Record the available Sources/Evaluation status and provider usage.
   At cutoff, export raw timestamped stdout from the full container ID before recreation removes
   it. Use a byte-preserving shell, non-TTY logs and fresh filenames. Save exact stdout bytes,
   stderr, exit status, engine and container IDs, UTC bounds, export time and any coverage gaps.

   ```sh
   docker --context CONTEXT container logs --timestamps --since START_UTC --until END_UTC FULL_CONTAINER_ID \
     > EXCERPT.log 2> CAPTURE-STDERR.log
   node scripts/dispatch-capture.mjs retain --log EXCERPT.log --engine-id ENGINE_ID \
     --container-id FULL_CONTAINER_ID --output PRIVATE_EVIDENCE_DIR
   ```

   Use smaller time slices if needed for the retainer's 2 MiB / 1,000 distinct capture-line
   limits. Preserve overlaps, errors and conflicting siblings. Close on time even if evidence is
   incomplete. Retaining and verifying exported files can continue offline. Store originals
   outside the checkout, Git directory and app or DB mounts. Have the independent reviewer
   check the exact SHA-256 pins against the retained bytes through a separate custody channel.
   Retain the release, capture and lineage policy bytes and revocation records.

## 4. Close or roll back

On cutoff, maintainer request, unknown or mismatched identity, unexpected scheduled work,
permission or TLS failure, clock or evidence loss, unplanned cost/workload, or schema error, close
the epoch. Record completed and in-flight work. The cutoff bounds evidence. Config edits take
effect on recreation. Already committed writes persist, and work already handed to a provider may
continue.

Restore the approved env values with `DISPATCH_CAPTURE=off`, `DISPATCH_CLAIM_LINEAGE=off` and the
pilot epoch removed. On normal closure use the approved baseline image (which may be the pilot
image). On an image or startup problem use the approved previous immutable reference.

```powershell
$env:D5_RELEASE_IMAGE = '<approved-immutable-baseline-or-previous-image-ref>'
docker @pilotCompose up -d --no-deps --no-build --pull never --force-recreate app
```

Verify the new container and image IDs, app health and schema startup logs. Check only the three
relevant settings. The expected output is `[false,false,false]`.

```powershell
docker @pilotCompose exec -T app node -p "JSON.stringify([process.env.DISPATCH_CAPTURE === 'on', process.env.DISPATCH_CLAIM_LINEAGE === 'on', Boolean(process.env.DISPATCH_CAPTURE_EPOCH_ID)])"
```

Confirm the epoch is closed and record the actual off time. If recreation fails and stopping the
identified app was approved, use
`docker @pilotCompose stop app` on that verified target. If identity cannot be verified or the
fallback is outside the approval, escalate to the maintainer. Leave PostgreSQL and volumes in
place. Follow the approved observer-access expiry or revocation and retain the closing evidence.

## 5. Review the sample under the observer approval

1. Select the first 10 distinct capture IDs from retained scheduled receipts in the fresh epoch
   and approved interval, by Docker timestamp and then capture ID. Fix the list before examining
   outcomes. Report the total distinct fresh captures observed, any export gaps and the actual
   sample size, including zero. Keep duplicate stubs, failed writes, missing rows, pending work
   and unavailable selectors in the sample. Preserve relevant evidence siblings.
2. Run the existing [receipt and lineage commands](dispatch-capture-receipts.md)
   (`observe`, `verify`, `observe-lineage`, `verify-lineage`) under the approved read-only role.
   Supply `DISPATCH_OBSERVER_DATABASE_URL` through the private channel. Pin each receipt before
   observing its exact dispatch key. Pin the separate row observation. Where the row and
   projection corroborate, observe only the approved candidate and exact claim occurrence
   selectors linked to the dispatch. Record the processing attempt, revisions and timestamps.
   Observe both sides of any separately approved paired move. A claim can belong to an existing
   system. Preserve occurrence identity and analyst authority. Report missing, delayed or filtered
   data within the read scope. If an exact key or evidence prerequisite is unavailable, record
   the gap and skip the dependent read.
3. Use the existing [offline audit contract](phase-2d-audit-readiness.md) for a scoped manifest and
   independently retained digest when the required subjects exist. Include active pins,
   inspection IDs, epoch start, evaluation cutoff and reviewed controls. Preserve unavailable and
   conflicting predicates. The collection generation does not establish processing execution.
   Keep selectors, credentials, raw logs, source material and unredacted evidence private.
4. Give the maintainer a redacted report and exact report digests for sign-off. Include actual
   observation and shutdown times, normal workload and cost where measurable, total retained
   captures, selected scope, committed-row and claim-lineage results, evidence gaps and rollback
   outcome. Report provenance separately from extraction correctness or statistical quality.

Production prerequisites remain unverified. The
[local Phase 2E result](phase-2e-real-integration-result.md) remains `not_ready` with 35 of 37
required predicates corroborated in that run. It left clock binding, processing execution and
independent custody unestablished. It did not exercise ordinary web startup, rollback or restore.
