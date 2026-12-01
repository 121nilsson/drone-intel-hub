# Forward dispatch capture receipts

Phase 2C1 records scheduled collection attempts and gives an operator a separate way to observe
the corresponding PostgreSQL row. Each assessment covers one capture ID and the retained evidence
supplied for it. It carries separate results for the event, persisted capture marker, reconstructed
projection, original collected text, and Docker execution generation.

## Enrollment and application output

Capture is off unless the built Node server receives exactly `DISPATCH_CAPTURE=on` and
`DISPATCH_CAPTURE_EPOCH_ID` is a lowercase UUIDv4. Before enabling it, generate a fresh UUIDv4 in an
operator-controlled environment. Retain the epoch, intended deployment and dataset, and deployment
timeline with the operator policy. Choose a fresh epoch for a distinct forward enrollment, after a
rollback, or when changing the dataset scope. A restart can continue an existing enrollment.

The regular scheduled source poll can capture a new dispatch after the sync throttle and dispatch
preload. Preload includes known IDs outside the server cache window. The existing dispatch key,
URL and SimHash checks still decide which items are accepted and which become duplicate stubs. A
new duplicate stub with a different dispatch key can receive a capture marker. A repeat of the
same dispatch key already known to that collector, manual collection, browser collection,
developer task HTTP calls, weekly probes, and queue reanalysis do not get new markers or events.
Source publication dates play no part in enrollment.

The insert stores `capture` beside the existing Phase 1 provenance in the dispatch JSONB document.
The PostgreSQL adapter accepts a new marker only from an in-process scheduled capture and preserves
the existing namespace on updates. Concurrent caches can both accept attempts. Only the marker
actually found on the independently read row can support a relationship to that row. A retry
after a failed insert or rollback may generate a distinct ID for an item still unknown to storage.
Older binaries do not enforce the Phase 2C1 namespace guard. Take that limitation into account
after an application rollback.

After cache acceptance, a bounded stdout line starts with `[dispatch-capture] ` followed by compact
JSON. It identifies `dispatch-capture-event-1.0.0`, `capture_emitted`, an application declaration
from `sources:sync/scheduled`, and optimistic cache acceptance. It carries the random capture and
attempt IDs, configured epoch ID, application capture timestamp, capture and projection versions,
projection SHA-256, and opaque row reference. The latter is the SHA-256 of the UTF-8 compact JSON
array `["dispatch-capture-row-ref-1.0.0", captureId, dispatchId]`. This permits private exact-key
matching and is susceptible to guessing if a dispatch ID is predictable. Treat event files as
operator evidence. Application capture diagnostics use fixed reason codes, with a reason reported
at most once per scheduled run. stdout delivery is best effort. A crash, rotation, sink failure,
or backpressure can lose an event independently of the write.

### Projection bytes

Version `dispatch-capture-projection-1.0.0` is the compact `JSON.stringify` encoding of this
ordered array, hashed as UTF-8 with SHA-256 and no trailing newline:

```text
projectionVersion, captureSchemaVersion, origin, captureId, epochId, attemptId, capturedAt,
id, sourceId, externalId, url, createdAt, publishedAt, contentHash, duplicateOf, originalTextDigest
```

Missing and explicit null `publishedAt`, `contentHash`, and `duplicateOf` use JSON null. Empty
strings remain distinct where the schema permits them. Identifiers, URLs, and text preserve their
code points, whitespace, and line endings. There is no NFC normalization or trimming. Invalid
UTF-16 surrogate halves and NUL in a projected string or original text make the capture
unavailable. The content digest hashes the collector's text as UTF-8 before the collector strips a
duplicate stub. It describes the adapter's collected text. Upstream transport bytes and source
authenticity are outside this comparison.

The projection excludes processing state and mutable text. The row observer rebuilds the
projection from current JSONB fields and confirms the mirrored identity, source, creation time,
and SimHash columns. The reconstruction includes the persisted declaration of the original text
digest. It hashes retained nonempty text separately when it can replay the bytes. A stripped
stub, missing or empty text, or an inaccessible projection makes the corresponding text comparison
unavailable. A change to retained nonempty text can produce a text conflict while the metadata
projection still matches.

## Future operator procedure

