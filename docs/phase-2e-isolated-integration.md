# Phase 2E integration runbook

Revised Issue #18 authorizes a synthetic smoke test on the maintainer's Windows Docker Desktop
development engine. PR #19 shipped the optional disposable Linux VM rehearsal below.

See the [implementation report](phase-2e-real-integration-result.md), the [Phase 2D readiness
contract](phase-2d-audit-readiness.md) and the [separate pilot proposal](phase-2d-production-pilot.md).
Any readiness disposition applies only to the selected disposable scope.

## Docker Desktop smoke test

Use the development checkout with Node.js 24 and its lockfile dependencies installed. Obtain
the maintainer's confirmation for `desktop-linux` before using the engine. The command checks
for the Docker Desktop Linux named pipe and rejects ambient Docker and database overrides.

```powershell
node scripts/phase-2e/local-smoke.mjs --context desktop-linux
```

The command builds the root image from the committed Git archive and runs the existing bounded
fixture worker bundled from the working tree. It creates a private internal network, a PostgreSQL
18.6 container with a fresh volume and database, and a worker container. The test publishes no
ports. A separate observer process in the worker container uses its own read-only login and a
pinned test TLS certificate. The worker uses synthetic input and deterministic extraction. The
run covers capture, the primary row, a duplicate, a failed write, processing, an analyst move,
and a worker restart. It runs the offline readiness CLI against the full synthetic evidence and
again with the primary row pin omitted from the manifest.

Keep the printed evidence directory. `resources.json` records created resources as the command
proceeds. `result.json` includes the evidence digests and cleanup status after verification. A
successful run removes its own containers, network, volume, and worker image tag. If the run
stops early, use the recorded IDs and ownership label to identify any remaining resources before
individual cleanup. Leave anything that cannot be positively identified. The shared engine gives
weaker isolation than the VM. The local run leaves independently reviewed custody and common
clock continuity unavailable, and the verifier leaves processing-execution attribution unavailable.

## Optional disposable Linux VM rehearsal

The provisioning owner must identify the VM, its local engine and its empty PostgreSQL dataset
before the rehearsal operator uses them. If this environment is unavailable, the VM rehearsal
is **NOT RUN**.

## Provisioning owner

Use a fresh OS with no shared or host-mounted directories, source or API credentials, or
previously used dataset. Record the VM provider's instance and disk allocation, artifact
transfer path, operator identity and expiration window outside the VM. Block external network
ingress and egress, including DNS and registries, for the VM and its containers before starting
the rehearsal. An internal Docker bridge isolates the fixture network. The VM firewall also
protects the build resolver and host client. Verify clock continuity from the VM console.

1. Provision Node.js 24, dependencies from the repository lockfile, Git, Docker with Buildx,
   OpenSSL, and the reviewed repository clone via an independently approved offline transfer.
   Install Git and Docker at `/usr/bin/git` and `/usr/bin/docker`. Use an ordinary HTTPS origin
   URL ending in `.git`. Give the operator a non-root account and a dedicated Docker socket
   group. Import approved immutable `node:22-alpine` and `postgres:18.6` images and record their
   exact local image IDs. Prepare the dependency layer for the unchanged root Dockerfile and
   matching lockfile in this disposable engine using approved offline cache artifacts. The
   offline build uses Buildx's single-node `docker` driver and `--network none`. If the necessary
   layer is unavailable, the offline `npm ci` build step must fail.
2. Allocate independent UUIDv4 values for `runId`, `datasetId` and `epochId`. Generate five more
   for the private scenario JSON keys `primary`, `duplicate`, `failed`, `system` and `otherSystem`.
   Retain the SHA-256 of those exact bytes. Derive `token` by removing hyphens from `runId` and
   `project=phase2e-$token`. Create a private 0700 runtime directory at
   `/run/user/OPERATOR_UID/$project`, a private `client` directory inside it, and a dedicated
   daemon root at `/var/lib/$project`. The root-owned daemon must bind only `engine.sock` in the
   runtime directory. Use a separate daemon PID file, execution root and containerd namespace.
   Give only the named operator access to the private socket. Before any Docker or PostgreSQL
   command, independently record disposable VM identity and the ownership of the socket or
   target under construction. Publish the independently measured DMI product UUID from the
   VM console to a root-owned regular file `/etc/phase2e-vm-id`, mode 0444. The harness also reads
   `/etc/machine-id`.
3. Set the private client configuration to `{"currentContext":"PROJECT"}` and create that exact
   context pointing to the private Unix socket. Bootstrap using explicit `--config` and
   `--host` arguments and record the engine ID/data root. Label the bridge, the volume and the DB
   container `io.drone-intel-hub.phase2e.run=$runId`. Create the local IPv4 bridge
   `$project-net` with `--internal` on an unused subnet from `172.16.0.0/12`. Reserve one IPv4
   address on it. Create a fresh local volume `$project-pg` with no driver options. Confirm it
   has no prior users and mounts from `$dataRoot/volumes/$project-pg/_data`. Ownership depends on
   the provisioning record, actual attachment and dedicated engine.
