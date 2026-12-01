import type postgres from "postgres";
import {
  dispatchDatasetDigest,
  type DispatchDatasetV1,
  type DispatchReceiptV1,
} from "../../../entities/dispatch/capture-evidence.ts";
import { dispatchRowRef, dispatchSha256 } from "../../../entities/dispatch/capture-projection.ts";
import {
  lineageObservation,
  lineageObservationVersion,
  lineageSelector,
  type LineageObservationV1,
  type LineageSelector,
  type LineageSnapshot,
  type OccurrenceKey,
} from "../../../entities/dispatch/lineage-observation.ts";
import {
  documentShape,
  occurrenceRef,
  projectCandidate,
  projectDispatchLineage,
  projectOccurrence,
} from "../../../entities/dispatch/lineage-projection.ts";
import {
  checkDispatchObserverScope,
  inspectDispatchRow,
  maxDispatchObserverRowBytes,
  type DispatchObserverDatabase,
  type DispatchObserverRow,
} from "./dispatch-capture-observer.server.ts";

type DocumentRow = { id: string; rev: string; data_text: string | null };
type CandidateRow = DocumentRow & { status: string; tier: number };
type DispatchRow = Omit<DispatchObserverRow, "data"> & { status: string; data_text: string | null };

function document(row: DocumentRow) {
  const bytesDigest = row.data_text === null ? null : dispatchSha256(row.data_text);
  const data =
    row.data_text === null
      ? null
      : (documentShape.safeParse(JSON.parse(row.data_text)).data ?? null);
  return { revision: row.rev, bytesDigest, data };
}

async function readDrone(tx: postgres.TransactionSql, droneId: string) {
  const [row] = await tx<DocumentRow[]>`
    select id, rev::text as rev,
      case when pg_catalog.octet_length(data::text) <= ${maxDispatchObserverRowBytes}
        then data::text end as data_text
    from public.drones where id = ${droneId}`;
  return row;
}

function observedOccurrence(captureId: string, key: OccurrenceKey, row: DocumentRow | undefined) {
  const ref = occurrenceRef(captureId, key);
  if (!row) return { ...ref, row: { state: "absent" as const } };
  const { data, ...metadata } = document(row);
  return {
    ...ref,
    row: {
      state: "found" as const,
      ...metadata,
      occurrence:
        row.id !== key.droneId
          ? { state: "invalid" as const }
          : data
            ? projectOccurrence(captureId, key, data)
            : { state: "unavailable" as const },
    },
  };
}

async function readSnapshot(
  tx: postgres.TransactionSql,
  profile: DispatchDatasetV1,
  captureId: string,
  selector: LineageSelector,
): Promise<LineageObservationV1["snapshot"]> {
  const restriction = await checkDispatchObserverScope(tx, profile);
  if (restriction) return { state: restriction };
  const [isolation] = await tx<{ transaction_isolation: string }[]>`show transaction_isolation`;
  if (isolation?.transaction_isolation !== "repeatable read")
    return { state: "read_only_unconfirmed" };
  const [role] = await tx<{ disallowed_privilege: boolean | null }[]>`
    select (pg_catalog.has_table_privilege('public.candidates', 'DELETE,TRUNCATE,TRIGGER')
      or pg_catalog.has_any_column_privilege('public.candidates', 'INSERT,UPDATE,REFERENCES')
      or pg_catalog.has_table_privilege('public.drones', 'DELETE,TRUNCATE,TRIGGER')
      or pg_catalog.has_any_column_privilege('public.drones', 'INSERT,UPDATE,REFERENCES')) as disallowed_privilege`;
  if (role?.disallowed_privilege !== false) return { state: "role_can_write" };

  const [dispatch] = await tx<DispatchRow[]>`
    select id, source_id, content_hash, status, rev::text as rev,
      pg_catalog.to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at_utc,
      case when pg_catalog.octet_length(data::text) <= ${maxDispatchObserverRowBytes}
        then data::text end as data_text
    from public.dispatches where id = ${selector.dispatchId}`;
  const dispatchDoc = dispatch ? document(dispatch) : null;
  const [row] = await tx<CandidateRow[]>`
    select id, status, tier, rev::text as rev,
      case when pg_catalog.octet_length(data::text) <= ${maxDispatchObserverRowBytes}
        then data::text end as data_text
    from public.candidates where id = ${selector.candidateId}`;
  let candidate: LineageSnapshot["candidate"] = { state: "absent" };
  if (row) {
    const { data, ...metadata } = document(row);
    const mirror =
      row.id !== selector.candidateId
        ? "conflicting"
        : !data
          ? "unavailable"
          : data["id"] !== row.id || data["status"] !== row.status || data["tier"] !== row.tier
            ? "conflicting"
            : "consistent";
    candidate = {
      state: "found",
      ...metadata,
      mirror,
      projection: data ? projectCandidate(captureId, data) : null,
    };
  }
  const { claim, movePeer } = selector;
  const claimRow = claim ? await readDrone(tx, claim.droneId) : undefined;
  const peerRow =
    movePeer?.droneId === claim?.droneId
      ? claimRow
      : movePeer
        ? await readDrone(tx, movePeer.droneId)
        : undefined;
  return {
    state: "observed",
    dispatch: projectDispatchLineage(
      captureId,
      selector.candidateId,
      dispatch
        ? inspectDispatchRow({ ...dispatch, data: dispatchDoc?.data }, selector.dispatchId)
        : { state: "absent" },
      dispatchDoc?.bytesDigest ?? null,
      dispatchDoc?.data ?? null,
      dispatch?.status,
    ),
    candidate,
    claim: claim ? observedOccurrence(captureId, claim, claimRow) : null,
    movePeer: movePeer ? observedOccurrence(captureId, movePeer, peerRow) : null,
  };
}

export async function observeClaimLineage(
  db: DispatchObserverDatabase,
  target: {
    profile: DispatchDatasetV1;
    receipt: DispatchReceiptV1;
    receiptDigest: string;
    selector: LineageSelector;
  },
  now: () => Date = () => new Date(),
): Promise<LineageObservationV1> {
  const { profile, receipt, receiptDigest } = target;
  const { captureId, epochId, rowRef } = receipt.event;
  const selector = lineageSelector.parse(target.selector);
  if (dispatchRowRef(selector.dispatchId, captureId) !== rowRef)
    throw new Error("selector does not match receipt");
  let snapshot: LineageObservationV1["snapshot"];
  try {
    snapshot = await db.begin("isolation level repeatable read read only", (tx) =>
      readSnapshot(tx, profile, captureId, selector),
    );
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    snapshot = {
      state:
        code === "57014" || code === "55P03" || code === "CONNECT_TIMEOUT"
          ? "read_timeout"
          : "read_failed",
    };
  }
  return lineageObservation.parse({
    schemaVersion: lineageObservationVersion,
    authority: "operator_observation",
    observer: "dispatch-lineage-postgres-readonly@1.0.0",
    observedAt: now().toISOString(),
    datasetId: profile.id,
    datasetBinding: dispatchDatasetDigest(profile),
    receiptDigest,
    captureId,
    epochId,
    rowRef,
    candidateId: selector.candidateId,
    claim: selector.claim ? occurrenceRef(captureId, selector.claim) : null,
    movePeer: selector.movePeer ? occurrenceRef(captureId, selector.movePeer) : null,
    snapshot,
  });
}