Use the following after a deployment and dedicated observer login have been separately approved and
provisioned. The operator tools require Node.js 24 and the repository dependencies.

1. Establish an operator-only output directory outside the checkout and Git directory. Keep it
   outside application and database mounts. Independently resolve the Docker engine ID and the
   full 64-character container ID on the selected Docker context. Export bounded, timestamped
   stdout from that specific container as raw, LF-delimited UTF-8 using a byte-preserving
   shell. Keep stderr and export status separately and use non-TTY containers. The retainer
   accepts a bounded file of up to 2 MiB and 1,000 distinct capture lines. Narrow the export
   window or batch it if it exceeds the limits. Docker prefixes each log entry with a
   nanosecond timestamp when `--timestamps` is selected.
   [Docker log command](https://docs.docker.com/reference/cli/docker/container/logs/)
2. Retain the excerpt using the full observed IDs. Preserve the export's scope, method, and
   errors in operator custody. A newline-terminated excerpt still has partial coverage.
   Truncated tail bytes and malformed capture lines are excluded. The receipt contains a hash
   of the exact excerpt and each accepted line, the operator collection time, and the strictly
   parsed event. Unrelated log text and provider metadata are excluded from the receipt.
3. Independently hash the exact published receipt bytes from the trusted operator collection
   channel. Put the receipt digest in the operator policy as kind `receipt`. Keep policy and
   digests separately from the evidence files and application. The filename and published
   digest locate the file. The policy pin establishes the expected digest.
4. Prepare a private selector JSON file with `{"dispatchId":"<sourceId>|<externalId>"}` using
   an operator-authorized source for the exact key. Keep it out of the evidence directory,
   command line, and application logs. The salted row reference must match before the
   observer begins a transaction. The tool issues one primary-key lookup with bounded
   payload transfer and SQL timeouts.
5. Run the observer against the enrolled TLS endpoint using
   `DISPATCH_OBSERVER_DATABASE_URL`, supplied through the operator's secret channel. Independently
   hash the resulting row observation, retain the exact bytes, and add its digest as kind
   `row` through the same trust process. A successful tool invocation means the observation
   was retained. Inspect the row state and run the offline assessment to interpret it.

```sh
docker --context OPERATOR_CONTEXT container logs --timestamps --since START --until END FULL_CONTAINER_ID \
  > EXCERPT.log 2> CAPTURE-STDERR.log
node scripts/dispatch-capture.mjs retain --log EXCERPT.log --engine-id ENGINE_ID \
  --container-id FULL_CONTAINER_ID --output /operator/evidence
node scripts/dispatch-capture.mjs observe --policy POLICY.json --receipt RECEIPT.json \
  --selector PRIVATE-SELECTOR.json --output /operator/evidence
node scripts/dispatch-capture.mjs verify --capture-id CAPTURE_UUID --policy POLICY.json \
  --receipt RECEIPT.json --row ROW.json
```

Repeat `--receipt` or `--row` to supply all known relevant observations, including conflicting
ones. Publication uses a content-addressed file name and a same-directory atomic hard link.
Existing files are retained unchanged. The receipt and row pins authorize their separate
operator observations. Neither an application declaration nor a second copy of evidence
can establish independence.

### Dataset and role

The policy binds an operator-assigned dataset UUID to an enrolled endpoint, port, PostgreSQL
database, cluster system identifier, and separate observer login. Assign the profile by a trusted
operator channel and verify TLS identity, instance, and lineage before pinning evidence.
Physical clones may share a PostgreSQL system identifier. Use a distinct enrolled endpoint and an
unambiguous dataset scope. Each policy accepts only one profile for a cluster-identifier and
database-name pair. Withhold enrollment if identity or lineage is uncertain.
The tool verifies the TLS server name, cluster system identifier, database, session and effective
role, and read-only mode for the observation transaction. The privilege screen checks selected role
attributes, CREATE on `public`, and the listed privileges on `public.dispatches`. A reported
privilege or an inconclusive screen blocks the read with `role_can_write`. Treat a successful
observation as evidence of the session identity and transaction mode. The operator is responsible
for auditing the login's wider privileges, including other schemas, ownership, role membership, and
routines it can invoke.
[PostgreSQL system information functions](https://www.postgresql.org/docs/current/functions-info.html)
[PostgreSQL transaction modes](https://www.postgresql.org/docs/current/sql-set-transaction.html)

Provision a dedicated login with CONNECT to the observed database, USAGE on the dispatch schema,
SELECT on only the needed dispatch columns, and explicit EXECUTE on `pg_catalog.pg_control_system()`.
An administrator on the target dataset can adapt the grants below. Provision credentials separately.
Use a role with no inherited write-capable membership, no superuser or object-creation privileges,
no writable stored procedures, and no ownership of observed objects. Audit grants inherited via
PUBLIC, including CREATE on the public schema on older clusters. Ensure RLS permits this observer
to see the authorized dispatches. A filtered result only establishes absence from the read scope.

```sql
GRANT CONNECT ON DATABASE dispatch_dataset TO capture_reader;
GRANT USAGE ON SCHEMA public TO capture_reader;
GRANT SELECT (id, source_id, created_at, content_hash, rev, data)
  ON public.dispatches TO capture_reader;
GRANT EXECUTE ON FUNCTION pg_catalog.pg_control_system() TO capture_reader;
```

Use a policy with this shape. Replace every sample identifier with independently established
values. Start with empty pins and add exact byte digests after acquisition.

```json
{
  "schemaVersion": "dispatch-capture-policy-1.0.0",
  "authority": "operator_observation",
  "datasets": [
    {
      "id": "dc4b69c1-fa19-41f0-98b3-5c5094c1a331",
      "clusterId": "7111111111111111111",
      "database": "dispatch_dataset",
      "role": "capture_reader",
      "host": "dispatch-db.example.test",
      "port": 5432
    }
  ],
  "enrollments": [
    {
      "epochId": "f70e7494-c761-4b79-9eb3-4f4e97f7ed20",
      "datasetId": "dc4b69c1-fa19-41f0-98b3-5c5094c1a331",
      "streams": [
        {
          "engineId": "sample-docker-engine-id",
          "containerId": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        }
      ]
    }
  ],
  "pins": [],
  "revokedDigests": []
}
```

### Interpreting the result

- An event can establish that the operator retained a valid line from an enrolled stream. Its
  cache acceptance declaration says that a write was queued or accepted optimistically.
  Even a settled application flush leaves the independent storage predicate unavailable.
- A row observation is scoped to the named dataset and to its recorded time and revision.
  A missing row means it was absent in that snapshot. Timeouts and read failures have
  distinct reasons. A later observation may find a delayed write. A row without a retained,
  pinned receipt stays outside the capture comparison.
- A different persisted marker or a reconstructed projection that differs from the event is a
  conflict. Supplying an earlier match alongside a later conflicting observation still yields
  a conflict. An absent observation alongside a later match remains visible as an absence
  reason. The assessment describes the evidence supplied and makes no claim about continuous
  row existence, later deletion, or uniqueness across unobserved datasets.
- A pinned Docker stream establishes an engine and full container scope. Container logs can
  contain entries from multiple starts. A single deployment snapshot, mutable image tag,
  producer timestamp, or matching container ID leaves generation attribution unavailable.
- To assess a generation, enroll the stream with `"clock":"continuous_docker_host_utc"` only
  when the operator established common continuous UTC time for Docker logging and the
  inspection host. Supply `--release-policy` and independently pinned Phase 2A1/2A2 files using
  `--build` and `--deployment`. The admitted deployment inspection windows must bracket all
  supplied timestamps for the event in the same full container and generation. The independently
  observed engine-local image ID must match a pinned build on that engine. A restart or incompatible
  sample can leave the result unavailable or conflicting. Phase 2B identity conflicts involving
  the supporting observations or build attempts carry their evidence references into the result,
  even when a contradictory record falls outside the bracket. A later restart with a fresh
  execution observation UUID can coexist with a corroborated historical bracket. The result is a
  scoped clock and observation inference about container
  execution. Adapter execution, source truth, and cryptographic attestation remain unestablished.

## Forward candidate and claim occurrences (Phase 2C2)

`DISPATCH_CLAIM_LINEAGE=on` opts server queue processing into lineage declarations for rows
already carrying a 2C1 capture marker. A duplicate stub remains a collection event. Each initial
analysis or reanalysis receives a new processing attempt UUID scoped to the capture, epoch and
dispatch. The dispatch records the attempt and candidate dispositions until the next processing
result. An uninstrumented run clears that pointer. Already enrolled candidates can carry their
original attempt into a later resolution.
A discarded output with no write intent can still appear in the dispatch's output list. Candidate
rows carry their original disposition alongside their current status and resolution. A claim
created from a candidate records its original drone and spec key and whether it was applied during
processing or during a later resolution.

The application records optimistic writes. The operator observer independently reads the
dispatch, one candidate, and up to two explicitly selected drone rows within one read-only
repeatable-read transaction. Every row uses an exact primary key and a 1 MiB JSONB text transfer
limit. The observer retains SHA-256 digests of the UTF-8 bytes of each retrieved PostgreSQL
`data::text` representation and its row revision. The receipt carries opaque row and spec
references and hashes of the independently projected values and evidence. Keep selectors and
receipts in operator custody. A party with predictable input may be able to guess a hashed value.

After separate authorization for the target dataset and observer role, the same operator procedure
and external output directory apply. Give the observer SELECT on `id, rev, data` for
`public.drones`, `id, rev, data, status, tier` for `public.candidates`, and `status` for
`public.dispatches`, in addition to the dispatch grants above. The transaction verifies its
isolation mode and screens selected write privileges on both tables. Use only a dedicated
observer login.

Supply a private selector JSON file to observe one candidate. Add a `claim` object with
`droneId`, `specKey`, and `claimId` to select an occurrence. A null `claimId` selects a
unique UUID-less occurrence for presence reporting. An optional `movePeer` uses the same
shape to select the other side of a move, on the same drone or another one. This example selects
one occurrence.

```json
{
  "dispatchId": "source|external-key",
  "candidateId": "91ea6c1f-efd4-4a46-8118-b373c8252b7c",
  "claim": {
    "droneId": "selected-drone",
    "specKey": "selected-spec",
    "claimId": "73192be4-9f63-4c54-9cf5-e2273187c121"
  }
}
```

```sh
node scripts/dispatch-capture.mjs observe-lineage --policy POLICY.json --receipt RECEIPT.json \
  --row ROW.json --selector PRIVATE-SELECTOR.json --output /operator/evidence
node scripts/dispatch-capture.mjs verify-lineage --capture-id CAPTURE_UUID \
  --policy POLICY.json --receipt RECEIPT.json --row ROW.json \
  --lineage-policy LINEAGE-POLICY.json --lineage LINEAGE.json
```

The lineage policy has `schemaVersion: "claim-lineage-policy-1.0.0"`,
`authority: "operator_observation"`, and arrays `pins` and `revokedDigests` of SHA-256
digests. Hash the exact published bytes through the independent operator channel before adding
a pin. Supply every relevant pinned observation with repeated `--lineage` arguments, including
contradictory samples. Offline verification reports the original capture anchor, row presence,
candidate-to-dispatch linkage, claim occurrence and candidate linkage, reciprocal analyst moves,
and processing execution separately. Exit status describes command execution.

For a pinned lineage observation with an admitted capture receipt, a dataset ID or binding
contradiction makes linkage conflicting for that capture and candidate. A reference to an admitted
receipt for a different capture, epoch, or row makes linkage invalid for that subject. The
assessment lists each affected candidate's rejected evidence by digest and reason. Only admitted
snapshots contribute row projections. An unavailable receipt leaves the observation incomplete.

The original rejected occurrence can still be attributed to its original processing placement.
The newly filed occurrence has its own UUID and inherits source context. A paired assessment
checks the reciprocal move and preserves the analyst's authority over the filed value and
destination. Pending writes, superseded attempts, missing or stripped payloads, and incomplete
moves leave the relevant comparison unavailable. Earlier pinned revisions stay auditable when a
later independent read finds deletion or supersession. Same-revision contradictions and
incompatible origin or payload evidence remain visible in the named predicates. Coverage is
limited to supplied snapshots and known selectors. The collection execution generation belongs to
2C1. Analysis execution attribution is unavailable in 2C2.