4. Sign a DB server certificate using a new single-purpose test CA. Give the certificate the
   DNS SAN `$project.test`. Independently retain the SHA-256 of the DER leaf and the exact PEM
   CA file. Create `$project-db` from the full local PostgreSQL image ID with
   `--pull never --restart no`, the network's full ID, your reserved static IPv4 and the
   network alias `$project.test`. Attach one volume with
   `--mount type=volume,source=VOLUME,target=/var/lib/postgresql`. Publish no port. The VM host
   uses the bridge address directly. The owner adds the exact address and hostname to
   `/etc/hosts` and retains Docker service DNS for the worker. Use no external DNS or proxies.
5. The DB container's environment sets `POSTGRES_USER=phase2e_admin`,
   `POSTGRES_DB=phase2e_$token`, `POSTGRES_PASSWORD_FILE=/opt/phase2e-db/admin-password`
   and `POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256`. Use a private staging directory
   named `phase2e-db` with a disposable admin password, PEM server certificate, private key
   readable only by the image's postgres UID, and `pg_hba.conf`. Use local socket access for
   the synthetic admin and a `hostssl` rule restricted to the test database, writer and
   observer roles, the selected bridge subnet, and `scram-sha-256`. The intermediate directory
   and nonsecret files must be readable by the image's postgres UID. Copy the directory via
   `docker container cp -a` to the positively identified stopped DB container's `/opt/`. Verify
   the files and modes. Start with
   `postgres -c ssl=on -c ssl_cert_file=/opt/phase2e-db/server.crt -c ssl_key_file=/opt/phase2e-db/server.key -c hba_file=/opt/phase2e-db/pg_hba.conf`.
6. In this empty DB, execute the repository's existing `migrations` in filename order using
   `psql --no-psqlrc --set ON_ERROR_STOP=1 --single-transaction` through the positively identified
   DB container. Confirm the application tables start empty. Obtain the actual PostgreSQL version
   and cluster system identifier after checking the exact VM, private daemon, DB container ID,
   image and mounted volume. Use no database copies or historical snapshots.

Use `psql` in the owned container and substitute the one disposable database identifier for
`TEST_DATABASE` in this grant template. Use the interactive `\password` command with two
different generated 64-character lowercase hex passwords. Keep those credentials in separate
private operator files. Give only the read-only credential and public CA to the observer.

```sql
CREATE ROLE phase2e_observer LOGIN NOCREATEROLE NOCREATEDB NOINHERIT NOSUPERUSER NOREPLICATION NOBYPASSRLS;
CREATE ROLE phase2e_writer LOGIN NOCREATEROLE NOCREATEDB NOINHERIT NOSUPERUSER NOREPLICATION NOBYPASSRLS;
REVOKE ALL ON DATABASE TEST_DATABASE FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE TEST_DATABASE TO phase2e_observer, phase2e_writer;
GRANT USAGE ON SCHEMA public TO phase2e_observer, phase2e_writer;
GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO phase2e_observer, phase2e_writer;
GRANT SELECT (id, source_id, status, created_at, content_hash, rev, data)
  ON TABLE public.dispatches TO phase2e_observer;
GRANT SELECT (id, status, tier, rev, data) ON TABLE public.candidates TO phase2e_observer;
GRANT SELECT (id, rev, data) ON TABLE public.drones TO phase2e_observer;
GRANT SELECT, INSERT, UPDATE ON TABLE public.collection_meta TO phase2e_writer;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE public.dispatches, public.candidates, public.drones TO phase2e_writer;
ALTER ROLE phase2e_observer SET default_transaction_read_only TO on;
```

Check membership, object ownership, `PUBLIC` privileges, other schemas, writable routines and
row visibility independently. Confirm the observer cannot write even if it changes transaction
defaults. Record CA/leaf, login and scope ownership before sharing the proof.

### Independent enrollment record

Keep the proof JSON private and transfer its digest to the operator through a separate trusted
channel. Use real values wherever the following shows placeholders.

```json
{
  "schemaVersion": "phase-2e-isolation-1.0.0",
  "purpose": "new_disposable_vm_engine_and_database",
  "runId": "<uuidv4>",
  "datasetId": "<uuidv4>",
  "epochId": "<uuidv4>",
  "scenario": "sha256:<exact scenario file digest>",
  "isolation": {
    "vmDedicated": true,
    "engineNew": true,
    "datasetEmptyAtProvisioning": true,
    "externalNetworkBlocked": true
  },
  "vm": { "machineId": "<machine ID>", "productUuid": "<DMI product UUID>" },
  "issuedAt": "<UTC millisecond ISO time>",
  "expiresAt": "<UTC millisecond ISO time>",
  "docker": {
    "engineId": "<full engine ID>",
    "networkId": "<64 hex>",
    "databaseContainerId": "<64 hex>",
    "databaseImage": "sha256:<64 hex>",
    "nodeImage": "sha256:<64 hex>",
    "volumeCreatedAt": "<exact Docker volume CreatedAt, UTC>"
  },
  "database": {
    "clusterId": "<PostgreSQL system identifier>",
    "ip": "<reserved bridge IPv4>",
    "certificate": "sha256:<DER leaf SHA-256>",
    "ca": "sha256:<PEM file SHA-256>",
    "version": "18.6",
    "observerRole": "phase2e_observer",
    "writerRole": "phase2e_writer",
    "tls": "verify-full"
  }
}
```

Set a window of at most 24 hours. Expiry gates admission and is checked around Docker commands.
An operation already accepted by Docker or PostgreSQL can finish after expiry. Allow time for
the entire bounded stage before starting it. Expiry does not cancel in-flight daemon or SQL work.
Keep input files mode 0600 in private 0700 directories outside
the checkout, Git directory, daemon root and runtime directory. Use a further private directory
for custody output. Put `postgresql://phase2e_observer:PASSWORD@PROJECT.test:5432/DB` in the
observer credential file. Use the explicitly enrolled host and port. Use a clean checkout of
the reviewed worker source. Run without dotenv or inherited Docker, PostgreSQL, proxy or TLS variables.

## Rehearsal operator

Define this Bash function using absolute paths and the independently supplied proof pin. Each
online command revalidates the VM, socket, context, engine, database volume/attachment, internal
bridge, TLS CA/leaf, DB identity and observer role. CI runs only the offline suite.

```sh
p2e() {
  node scripts/phase-2e.mjs "$1" --proof "$proofFile" --proof-pin "$proofPin" \
    --output "$evidenceDir" --ca "$caFile" --observer-url "$observerUrlFile" "${@:2}"
}
p2e preflight
p2e build --slot app --commit "$reviewedCommit"
p2e build --slot rollback --commit "$previousReviewedCommit"
p2e create --slot app --build-pin "$buildPin"
p2e start --container "$appId"
p2e observe --container "$appId" --build-pin "$buildPin" --expect match
```

Carry each independently checked digest into the next stage. Independently retain the exact
tar bytes, build observation, IID and image ID. Choose two different commits that produce
different image IDs. The harness starts the real built image with a test-only loopback log
relay. The normal application startup/runtime profile is **unavailable** in this rehearsal.
The actual collector and processing code runs as a bounded separately bundled worker in the
observed container. Keep its reviewed checkout SHA and bundle digest.

### Capture and storage

1. Save `since` immediately after the before inspection in UTC millisecond ISO form. Start
   `collect` in one VM console. In the independent observer's console, record `until` after
   Docker stdout receives three capture events and run `logs`. Match each opaque row reference
   using the randomized capture ID and private dispatch ID. See [capture receipts](dispatch-capture-receipts.md).
   The primary put waits 55 seconds. Collect and pin its receipt and run the first read within
   this window. If it closes, record the missed absence as `NOT RUN`. The simulated permanent
   failure occurs before one put reaches PostgreSQL. The duplicate stub commits with text stripped.
2. Retain the exact excerpt and its window and export status. Independently hash and pin receipt
   bytes, then write the capture policy for one dataset, one epoch, the engine and full app ID.
   Enroll clock continuity only if independently confirmed. Refresh the separately pinned policy
   whenever adding or revoking a digest.
3. Observe the primary while delayed (`absent`), then after commit (`found`). Observe the duplicate
   (`found`) and failed insert (`absent`). Supply a private `{"dispatchId":"RUN_UUID|SCENARIO_ROW_UUID"}`
   selector and exact receipt and capture policy pins. Evaluate stored projection and replayable
   text separately. Keep adverse observations and their revisions or reason codes.
4. Capture the matching after inspection while the same generation runs. Both samples must
   bracket the actual Docker timestamps. Cache acceptance, queue settlement and independent
   read-only row visibility are distinct observations.

```sh
p2e fixture --container "$appId" --stage collect --writer-password "$writerFile" \
  --scenario "$scenarioFile"
p2e logs --container "$appId" --since "$since" --until "$until"
p2e row --container "$appId" --policy "$capturePolicy" --policy-pin "$capturePolicyPin" \
  --receipt-pin "$receiptPin" --selector "$dispatchSelector" --scenario "$scenarioFile" \
  --expect absent
p2e observe --container "$appId" --build-pin "$buildPin" --expect match
```

### Processing and generation controls

Run `fixture` with stages `process`, `move`, `reanalyse` and `retire`. At each boundary,
independently acquire `lineage` observations for the two candidate IDs and intended
occurrences. Observe the original and cross-system filed peer together after `move`. Also
observe the separately authored claim on the target and the target's extraction-derived claim.
After reanalysis observe both new attempts and the explicitly retained old candidate. Re-observe
that old candidate after `retire` removes it. Derive private selectors from worker declarations.
Keep previously pinned projections and revisions, including stale views. The fixture injects
deterministic fake extraction. Processing execution stays `unavailable`.

```sh
p2e lineage --container "$appId" --policy "$capturePolicy" --policy-pin "$capturePolicyPin" \
  --receipt-pin "$receiptPin" --row-pin "$committedRowPin" --selector "$lineageSelector" \
  --scenario "$scenarioFile" --expect observed
p2e restart --container "$appId"
p2e observe --container "$appId" --build-pin "$buildPin" --expect match
p2e observe --container "$appId" --build-pin "$rollbackBuildPin" --expect conflicting
p2e stop --container "$appId"
p2e create --slot rollback --build-pin "$rollbackBuildPin"
p2e start --container "$rollbackId"
p2e observe --container "$rollbackId" --build-pin "$rollbackBuildPin" --expect match
```

Show how a restart changes the generation for the same full ID and cannot replace the earlier
after inspection in the audit bracket. The log exporter compares the requested lower bound to the
latest known start at nanosecond precision. Choose a millisecond lower bound at or after that
exact start. An earlier bound in the same millisecond is rejected. The exporter discards results
if the generation changes or any returned timestamp falls outside the requested window.
Preserve the negative result. Rollback uses a separate container and its own image.
Record database restore as `NOT RUN` unless a separately authorized dedicated rehearsal runs it.

### Independently pinned bundle and report

Write the release, capture and lineage policy bytes in operator custody with independently
retained pins. Include active siblings, including conflicting evidence. Publish each policy
into the evidence directory via `pin`. Prepare a manifest definition containing `mode`,
`scope`, `policies`, `evidence` and `preflight` using the
[Phase 2D manifest contract](phase-2d-audit-readiness.md). Use actual observation UUIDs,
selected image/generation, dataset binding, cutoff time, candidates, claim refs and both sides of
moves. The tool adds the manifest schema version. Independently retain the final digest.

```sh
node scripts/phase-2e.mjs pin --file "$policyFile" --digest "$independentPolicyPin" \
  --output "$evidenceDir"
node scripts/phase-2e.mjs manifest --definition "$manifestDefinition" --output "$evidenceDir"
node scripts/phase-2e.mjs verify --manifest-pin "$independentManifestPin" \
  --input "$evidenceDir" --output "$reportDir"
```

Use `disposable_real_docker` for actual builds, deployments and Docker receipts, and
`disposable_real_database` for actual independent DB observer records. Use `pure_fixture`
or `mock_database` for those acquisition mechanisms. Use `operator_retained` only for an
artifact with an independent custody record. Record an absent real stage as `not_run` in the
integration report. Scope any positive disposition to the disposable environment. Keep
processing execution and unreviewed manual preflight labels `unavailable`.

Exercise omitted, revoked, contradictory, malformed and unpinned evidence, reordered inventories,
wrong dataset, clock continuity, missing markers, stale or disappeared rows and rejected writer
credentials using separate records and pinned manifests. Edited fixture bytes never qualify as
a real observation. Record named predicates, observed revisions, report digest and exit status
(`0` trial candidate, `2` not ready, `1` invocation fault). Preserve earlier assessments.

Write a bounded `real-integration-result` summary with safe command names/arguments, proof pin,
owned engine and dataset IDs, run and generation IDs, coverage and skipped stages, checks and
artifact/report hashes. Keep private selectors, CA files, URLs, credentials, raw archives,
log bytes and article text out of shared summaries. Pin the report outside the repository.
The harness publishes files with an atomic no-clobber digest-addressed link. Physical isolation
and independently controlled evidence custody require separate provisioning records.

## Stop and cleanup

Stop if identity, permissions, isolation, row bounds, clock, retention or evidence scope
changes. A failed mutation lock or interrupted command can leave owned resources active.
Preserve artifacts and record the outcome. The harness provides no resource deletion.
Preserve the application creation records in the private runtime directory for the life of
the VM. An incomplete or missing record blocks lifecycle operations on that container.
Re-establish ownership of the whole VM and every allocated test disk, volume, network, context,
image and container against the original provider record and final inventory. Export the
independently retained evidence through the owner's separate custody channel. The authorized
provisioner can delete the confirmed disposable VM. Leave ambiguous resources for manual review
and record the cleanup outcome or `not_run`.
